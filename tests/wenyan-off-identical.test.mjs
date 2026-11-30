// 判据①：开关关着时与改动前**逐字一致**（2026-12-01 工单）
//
// 为什么不能靠「真实 API 跑两次比对」：
//   实测本机网关忽略 temperature=0，同一请求两次返回不同文本
//   ⇒ 拿它比「逐字一致」会把**随机性**误判成「改动引入的差异」。
//
// 所以判据落在**代码路径**上，三条都要成立：
//   1. 开关关 ⇒ shouldRelayThis 返回 false ⇒ 不调用 tryWenyanRelay；
//   2. 此时发给 deliverApi.reply 的实参，与改动前那条**同一个表达式**（messages 原样 + 三个可选生成参数）；
//   3. relay 分支只可能**替换 reply 的来源**，不改 messages、不改发送、不改落库。
//
// 这三条都能被改坏 ⇒ 会红。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

import { shouldRelay } from '../lib/wenyan-relay.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const SRC = readFileSync(join(HERE, '..', 'lib', 'index.js'), 'utf8')

test('判据①-1：开关关 ⇒ 不走中转（三种场合都判一遍）', () => {
  for (const kind of ['group', 'private', 'owner']) {
    assert.equal(shouldRelay({ enabled: false, kind }), false, `${kind} 关着还想走`)
  }
})

test('判据①-2：单段那条 reply 调用的实参与改动前同一表达式', () => {
  // 改动前是：deliverApi.reply({ messages, ...(genModel?..), ...(genTemp?..), ...(genMax?..) })
  const m = SRC.match(/const result = await deliverApi\.reply\(\{([\s\S]*?)\n\s*\}\)/)
  assert.ok(m, '找不到单段 deliverApi.reply 调用')
  const args = m[1]
  assert.ok(/^\s*messages,\s*$/m.test(args), '实参第一项必须是 messages 原样')
  assert.ok(/genModel \? \{ model: genModel \}/.test(args), '少了 genModel 透传')
  assert.ok(/Number\.isFinite\(genTemp\) \? \{ temperature: genTemp \}/.test(args), '少了 temperature 透传')
  assert.ok(/Number\.isFinite\(genMax\) \? \{ maxTokens: genMax \}/.test(args), '少了 maxTokens 透传')
})

test('判据①-3：relay 只换 reply 来源，不碰 messages / 发送 / 落库', () => {
  // messages 在 relay 之前就构造好了，relay 分支里不许再赋值给它
  const start = SRC.indexOf('let reply = ')
  const end = SRC.indexOf('if (!reply) return', start)
  assert.ok(start > 0 && end > start, '找不到 relay 分支')
  const branch = SRC.slice(start, end)
  assert.ok(/shouldRelayThis\(\{ kind, chatKey \}\)/.test(branch), '没有开关判断')
  assert.ok(!/messages\s*=/.test(branch), 'relay 分支改了 messages —— 逐字一致就不成立了')
  assert.ok(!/qq\.send/.test(branch), 'relay 分支自己发消息了')
  assert.ok(!/chatContext\.append/.test(branch), 'relay 分支自己写历史了')
})

test('判据①-4：开关关时不产生任何文言 activity（不刷日志）', () => {
  // shouldRelayThis 为 false 时，tryWenyanRelay 根本不被调用 ⇒ 里面所有 记(...) 都不会执行。
  // ★ 2026-12-01 放宽：原来断言「if (shouldRelayThis(」必须在行首，
  //   后来加了前置条件 `!imageUrls.length &&`（有图不走两段）就假红了。
  //   现在只要求「shouldRelayThis 出现在 if 的条件里」，允许前面有条件。
  const start = SRC.indexOf('if (!imageUrls.length && shouldRelayThis(') >= 0
    ? SRC.indexOf('if (!imageUrls.length && shouldRelayThis(')
    : SRC.indexOf('if (shouldRelayThis(')
  assert.ok(start > 0, '找不到开关判断（可能被改成了别的形式）')
  // 取到这一行的结尾
  const lineEnd = SRC.indexOf('\n', start)
  const cond = SRC.slice(start, lineEnd)
  assert.ok(/if \(.+shouldRelayThis\(\{ kind, chatKey \}\)\) \{/.test(cond), `开关判断形状变了：${cond.trim()}`)
  // tryWenyanRelay 的所有 activity 写入都在函数体内，条件为 false 就不执行
  const fn = SRC.slice(SRC.indexOf('async function tryWenyanRelay'), SRC.indexOf('async function deliverViaChatApi'))
  assert.ok(/activity\?\.append/.test(fn), '前提：文言记录确实写在 tryWenyanRelay 里')
})
