// #sl 去特殊化：与普通文本完全同路（2026-12-02 安全工单 B/D3）
//
// 主人 2026-12-02 拍板：#sl 在 QQ 里**当作正常消息** —— 不特殊路由、不特殊静默。
//   · 从群里发 → 按群规则投递、回复回**原群**；
//   · 从私聊发 → 回原私聊；
//   · 非主人发 #sl = 普通文本（白名单内照常，白名单外被入站白名单拦）。
// 能红：谁把「强制改写 private:<主人号>」或「非主人丢弃」加回来 → 这些断言就红。
import assert from 'node:assert/strict'
import test from 'node:test'

import { createQQInbox } from '../lib/qq-inbox.mjs'

const OWNER = '1838601405'
const OWNER_PRIVATE = 'private:' + OWNER
const cleanSid = (id) => String(id == null ? '' : id).replace(/^session-/, '')

function fixture({ targets, rows = {}, deliverImpl, cfg } = {}) {
  const items = targets.map((t) => ({ enabled: true, mode: '', cursorAt: 0, ...t }))
  const sent = []
  const delivered = []
  const activity = []
  const qq = {
    loginInfo: async () => ({ ok: true, userId: '777', nickname: '鱼' }),
    isMuted: () => false,
    bridgeConfig: () => ({ 目标会话: '', 事件端口: 59999 }),
    recent: async (chatKey) => ({ ok: true, messages: rows[chatKey] || [] }),
    send: async (chatKey, segments) => { sent.push({ chatKey, text: segments.map((s) => s.text).join('') }); return { ok: true } },
    sendTextBatch: async (chatKey, texts) => { for (const t of texts) sent.push({ chatKey, text: t }); return { ok: true } },
    forward: async () => ({ ok: true, entries: [] }),
    groupNotices: async () => ({ ok: true, notices: [] }),
    poke: async () => ({ ok: true }),
  }
  const world = {
    status: () => ({ worldPath: '' }),
    listRelations: () => ({ owner: { qqId: OWNER }, people: [] }),
    chatTargets: () => items.filter((t) => t.enabled !== false && t.sessionId),
    chatWhitelist: () => items.slice(),
    chatTargetForSession: (id) => items.find((t) => cleanSid(t.sessionId) === cleanSid(id)) || null,
    markChatSeen: (chatKey, patch) => { const t = items.find((x) => x.chatKey === chatKey); if (t) t.cursorAt = Number(patch && patch.at) || t.cursorAt },
    isOwnerSession: (id) => cleanSid(id) === 'owner',
    ownerSession: () => 'owner',
    appendSecurity: () => ({ ok: true }),
  }
  const platforms = { platform: () => ({ enabled: true, readHistory: true, sendMessage: true, groupReplyMode: 'shy', historyLimit: 20, ...(cfg || {}) }) }
  const inbox = createQQInbox({
    qq, world, platforms,
    logger: { warn() {}, info() {}, debug() {} },
    activity: { append: (row) => activity.push(row) },
    deliver: async (payload) => { delivered.push(payload); return deliverImpl ? deliverImpl(payload) : { ok: true } },
  })
  return { inbox, sent, delivered, activity, items }
}

const GROUP = { chatKey: 'group:20002', kind: 'group', sessionId: 'session-g20002', mode: 'frenzy' }

test('#sl 与普通文本同路（群）：投递到原群、回复回原群，不改写私聊', async () => {
  const fx = fixture({ targets: [GROUP] })
  const r = await fx.inbox.ingestFromBridge({ chatKey: 'group:20002', messageId: 'm1', sender: OWNER, text: '#sl', at: 1000 })
  assert.equal(r.delivered, true, '主人发的 #sl 当普通消息处理')
  assert.equal(fx.delivered.length, 1)
  assert.equal(fx.delivered[0].chatKey, 'group:20002', '★ 投递目标 = 原群（不改成主人私聊）')
  assert.equal(fx.delivered[0].kind, 'group')
  await fx.inbox.onTurnEnd({ sessionId: 'session-g20002', text: '状态正常' })
  assert.equal(fx.sent.length, 1)
  assert.equal(fx.sent[0].chatKey, 'group:20002', '★ 回复回原群（不再只发私聊）')
})

