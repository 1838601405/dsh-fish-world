// 鱼的工单 · 会话旁听接线（2026-12-02 L37 数据腿修复）· 单测
//
// 背景：主人私聊走 dsh-qq-bridge → DSH 会话，不经过 from-bridge；
//       原来 gongdan 只挂 receive()，对主人私聊永不触发。改挂会话旁听：
//       主人会话→private:<ownerQQ>；绑定会话→真 chatKey；陌生/未绑定→不生成；群聊不生成。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { observeTarget, maybeCreateTicket, detectCandidate, TICKET_DIR } from '../lib/gongdan.mjs'

test('observeTarget：主人会话 → private:<ownerQQ>', () => {
  const t = observeTarget({ isOwnerSession: true, ownerQQ: '1838601405' })
  assert.deepEqual(t, { chatType: 'private', chatKey: 'private:1838601405' })
})

test('observeTarget：主人会话但没 ownerQQ → null（不生成）', () => {
  assert.equal(observeTarget({ isOwnerSession: true, ownerQQ: '' }), null)
})

test('observeTarget：绑定私聊 → private；绑定群 → group；未绑定 → null', () => {
  assert.equal(observeTarget({ boundChatKey: 'private:10001' }).chatType, 'private')
  assert.equal(observeTarget({ boundChatKey: 'group:555' }).chatType, 'group')
  assert.equal(observeTarget({ boundChatKey: '' }), null)
})

// 模拟观察器接线：拿到 observeTarget 结果后喂给 maybeCreateTicket
function observeAndMaybeCreate(root, { isOwnerSession, ownerQQ, boundChatKey, text, messageId }) {
  const t = observeTarget({ isOwnerSession, ownerQQ, boundChatKey })
  if (!t) return { ok: false, skipped: 'no-target' }
  const d = detectCandidate({ text, chatType: t.chatType, trigger: 'message' })
  if (!d.ok) return { ok: false, skipped: 'not-a-candidate', reason: d.reason }
  return maybeCreateTicket({ root, text, chatType: t.chatType, chatKey: t.chatKey, messageId, trigger: 'message' })
}

test('接线：主人私聊「记一下：X」→ 真生成工单（四项）', () => {
  const root = mkdtempSync(join(tmpdir(), 'gd-observe-'))
  const r = observeAndMaybeCreate(root, { isOwnerSession: true, ownerQQ: '1838601405', text: '记一下：把鱼的工单页验收掉，判据是能点开详情看到来源', messageId: 'm1' })
  assert.equal(r.ok, true, r.reason)
  // 读 index.json 验四项
  const idx = JSON.parse(readFileSync(join(root, TICKET_DIR, 'index.json'), 'utf8'))
  const it = idx.items.find((x) => x.id === r.item.id)
  assert.ok(it, '工单要在 index 里')
  assert.ok(it.title && it.title.includes('鱼的工单页验收掉'), '标题该是事项本身（剥了「记一下：」）')
  assert.equal(it.status, '未开工')
  assert.equal(it.source.type, 'message')
  assert.equal(it.source.chatKey, 'private:1838601405')
  rmSync(root, { recursive: true, force: true })
})

test('接线：群聊同文本 → 不生成（chatType=group 被拒）', () => {
  const root = mkdtempSync(join(tmpdir(), 'gd-observe-g-'))
  const r = observeAndMaybeCreate(root, { boundChatKey: 'group:555', text: '记一下：把鱼的工单页验收掉', messageId: 'm2' })
  assert.equal(r.ok, false)
  assert.ok(/群|group|私聊/.test(String(r.reason || r.skipped || '')), '应因群聊被拒：' + JSON.stringify(r))
  assert.equal(existsSync(join(root, TICKET_DIR)), false, '群聊不该建目录')
  rmSync(root, { recursive: true, force: true })
})

test('接线：陌生人/未绑定私聊 → observeTarget=null → 不生成', () => {
  const root = mkdtempSync(join(tmpdir(), 'gd-observe-u-'))
  const r = observeAndMaybeCreate(root, { isOwnerSession: false, boundChatKey: '', text: '记一下：把鱼的工单页验收掉', messageId: 'm3' })
  assert.equal(r.ok, false)
  assert.equal(r.skipped, 'no-target')
  assert.equal(existsSync(join(root, TICKET_DIR)), false)
  rmSync(root, { recursive: true, force: true })
})
