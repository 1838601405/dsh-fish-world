// 群里热闹时的「插话」窗口（2026-12-05 · 主人：热闹时别一句一回，也别死等说完）。
//
// 判据：
//   1. 条数够 + 等得够 → 不等安静先投一次（插话）；
//   2. 条数不够、或等得不够 → 不插，继续等安静/最长等待；
//   3. 参数任一为 0 → 关闭插话（恢复旧行为：只等安静/最长等待）；
//   4. 平台默认值存在且合理（batchInterjectSec=10、batchInterjectMinMessages=3）。
import assert from 'node:assert/strict'
import test from 'node:test'
import { shouldInterjectFlush } from '../lib/qq-inbox.mjs'
import { PLATFORMS } from '../lib/platforms.mjs'

const base = { batchInterjectSec: 10, batchInterjectMinMessages: 3 }

test('条数够 + 等够了 → 插话（不等安静）', () => {
  const batch = { messages: [1, 2, 3], firstAt: 0 }
  assert.equal(shouldInterjectFlush(batch, base, 10_000), true)
  assert.equal(shouldInterjectFlush(batch, base, 9_999), false)
})

test('条数不够 → 不插，继续等', () => {
  const batch = { messages: [1, 2], firstAt: 0 }
  assert.equal(shouldInterjectFlush(batch, base, 60_000), false)
})

test('条数够但等得不够 → 不插', () => {
  const batch = { messages: [1, 2, 3, 4], firstAt: 0 }
  assert.equal(shouldInterjectFlush(batch, base, 5_000), false)
})

test('参数为 0 = 关闭插话（旧行为）', () => {
  const batch = { messages: [1, 2, 3, 4, 5], firstAt: 0 }
  assert.equal(shouldInterjectFlush(batch, { batchInterjectSec: 0, batchInterjectMinMessages: 3 }, 999_000), false)
  assert.equal(shouldInterjectFlush(batch, { batchInterjectSec: 10, batchInterjectMinMessages: 0 }, 999_000), false)
  assert.equal(shouldInterjectFlush(batch, {}, 999_000), false)
})

test('空 batch / 缺字段不会抛：缺 firstAt 视为 0（很久以前）→ 会插话（调用方一定有 firstAt）', () => {
  assert.equal(shouldInterjectFlush(null, base, 999_000), false)
  assert.equal(shouldInterjectFlush({}, base, 999_000), false)
  assert.equal(shouldInterjectFlush({ messages: [1, 2, 3] }, base, 999_000), true)
})

test('平台默认值：插话窗口 10 秒 / 3 条（配置层兜底）', () => {
  const def = PLATFORMS.qq?.defaults || {}
  assert.equal(def.batchInterjectSec, 10)
  assert.equal(def.batchInterjectMinMessages, 3)
  // 攒批其它默认值别被这次改动带偏
  assert.equal(def.batchQuietSec, 3)
  assert.equal(def.batchMaxWaitSec, 45)
})
