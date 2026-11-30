// 文言中转里用到的「外部契约」逐项核对（2026-12-01）
//
// ★ 为什么有这条：上一轮抓到一个真 bug —— 读了 config.fish.ownerQQ，那个键根本不存在。
//   同一类风险还有三个，都在 tryWenyanRelay 里：
//     ① activity.append 的 kind 必须是 ACTIVITY_KINDS 里的值（我原来写 'route'，不合法）
//     ② activity.append 的 platform 必须是 PLATFORM_DIRS 里的（'qq'）
//     ③ deliverApi.translate 的入参名（system/wenyan），写错就是 undefined
//   这些「名字像」的东西，不实测就是猜。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const SRC = readFileSync(join(HERE, '..', 'lib', 'index.js'), 'utf8')
const ACTIVITY = readFileSync(join(HERE, '..', 'lib', 'activity.mjs'), 'utf8')

function 去注释(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^[ \t]*\/\/.*$/gm, '')
    .replace(/([^:])\/\/.*$/gm, '$1')
}

function 文言函数体() {
  const start = SRC.indexOf('async function tryWenyanRelay')
  const end = SRC.indexOf('async function deliverViaChatApi', start)
  assert.ok(start > 0 && end > start)
  return SRC.slice(start, end)
}

test('① activity kind 必须是合法值（原来写的 route 不存在）', () => {
  // 从 activity.mjs 里取真实枚举
  const m = ACTIVITY.match(/const ACTIVITY_KINDS = Object\.freeze\(\{([\s\S]*?)\n\}\)/)
  assert.ok(m, '找不到 ACTIVITY_KINDS')
  const 合法 = [...m[1].matchAll(/^\s*([a-zA-Z]+):/gm)].map((x) => x[1])
  assert.ok(合法.length > 5, `枚举解析失败，只拿到 ${合法.length} 个`)

  const body = 去注释(文言函数体())
  // 取出所有 记(..., 'xxx') 的第二个实参
  const 用到的 = [...body.matchAll(/记\([^,]+,\s*'([a-zA-Z]+)'\)/g)].map((x) => x[1])
  // 默认值也算
  const 默认 = body.match(/const 记 = \([^)]*kind2 = '([a-zA-Z]+)'/)
  if (默认) 用到的.push(默认[1])

  assert.ok(用到的.length > 0, '没找到任何 kind 实参')
  for (const k of 用到的) {
    assert.ok(合法.includes(k), `kind='${k}' 不在 ACTIVITY_KINDS 里（会被兜底成 other，分类变模糊）`)
  }
})

test('② activity platform 用 qq（PLATFORM_DIRS 里有）', () => {
  const body = 去注释(文言函数体())
  const m = body.match(/activity\?\.append\?\.\(\{\s*platform:\s*'([a-z]+)'/)
  assert.ok(m, '找不到 activity.append 调用')
  assert.equal(m[1], 'qq', `platform='${m[1]}' 可能不在 PLATFORM_DIRS 里`)
  // ★ PLATFORM_DIRS 在 storage.mjs 里（activity.mjs 只是 import 进来），别找错文件
  const STORAGE = readFileSync(join(HERE, '..', 'lib', 'storage.mjs'), 'utf8')
  assert.ok(/PLATFORM_DIRS = Object\.freeze\(\{[\s\S]*?\bqq:/.test(STORAGE), 'PLATFORM_DIRS 里没有 qq')
})

test('③ translate 的入参名对得上（system / wenyan）', () => {
  const body = 去注释(文言函数体())
  const m = body.match(/deliverApi\.translate\(\{([\s\S]*?)\n\s*\}\)/)
  assert.ok(m, '找不到 translate 调用')
  const args = m[1]
  assert.ok(/^\s*system:/m.test(args), 'translate 少了 system 参数')
  assert.ok(/^\s*wenyan,/m.test(args), 'translate 少了 wenyan 参数')
  // ★ 关键：不能把原文当 wenyan 传进去（工单三·3：第二段不传原文）
  assert.ok(!/wenyan:\s*text\b/.test(args), '把原文 text 当文言稿传了 —— 违反「第二段不传原文」')
})

test('④ 每处 await 的失败分支都回退（没有「吞掉错误继续走」）', () => {
  const body = 去注释(文言函数体())
  const awaits = body.match(/const \w+ = await deliverApi\.\w+\(/g) || []
  assert.equal(awaits.length, 2, `应当恰好两次调用（文言稿+成品），实际 ${awaits.length}`)
  // 每次 await 之后都要有 !xxx?.ok 的回退
  assert.equal((body.match(/if \(!\w+\?\.ok\) return 回退\(/g) || []).length, 2, '两次调用都要有失败回退')
})
