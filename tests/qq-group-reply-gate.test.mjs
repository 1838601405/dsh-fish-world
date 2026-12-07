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

test('判据④：话题续接 —— 她刚说过话，接着聊就回（不再等攒够条数）', () => {
  const box = inbox()
  const r = box._shouldReplyForTest
  const target = { kind: 'group', chatKey: 'group:1', mode: 'normal' } // normal = 每 3 条
  // 第一次：没说过话、没点名 → 第 1 条不回
  assert.equal(r({ text: '第一条无关', parts: [] }, target, SELF), false)
  // 模拟她刚在这个群说过话
  box._markSpokeForTest('group:1')
  // 紧接着有人接话 → 必须回（这就是「话题没结束要跟上」）
  assert.equal(r({ text: '接着说这个', parts: [] }, target, SELF), true,
    '她刚说过话、对方接着聊 ⇒ 必须接，不能因为没攒够 3 条就不理')
})

test('判据⑤：话题续接有窗口 —— 她很久没说话就回到攒批口径', () => {
  const box = inbox()
  const r = box._shouldReplyForTest
  const target = { kind: 'group', chatKey: 'group:1', mode: 'normal' }
  box._markSpokeForTest('group:1', Date.now() - 10 * 60 * 1000) // 10 分钟前说过
  assert.equal(r({ text: '很久以后的无关话', parts: [] }, target, SELF), false,
    '超出续接窗口应回到攒批（否则等于永远全回）')
})

// ★ 2026-12-07 真机事故：群设 shy，主人只发了个「👍」（没 @），她照样回了一句。
//   根因是「话题续接」排在档位判断前面 —— 她刚说过话的两分钟里，连 shy 都被绕过。
test('判据⑥：shy 档下「刚说过话」也不能开闸 —— 只认点名', () => {
  const box = inbox()
  const r = box._shouldReplyForTest
  box._markSpokeForTest('group:1') // 她刚刚在这个群说过话
  assert.equal(r({ text: '👍', parts: [] }, GROUP_SHY, SELF), false,
    'shy 的语义是「只认点名」：续接是给 quiet/normal/active/frenzy 的，不能把 shy 绕过')
  // 点名仍然要回
  assert.equal(r({ text: '', parts: [{ kind: 'at', id: SELF }] }, GROUP_SHY, SELF), true,
    'shy 下 @ 到还是得回')
})
