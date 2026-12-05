// 文字回复要记一轮（2026-12-05）
//
// 背景：06:22 真机上鱼说「它说离上一张太近，可上一张压根就不存在」——
//   → sticker-guard 的 turnsSinceSticker 从 0 起、只有 noteSend 才自增；
//   → 正常回复走 sendBubbles（qq-inbox:1492 有 noteStickerTurn），能记；
//   → 但模型自走 fish_world send 回文字时不记 → consecutiveStickers 永不归零、turns 永远 0
//     ⇒ 发满 3 张后永久卡住 / quiet·normal 档永远轮不到图。
// 本测试钉两件事：
//   ① tool.mjs 的 send 分支在文字发成功后调 noteStickerSend(kind:'text')（能红：删掉即红）；
//   ② 闸子本身：连发到上限后，记一轮文字会把 consecutive 归零、重新可发。
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

import { checkSticker, noteSend } from '../lib/sticker-guard.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const toolSrc = readFileSync(join(here, '..', 'lib', 'tool.mjs'), 'utf8')

test('判据①：tool.mjs send 分支记文字轮（能红：删掉这行就红）', () => {
  assert.ok(
    toolSrc.includes("noteStickerSend({ chatKey: tg.chat, kind: 'text' })"),
    'tool.mjs 的 send 回文字后必须 noteStickerSend(kind:text)，否则发满几张永久卡死',
  )
})

test('判据②：连发到上限后，记一轮文字 → 重新可发（文字轮会归零连发）', () => {
  const ck = 'tt-' + Date.now()
  // lively：连发 3 张
  noteSend({ chatKey: ck, kind: 'sticker' })
  noteSend({ chatKey: ck, kind: 'sticker' })
  noteSend({ chatKey: ck, kind: 'sticker' })
  const blocked = checkSticker({ chatKey: ck, text: '', activity: 'lively' })
  assert.equal(blocked.ok, false)
  assert.equal(blocked.reason, 'after-limit', '连发 3 张后应被 after-limit 拦住')
  // 回一条文字（= tool send 现在会做的事）→ 连发归零
  noteSend({ chatKey: ck, kind: 'text' })
  const again = checkSticker({ chatKey: ck, text: '', activity: 'lively' })
  assert.equal(again.ok, true, '记过一轮文字后，应重新能发图（不再永久卡死）')
})

test('判据③：quiet 档，记满 3 轮文字后才轮得到图（不记就永远轮不到）', () => {
  const ck = 'qt-' + Date.now()
  assert.equal(checkSticker({ chatKey: ck, text: '', activity: 'quiet' }).reason, 'too-soon')
  noteSend({ chatKey: ck, kind: 'text' })
  noteSend({ chatKey: ck, kind: 'text' })
  assert.equal(checkSticker({ chatKey: ck, text: '', activity: 'quiet' }).reason, 'too-soon', '2 轮还不够')
  noteSend({ chatKey: ck, kind: 'text' })
  assert.equal(checkSticker({ chatKey: ck, text: '', activity: 'quiet' }).ok, true, '满 3 轮应能发')
})
