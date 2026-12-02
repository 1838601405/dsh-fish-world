// 延迟分位数 · 单测（2026-12-02 工单：推理侧两条检查 之一）
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { percentile, summarize, aggregate, formatLine } from '../lib/latency-stats.mjs'

// 工单给的样本：49 条 100ms + 1 条 5000ms
const 长尾样本 = [...Array(49).fill(100), 5000]

test('判据1：49×100 + 1×5000 → P50=100、P99=5000（长尾在 P99 现形）', () => {
  const s = summarize(长尾样本)
  assert.equal(s.count, 50)
  assert.equal(s.p50, 100)
  assert.equal(s.p99, 5000)          // ★ 长尾被 P99 抓到
  assert.ok(s.mean < 250, '均值被拉平（≈198），单看均值看不出 5000 的长尾：' + s.mean)
  // ⚠ 工单原文写「P90 ≥ 4000」在数学上不成立：1/50 的离群点只影响 P98+，
  //    P90（第 45 个）=100。这里如实按 nearest-rank 断言 P90=100，并把 P99 当能红信号。
  assert.equal(s.p90, 100)
})

test('判据1：把聚合逻辑去掉（返回空/0）→ P99 就不再是 5000 ⇒ 本 test 红', () => {
  // 反证：如果 summarize 不排序/不取分位（比如直接返回空），下面必挂
  const s = summarize(长尾样本)
  assert.notEqual(s.p99, 0)
  assert.notEqual(s.p99, s.p50, 'P99 必须能区分长尾，不能等于 P50')
})

test('percentile：nearest-rank 边界', () => {
  assert.equal(percentile([100], 50), 100)
  assert.equal(percentile([], 90), 0)
  const a = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
  assert.equal(percentile(a, 50), 5)
  assert.equal(percentile(a, 90), 9)
  assert.equal(percentile(a, 100), 10)
})

test('summarize：过滤非有限/负数，不改入参', () => {
  const input = [100, NaN, -5, 200, 'x', 300]
  const s = summarize(input)
  assert.equal(s.count, 3) // 100/200/300
  assert.equal(input.length, 6) // 没改入参
  assert.equal(summarize([]).count, 0)
})

test('aggregate：按平台+动作分组、只取最近 n 条', () => {
  const records = [
    { platform: 'chat', action: 'suggest', ms: 100 },
    { platform: 'chat', action: 'suggest', ms: 200 },
    { platform: 'qq', action: 'send', ms: 50 },
  ]
  const g = aggregate(records, { n: 50 })
  assert.deepEqual(Object.keys(g).sort(), ['chat/suggest', 'qq/send'])
  assert.equal(g['chat/suggest'].count, 2)
  assert.equal(g['qq/send'].count, 1)
  // n 截断：只留最近 1 条
  const g1 = aggregate(records, { n: 1 })
  assert.equal(g1['chat/suggest'].count, 1)
  assert.equal(g1['chat/suggest'].p50, 200) // 最近一条
})

test('formatLine：一行看板文案', () => {
  const line = formatLine('聊天/suggest', { count: 50, mean: 198, p50: 100, p90: 100, p99: 5000 })
  assert.match(line, /P50\/P90\/P99 = 100\/100\/5000 ms/)
  assert.match(line, /n=50/)
})
