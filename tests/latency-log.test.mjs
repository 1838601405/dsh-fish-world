// 延迟流水接线 · 单测（2026-12-02 工单）
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { appendLatency, latencyLogPath } from '../lib/latency-log.mjs'

const 根们 = []
const 临时根 = () => { const d = mkdtempSync(join(tmpdir(), 'fw-ll-')); 根们.push(d); return d }
process.on('exit', () => { for (const d of 根们) { try { rmSync(d, { recursive: true, force: true }) } catch {} } })

test('latencyLogPath：落在 <root>/鱼的状态/延迟.jsonl', () => {
  assert.ok(latencyLogPath('D:\\x').replace(/\\/g, '/').endsWith('鱼的状态/延迟.jsonl'))
})

test('appendLatency：追加一行合法 JSONL（platform/action/ms/at）', () => {
  const d = 临时根()
  const f = latencyLogPath(d)
  assert.equal(appendLatency(f, { platform: 'chat', action: 'suggest', ms: 123 }), true)
  assert.equal(appendLatency(f, { platform: 'gongdan', action: 'create', ms: 7 }), true)
  const lines = readFileSync(f, 'utf8').trim().split('\n')
  assert.equal(lines.length, 2)
  const r = JSON.parse(lines[0])
  assert.equal(r.platform, 'chat'); assert.equal(r.action, 'suggest'); assert.equal(r.ms, 123)
  assert.ok(r.at)
})

test('采样：rate=0 → 不写（默认开、可关）；rate=1 → 全写', () => {
  const d = 临时根()
  const f = latencyLogPath(d)
  assert.equal(appendLatency(f, { ms: 1 }, { rate: 0 }), false)
  assert.equal(existsSync(f), false) // 关着就一个字节都不写
  assert.equal(appendLatency(f, { ms: 1 }, { rate: 1 }), true)
  assert.ok(existsSync(f))
})

test('失败吞掉不抛（路径非法也不崩）', () => {
  // 给一个不可能创建的路径（把文件当目录）
  assert.doesNotThrow(() => appendLatency('', { ms: 1 }))
})
