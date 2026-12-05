// A11 item5：群里「不逐条回」——只点名/@/叫名字才回，其余潜水（默认 shy）
// 判据（能红）：
//   ① shy 档：没点名的一串闲聊 → 一路 false（0 回）；
//   ② @ 到鱼 → true；叫到她名字（小鲸鱼…）→ true；
//   ③ 私聊一律算找她 → true（不受群闸影响）。
import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createQQInbox } from '../lib/qq-inbox.mjs'

function inbox() {
  const root = mkdtempSync(join(tmpdir(), 'fw-gate-'))
  return createQQInbox({
    qq: {
      send: async () => ({ ok: true }), sendTextBatch: async () => ({ ok: true }),
      isMuted: () => false, recent: () => [], recentSent: () => [], bridgeConfig: () => ({}),
    },
    world: {
      status: () => ({ worldPath: root }),
      listRelations: () => ({ owner: { qqId: '1' } }),
      chatTargets: () => [{ chatKey: 'group:1', kind: 'group', sessionId: 's1' }],
    },
    deliver: async () => ({ ok: true }),
    getConfig: () => ({ qq: {} }),
  })
}

const SELF = 'fish-self-id'
const GROUP_SHY = { kind: 'group', chatKey: 'group:1', mode: 'shy' }

test('判据①：shy 档下，10 条没点名的闲聊 → 0 回', () => {
  const r = inbox()._shouldReplyForTest
  let replies = 0
  for (let i = 0; i < 10; i++) {
    if (r({ text: '随便聊聊第' + i + '句', parts: [] }, GROUP_SHY, SELF)) replies++
  }
  assert.equal(replies, 0, 'shy 档没点名就该 0 回，别逐条回')
})

test('判据②：@ 到鱼 / 叫到名字 → 回', () => {
  const r = inbox()._shouldReplyForTest
  assert.equal(r({ text: '', parts: [{ kind: 'at', id: SELF }] }, GROUP_SHY, SELF), true, '@ 要回')
  assert.equal(r({ text: '小鲸鱼在吗', parts: [] }, GROUP_SHY, SELF), true, '叫名字要回')
  assert.equal(r({ text: '大肥鱼出来', parts: [] }, GROUP_SHY, SELF), true, '叫绰号要回')
})

test('判据③：私聊一律算找她（不受群闸影响）', () => {
  const r = inbox()._shouldReplyForTest
  assert.equal(r({ text: '嗯', parts: [] }, { kind: 'private', chatKey: 'private:2' }, SELF), true)
})
