// 人设卡回归测试：守住「不教她催人」这条底线（主人 2026-11-18 修法）。
// 只在真实人设卡存在时跑；CI 没挂这份卡就跳过。
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import os from 'node:os'
import test from 'node:test'

const HOME = process.env.DSH_HOME || join(os.homedir(), 'DSH-home')
const FILE = join(HOME, 'fish-world-personas', 'default.md')
const exists = existsSync(FILE)
// ★ A2（2026-12-05）：人设卡拆成三份（default / rules / bans），「人设」= 三份之和。
//   这里读合并后的文本，断言强度不变（内容一条没少，只是分布变了）。
function readPersona() {
  if (!exists) return ''
  return ['default.md', 'rules.md', 'bans.md']
    .map((f) => {
      const p = join(HOME, 'fish-world-personas', f)
      return existsSync(p) ? readFileSync(p, 'utf8').replace(/\r/g, '') : ''
    })
    .filter(Boolean)
    .join('\n\n')
}
const text = exists ? readPersona() : ''

test('人设卡存在且能读到', { skip: exists ? false : '本机没有 default.md，跳过' }, () => {
  assert.ok(exists, '找不到 ' + FILE)
  assert.ok(text.includes('说话') || text.includes('说话的样子'), '人设卡内容异常')
})

test('催人说法按新卡保留（旧禁令 2026-12-02 作废）', { skip: exists ? false : '本机没有 default.md，跳过' }, () => {
  // ★ 2026-12-02 主人拍板「以新卡为准」：新卡写了「等不到就『什么』『啥』『你说啊』催一下」
  assert.ok(text.includes('催一下'), '新卡应保留催人的说法')
})

test('新卡的正向锚定：没想好先「？」「啊？」', { skip: exists ? false : '本机没有 default.md，跳过' }, () => {
  // ★ 2026-12-02：「对方留半句就接上去」是旧卡说法；新卡对应的是「被 @ 或点名必回…没想好就先「？」「啊？」」
  assert.ok(text.includes('没想好就先'), '新卡应有「没想好就先「？」「啊？」」的正向锚定')
})

test('一轮回复硬上限仍是两条（代码侧，不唯一靠提示词）', { skip: false }, async () => {
  const { splitBubbles, MAX_BUBBLES } = await import('../lib/util.mjs')
  assert.equal(MAX_BUBBLES, 2, '一轮最多两条，硬闸常数是 2')
  const parts = splitBubbles('一\n二\n三\n四\n五')
  assert.equal(parts.length, 2, '超出的要并进第二条')
  assert.equal(parts[0], '一')
  assert.equal(parts[1], '二 三 四 五')
})