test('#sl 与普通文本同路（私聊）：回原私聊', async () => {
  const fx = fixture({ targets: [{ chatKey: OWNER_PRIVATE, kind: 'private', sessionId: 'session-powner' }] })
  const r = await fx.inbox.ingestFromBridge({ chatKey: OWNER_PRIVATE, messageId: 'm2', sender: OWNER, text: '#sl', at: 1001 })
  assert.equal(r.delivered, true)
  assert.equal(fx.delivered[0].chatKey, OWNER_PRIVATE)
  await fx.inbox.onTurnEnd({ sessionId: 'session-powner', text: '状态正常' })
  assert.equal(fx.sent[0].chatKey, OWNER_PRIVATE)
})

test('非主人发 #sl = 普通文本：群 frenzy 下照常投递，不再当命令丢弃', async () => {
  const fx = fixture({ targets: [GROUP] })
  const r = await fx.inbox.ingestFromBridge({ chatKey: 'group:20002', messageId: 'm3', sender: '600', nickname: '路人', text: '#sl', at: 1002 })
  assert.notEqual(r.reason, 'command', '★ 不再有「非主人 #sl 当命令丢弃」分支')
  assert.equal(fx.delivered.length, 1, '当普通消息投递')
  assert.equal(fx.delivered[0].chatKey, 'group:20002')
})

test('#sl 和普通文本逐字段一致（同一条群消息投递目标相同）', async () => {
  const fx = fixture({ targets: [GROUP] })
  await fx.inbox.ingestFromBridge({ chatKey: 'group:20002', messageId: 'x1', sender: OWNER, text: '#sl', at: 1003 })
  await fx.inbox.ingestFromBridge({ chatKey: 'group:20002', messageId: 'x2', sender: OWNER, text: '在吗', at: 1004 })
  assert.equal(fx.delivered.length, 2)
  assert.equal(fx.delivered[0].chatKey, fx.delivered[1].chatKey, '★ #sl 与普通文本 chatKey 相同')
  assert.equal(fx.delivered[0].kind, fx.delivered[1].kind, '★ #sl 与普通文本 kind 相同')
})

test('tick 轮询：#sl 当普通消息投原群、回合回原群', async () => {
  const fx = fixture({
    // #sl 现在和普通文本一样会进攒批桶 —— 关掉攒批才断言得到「直投」。
    cfg: { batchEnabled: false },
    targets: [{ ...GROUP, cursorAt: 1000 }],
    rows: { 'group:20002': [{ id: 't1', userId: OWNER, nickname: '主人', text: '#sl', at: 2000, parts: [] }] },
  })
  const r = await fx.inbox.tick()
  assert.equal(r.ok, true)
  assert.equal(fx.delivered.length, 1)
  assert.equal(fx.delivered[0].chatKey, 'group:20002', '★ 轮询投递目标 = 原群')
  await fx.inbox.onTurnEnd({ sessionId: 'session-g20002', text: '状态正常' })
  assert.equal(fx.sent[0].chatKey, 'group:20002')
})

test('tick 轮询：外人发 #sl 当普通消息投递（不再丢弃）', async () => {
  const fx = fixture({
    cfg: { batchEnabled: false },
    targets: [{ ...GROUP, cursorAt: 1000 }],
    rows: { 'group:20002': [{ id: 't2', userId: '600', nickname: '路人', text: '#sl', at: 2000, parts: [] }] },
  })
  const r = await fx.inbox.tick()
  assert.equal(r.ok, true)
  assert.equal(fx.delivered.length, 1, '★ 外人 #sl 当普通消息投递（旧行为是丢弃）')
  assert.equal(fx.delivered[0].chatKey, 'group:20002')
})
