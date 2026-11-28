// activity 记账判据：什么时候写、写什么、什么时候不写。
// ★ 抽出纯函数前这段内联在 qq-inbox 里，要测它得模拟整条 tick 链（很贵，所以一直没测）。
//   它是「为什么没反应」的唯一线索，写错了没人会发现 —— 现在直接测。
import assert from 'node:assert/strict'
import test from 'node:test'
import { describeWatchOutcome } from '../lib/group-video.mjs'

test('成功：写 video-watch，带帧数', () => {
  const got = describeWatchOutcome({ ok: true, info: { frames: 6 }, images: ['a', 'b'] })
  assert.equal(got.kind, 'video-watch')
  assert.match(got.text, /6 帧/)
})

test('成功但 info 没带帧数时，退回数 images', () => {
  const got = describeWatchOutcome({ ok: true, info: {}, images: ['a', 'b', 'c'] })
  assert.match(got.text, /3 帧/)
})

test('失败且有 code（不是 no-link / not-triggered）→ 写 video-skip', () => {
  const got = describeWatchOutcome({ ok: false, code: 'fetch-failed', reason: '网络断了' })
  assert.equal(got.kind, 'video-skip')
  assert.match(got.text, /fetch-failed/)
  assert.match(got.text, /网络断了/)
})

test('★ no-link 不写（群里每句话都可能没链接，写了会刷爆时间线）', () => {
  assert.equal(describeWatchOutcome({ ok: false, code: 'no-link', reason: '消息里没有链接' }), null)
})

test('★ not-triggered 不写（有链接但没点名，属正常情况）', () => {
  assert.equal(describeWatchOutcome({ ok: false, code: 'not-triggered', reason: '没点名' }), null)
})

test('没有 code 的失败也不写（避免空原因刷屏）', () => {
  assert.equal(describeWatchOutcome({ ok: false, reason: '不知道为啥' }), null)
})

test('限流拒绝要写（这是主人该知道的：群额度用完了）', () => {
  const got = describeWatchOutcome({ ok: false, code: 'chat', reason: '这个群这小时看得够多了（3 次）' })
  assert.equal(got.kind, 'video-skip')
  assert.match(got.text, /看得够多/)
})

test('原因过长要截断（activity 不该被一段长文本撑爆）', () => {
  const got = describeWatchOutcome({ ok: false, code: 'fetch-error', reason: '很'.repeat(300) })
  assert.ok(got.text.length < 140, '截断到 80 字 + 前缀，实际 ' + got.text.length)
})

test('null / undefined 不炸', () => {
  assert.equal(describeWatchOutcome(null), null)
  assert.equal(describeWatchOutcome(undefined), null)
})
