// 出站不许 @ 自己（2026-12-07 真机事故：她在群里 @ 自己的号，把自己判成被点名）
//
// 判据（能红）：
//   ① @自己的号 被剥掉，正文保留；
//   ② [CQ:at,qq=自己] 同样剥掉；
//   ③ 别人的 @ 一个字不动（别误伤）；
//   ④ 剥完没字 ⇒ 空串（上层据此整条不发）；
//   ⑤ 没给 selfId ⇒ 原样返回（不知道是谁就别乱剥）。
import assert from 'node:assert/strict'
import test from 'node:test'

import { stripSelfMention } from '../lib/qq-inbox.mjs'

const SELF = '457310173'

test('判据①：@自己的号 → 剥掉，正文留下', () => {
  const r = stripSelfMention(`@${SELF} 这条艾特你了，你该回`, SELF)
  assert.equal(r, '这条艾特你了，你该回')
  assert.equal(r.includes(SELF), false)
})

test('判据②：CQ at 段 → 剥掉', () => {
  const r = stripSelfMention(`[CQ:at,qq=${SELF}] 在吗`, SELF)
  assert.equal(r, '在吗')
})

test('判据③：别人的 @ 一个字不动', () => {
  const src = '@123456789 你看这个'
  assert.equal(stripSelfMention(src, SELF), src)
})

test('判据④：剥完没字 ⇒ 空串', () => {
  assert.equal(stripSelfMention(`@${SELF}`, SELF), '')
  assert.equal(stripSelfMention(`[CQ:at,qq=${SELF}]`, SELF), '')
})

test('判据⑤：没给 selfId ⇒ 原样返回', () => {
  const src = `@${SELF} 你好`
  assert.equal(stripSelfMention(src, ''), src)
  assert.equal(stripSelfMention(src, null), src)
})
