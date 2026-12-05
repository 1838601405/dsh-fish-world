// 演示/测试钩子 _readyToFlushForTest（2026-12-05）
//
// 为什么要有：演示页要展示「这一批现在该不该回」，必须调**生产同一个** readyToFlush，
// 不能在演示脚本里复制一份规则（复制就会漂）。所以从 createQQInbox 暴露一个薄钩子。
// 本测试钉住：钩子存在，且行为 = 安静窗口 / 最长等待 / 插话窗口 三者的并集。
import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createQQInbox } from '../lib/qq-inbox.mjs'

function makeInbox(clockRef) {
  const root = mkdtempSync(join(tmpdir(), 'hook-'))
  const qq = {
    send: async () => ({ ok: true }),
    sendTextBatch: async () => ({ ok: true }),
    isMuted: () => false,
    recent: () => [],
    recentSent: () => [],
    bridgeConfig: () => ({}),
  }
  const world = {
    status: () => ({ worldPath: root }),
    listRelations: () => ({ owner: { qqId: '1' } }),
    chatTargets: () => [{ chatKey: 'private:1', enabled: true, sessionId: 's1' }],
  }
  return createQQInbox({ qq, world, deliver: async () => ({ ok: true }), now: () => clockRef.t })
}

function batchAt(firstAt, lastAt, count = 1) {
  const messages = Array.from({ length: count }, (_, i) => ({ text: '闲聊', at: firstAt + i }))
  return { messages, firstAt, lastAt, lastSpeaker: { text: '闲聊' }, target: { chatKey: 'private:1' } }
}

const base = { batchQuietSec: 6, batchMaxWaitSec: 20, batchUnfinishedExtraSec: 0, batchInterjectSec: 0, batchInterjectMinMessages: 0 }

test('钩子存在（演示靠它，不许删）', () => {
  const clock = { t: 0 }
  const inbox = makeInbox(clock)
  assert.equal(typeof inbox._readyToFlushForTest, 'function')
})

test('安静窗口：最后一条过了 6s → 该回', () => {
  const clock = { t: 10_000 }
  const inbox = makeInbox(clock)
  const b = batchAt(3_000, 4_000) // 最后一条在 4s，现在 10s → 静了 6s
  assert.equal(inbox._readyToFlushForTest(b, base), true)
})

test('没安静、也没到最长等待 → 不回', () => {
  const clock = { t: 8_000 }
  const inbox = makeInbox(clock)
  const b = batchAt(2_000, 7_000) // 静了 1s，firstAt 才 6s
  assert.equal(inbox._readyToFlushForTest(b, base), false)
})

test('一直不安静 → 到最长等待 20s 必回（不许永远不回）', () => {
  const clock = { t: 21_000 }
  const inbox = makeInbox(clock)
  const b = batchAt(1_000, 20_000) // 一直有消息，最后一条 1s 前
  assert.equal(inbox._readyToFlushForTest(b, base), true)
})

test('插话窗口：≥3 条且等了 10s → 不等安静就回', () => {
  const clock = { t: 11_000 }
  const inbox = makeInbox(clock)
  const b = batchAt(1_000, 10_500, 4)
  const withInterject = { ...base, batchInterjectSec: 10, batchInterjectMinMessages: 3 }
  assert.equal(inbox._readyToFlushForTest(b, withInterject), true, '插话该触发')
  assert.equal(inbox._readyToFlushForTest(b, base), false, '关掉插话就不该提前')
})
