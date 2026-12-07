// 工单-QQ收投abort要重试 · 读取(abort)侧判定
// 判据1：读取失败不推进游标、下一跳重读（消息不丢）
// 判据3：连续失败 ≥3 次，lastError 明确报「连续 N 次读取失败」
// 判据5：每次 abort 留 activity(kind=read)
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { createWorldStore } from '../lib/world.mjs'
import { createQQInbox } from '../lib/qq-inbox.mjs'

function fakeServices(ws, sid) {
  return { registry: { list: () => [{ path: ws, sessionIds: [sid] }] }, sessions: { get: () => ({ cwd: ws }) }, agents: { list: () => [{ session: { id: sid, cwd: ws } }] } }
}
function worldWith(ws, oq, os) {
  const home = mkdtempSync(join(tmpdir(), 'fw-ra-home-'))
  const qq = { bridgeConfig: () => ({ 私聊QQ: oq, 目标会话: os }) }
  const w = createWorldStore({ home, qq })
  w.setServices(fakeServices(ws, os))
  return w
}
function clock(start = 1_000_000) {
  let t = start
  const n = () => t
  n.advance = (ms) => { t += ms }
  return n
}

test('读取 abort：游标不前进、连续失败计数 + activity 留痕，3 次后 lastError 报红，恢复后投递', async () => {
  const c = clock()
  const world = worldWith(mkdtempSync(join(tmpdir(), 'fw-ra-ws-')), '10000001', 'session-owner-ra')
  world.updateChats([{ chatKey: 'private:222333', sessionId: 'session-friend-ra' }])
  world.markChatSeen('private:222333', { at: 500 })
  const acts = []
  let mode = 'abort'
  const qq = {
    bridgeConfig: () => ({ 私聊QQ: '10000001', 目标会话: 'session-owner-ra' }),
    loginInfo: async () => ({ ok: true, userId: '777' }),
    recent: async () => (mode === 'abort'
      ? { ok: false, reason: 'This operation was aborted' }
      : { ok: true, messages: [{ id: 'b1', userId: '222333', nickname: '阿明', text: '在吗', at: 900, parts: [] }] }),
    isMuted: () => false,
    send: async () => ({ ok: true }),
  }
  const delivered = []
  const inbox = createQQInbox({
    qq,
    platforms: { platform: () => ({ enabled: true, readHistory: true, sendMessage: true, historyLimit: 20 }) },
    world,
    logger: { warn() {} },
    deliver: async (m) => { delivered.push(m); return { ok: true } },
    now: c,
    activity: { append: (a) => acts.push(a) },
  })

  for (let i = 0; i < 3; i++) { await inbox.tick(); c.advance(20_000) }
  assert.equal(world.chatTargets()[0].cursorAt, 500, '读取失败不能推进游标（否则消息永久丢）')
  const reads = acts.filter((a) => a.kind === 'read')
  assert.ok(reads.length >= 3, 'abort 要留 activity(kind=read)，实得 ' + reads.length)
  const st = inbox.status()
  assert.match(String(st.lastError || ''), /连续 .* 次读取失败/, '3 次后 lastError 要报红，实得：' + st.lastError)

  mode = 'ok'
  c.advance(30_000)
  await inbox.tick()
  await inbox.flushAll?.() // 投递走攒批：读进来后强制 flush 一次
  assert.equal(delivered.length, 1, '恢复后应投递')
  assert.equal(world.chatTargets()[0].cursorAt, 900, '成功后推进到这条')
})
