// 发图积极性四档（2026-12-05 · 目标「增强鱼的图片使用能力」）。
//
// 判据：
//   1. 档位只调「轮到没有」和「连发上限」；硬闸（有信息/难过/同气泡/多图）一刀不放；
//   2. 默认配置 = lively（主人要鱼更活泼地用表情包）；
//   3. 不传 activity 时行为与旧版逐字一致（quiet 档：3 轮、连发 2 张后停）；
//   4. 非法档位回落到默认。
import assert from 'node:assert/strict'
import test from 'node:test'
import { activityProfile, checkSticker, noteIncoming, noteSend, resetState } from '../lib/sticker-guard.mjs'
import { normalizeConfig } from '../lib/config.mjs'

const CHAT = 'group:activity-test'

function fresh() {
  resetState(CHAT)
  return CHAT
}

function afterTurns(n) {
  for (let i = 0; i < n; i += 1) noteSend({ chatKey: CHAT, kind: 'text' })
}

test('默认配置的积极性是 lively（主人要更活泼）', () => {
  assert.equal(normalizeConfig({}).stickers.activity, 'lively')
  assert.equal(normalizeConfig({ stickers: { activity: 'quiet' } }).stickers.activity, 'quiet')
  // 非法值回落默认
  assert.equal(normalizeConfig({ stickers: { activity: 'crazy' } }).stickers.activity, 'lively')
})

test('quiet 档：3 轮才轮到图；连发 2 张后强制文字', () => {
  const chat = fresh()
  afterTurns(2)
  assert.equal(checkSticker({ chatKey: chat, activity: 'quiet' }).reason, 'too-soon')
  noteSend({ chatKey: chat, kind: 'text' })
  assert.equal(checkSticker({ chatKey: chat, activity: 'quiet' }).ok, true)
  noteSend({ chatKey: chat, kind: 'sticker' })
  noteSend({ chatKey: chat, kind: 'sticker' })
  assert.equal(checkSticker({ chatKey: chat, activity: 'quiet' }).reason, 'after-two')
})

test('normal 档：2 轮可发；连发 2 张后停', () => {
  const chat = fresh()
  afterTurns(1)
  assert.equal(checkSticker({ chatKey: chat, activity: 'normal' }).reason, 'too-soon')
  noteSend({ chatKey: chat, kind: 'text' })
  assert.equal(checkSticker({ chatKey: chat, activity: 'normal' }).ok, true)
  noteSend({ chatKey: chat, kind: 'sticker' })
  noteSend({ chatKey: chat, kind: 'sticker' })
  assert.equal(checkSticker({ chatKey: chat, activity: 'normal' }).reason, 'after-two')
})

test('lively 档：每轮都能发；连发 3 张后才强制文字（防刷屏）', () => {
  const chat = fresh()
  assert.equal(checkSticker({ chatKey: chat, activity: 'lively' }).ok, true, '第一轮就可以发')
  noteSend({ chatKey: chat, kind: 'sticker' })
  assert.equal(checkSticker({ chatKey: chat, activity: 'lively' }).ok, true, '第 2 张还能发')
  noteSend({ chatKey: chat, kind: 'sticker' })
  assert.equal(checkSticker({ chatKey: chat, activity: 'lively' }).ok, true, '第 3 张还能发')
  noteSend({ chatKey: chat, kind: 'sticker' })
  assert.equal(checkSticker({ chatKey: chat, activity: 'lively' }).reason, 'after-limit')
})

test('off 档：任何情况都不发图', () => {
  const chat = fresh()
  assert.equal(checkSticker({ chatKey: chat, activity: 'off' }).reason, 'activity-off')
  afterTurns(10)
  assert.equal(checkSticker({ chatKey: chat, activity: 'off' }).reason, 'activity-off')
})

test('硬闸不随档位放宽：有信息 / 难过 / 同气泡 / 多图', () => {
  const chat = fresh()
  afterTurns(5)
  for (const activity of ['quiet', 'normal', 'lively']) {
    assert.equal(checkSticker({ chatKey: chat, activity, text: '今天跑了 3 公里' }).ok, false, `${activity} 有信息仍拦`)
    noteIncoming({ chatKey: chat, text: '我今天特别难过', hasImage: false })
    assert.equal(checkSticker({ chatKey: chat, activity }).reason, 'comforting', `${activity} 难过仍拦`)
    noteIncoming({ chatKey: chat, text: '在吗', hasImage: false })
    assert.equal(checkSticker({ chatKey: chat, activity, text: '给你看' }).reason, 'same-bubble', `${activity} 同气泡仍拦`)
    assert.equal(checkSticker({ chatKey: chat, activity, images: 2 }).reason, 'multi-image', `${activity} 多图仍拦`)
  }
})

test('对方先发图：lively/quiet 都可以回一张（off 除外）', () => {
  const chat = fresh()
  noteIncoming({ chatKey: chat, text: '看图', hasImage: true })
  assert.equal(checkSticker({ chatKey: chat, activity: 'quiet' }).ok, true)
  assert.equal(checkSticker({ chatKey: chat, activity: 'off' }).reason, 'activity-off')
})

test('不传 activity = 旧行为（quiet）', () => {
  const chat = fresh()
  afterTurns(2)
  assert.equal(checkSticker({ chatKey: chat }).reason, 'too-soon')
  assert.deepEqual(activityProfile(''), activityProfile('quiet'))
  assert.deepEqual(activityProfile('lively'), { threshold: 0, maxConsecutive: 3 })
})
