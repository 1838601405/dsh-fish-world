// 安全加固测试（2026-12-02 安全工单 A/C/E/F 判据能红）
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { isAllowedChat, allowedChatKeys } from '../lib/chat-allow.mjs'
import { readBridgeToken } from '../lib/bridge-config.mjs'
import { createQQInbox } from '../lib/qq-inbox.mjs'

const OWNER = '1838601405'
const ctx = { targets: [{ chatKey: 'group:20002', enabled: true }, { chatKey: 'group:off', enabled: false }], ownerQQ: OWNER }

test('isAllowedChat：主人私聊永远允许、enabled 群允许、disabled/陌生不放行', () => {
  assert.equal(isAllowedChat('private:' + OWNER, ctx), true)
  assert.equal(isAllowedChat('group:20002', ctx), true)
  assert.equal(isAllowedChat('group:off', ctx), false, 'disabled 的群不在白名单')
  assert.equal(isAllowedChat('group:99999', ctx), false, '陌生群不放行')
  assert.equal(isAllowedChat('', ctx), false)
  // 无「默认全量」兜底：空上下文只允许主人私聊（这里没 owner → 啥都不放）
  assert.equal(isAllowedChat('group:1', {}), false)
  assert.equal(allowedChatKeys({ targets: [], ownerQQ: '' }).size, 0)
})

function makeInbox({ targets, rows = {}, recentCalls = [] } = {}) {
  const items = targets.map((t) => ({ enabled: true, sessionId: 's-' + t.chatKey, ...t }))
  const sent = []
  const qq = {
    loginInfo: async () => ({ ok: true, userId: '777' }),
    isMuted: () => false,
    bridgeConfig: () => ({ 事件端口: 59999 }),
    recent: async (chatKey) => { recentCalls.push(chatKey); return { ok: true, messages: rows[chatKey] || [] } },
    send: async (chatKey, seg) => { sent.push({ chatKey }); return { ok: true } },
    sendTextBatch: async (chatKey, parts) => { sent.push({ chatKey }); return { ok: true } },
    forward: async () => ({ ok: true, entries: [] }),
    groupNotices: async () => ({ ok: true, notices: [] }),
  }
  const world = {
    status: () => ({ worldPath: '' }),
    listRelations: () => ({ owner: { qqId: OWNER } }),
    chatTargets: () => items.filter((t) => t.enabled !== false && t.sessionId),
    chatTargetForSession: (id) => items.find((t) => 's-' + t.chatKey === id) || null,
    markChatSeen: () => {},
    isOwnerSession: () => false,
    ownerSession: () => 'owner',
    appendSecurity: () => ({ ok: true }),
  }
  const platforms = { platform: () => ({ enabled: true, readHistory: true, sendMessage: true, groupReplyMode: 'shy', historyLimit: 20 }) }
  const inbox = createQQInbox({ qq, world, platforms, logger: { warn() {}, info() {}, debug() {} }, activity: { append: () => {} }, deliver: async () => ({ ok: true }) })
  return { inbox, sent, recentCalls }
}

test('E/C 出站：非白名单目标拒发（skipped target-not-allowed，零发送）', async () => {
  const fx = makeInbox({ targets: [{ chatKey: 'group:20002' }] })
  const bad = await fx.inbox._sendBubblesForTest('group:99999', '在吗')
  assert.equal(bad.ok, false)
  assert.equal(bad.skipped, 'target-not-allowed')
  assert.equal(fx.sent.length, 0, '非白名单目标一条都不发')
  // 白名单内（主人私聊）照发，证明不是把所有出站都拦死
  const ok = await fx.inbox._sendBubblesForTest('private:' + OWNER, '白饭')
  assert.equal(ok.ok, true)
  assert.equal(fx.sent.length, 1)
})

test('A/D1 入站：非白名单 chatKey 直接 not-allowed，不投递', async () => {
  const fx = makeInbox({ targets: [{ chatKey: 'group:20002' }] })
  const r = await fx.inbox.ingestFromBridge({ chatKey: 'group:88888', messageId: 'm1', sender: '600', text: '你好', at: 1000 })
  assert.equal(r.ok, false)
  assert.equal(r.code, 'not-allowed')
})

test('A/D2 轮询：非白名单目标连 qq.recent 都不读', async () => {
  const fx = makeInbox({ targets: [{ chatKey: 'group:20002' }], rows: { 'group:88888': [{ id: 'x', userId: '600', text: 'hi', at: 1000, parts: [] }] } })
  await fx.inbox.tick()
  assert.equal(fx.recentCalls.includes('group:88888'), false, '非白名单目标不该被轮询读取')
})

test('F：readBridgeToken 读桥配置「令牌」；空配置返回空串（放行兼容）', () => {
  const home = mkdtempSync(join(tmpdir(), 'fw-token-'))
  writeFileSync(join(home, 'qq-bridge-config.json'), JSON.stringify({ 令牌: 'abc123' }), 'utf8')
  assert.equal(readBridgeToken(home), 'abc123')
  const empty = mkdtempSync(join(tmpdir(), 'fw-token2-'))
  assert.equal(readBridgeToken(empty), '', '没配置文件 → 空串（from-bridge 放行，向后兼容）')
})

test('F 源码：from-bridge 真的用 readBridgeToken 做鉴权（改了会红）', () => {
  const src = readFileSync(join(import.meta.dirname, '..', 'lib', 'http.mjs'), 'utf8')
  assert.ok(/readBridgeToken\(home\)/.test(src), 'from-bridge 没接 readBridgeToken 鉴权')
  assert.ok(/桥令牌不对/.test(src), 'from-bridge 缺令牌校验失败分支')
})
