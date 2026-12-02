#!/usr/bin/env node
// tools/latency-percentiles.mjs —— 延迟分位数看板（2026-12-02 工单：推理侧两条检查 之一）
//
// 纯本地、零模型调用。读一份 JSONL 耗时流水（每行 {platform, action, ms}），
// 按「平台+动作」聚最近 N 条，打印一行 P50/P90/P99。
//
// 用法：
//   node tools/latency-percentiles.mjs --demo        # 内置样本（49×100ms + 1×5000ms）自证
//   node tools/latency-percentiles.mjs <file.jsonl> [--n 50]
import { readFileSync } from 'node:fs'
import { aggregate, formatLine } from '../lib/latency-stats.mjs'

const DEMO = [
  ...Array.from({ length: 49 }, () => ({ platform: 'chat', action: 'reply', ms: 100 })),
  { platform: 'chat', action: 'reply', ms: 5000 },
]

const args = process.argv.slice(2)
const demo = args.includes('--demo')
const nIdx = args.indexOf('--n')
const n = nIdx >= 0 ? Number(args[nIdx + 1]) || 50 : 50
const file = args.find((a) => !a.startsWith('--') && a !== String(n))

let records = DEMO
if (!demo) {
  if (!file) { console.error('用法：node tools/latency-percentiles.mjs <file.jsonl> | --demo [--n 50]'); process.exit(2) }
  try {
    records = readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).map((l) => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean)
  } catch (e) { console.error('读不到流水：' + String(e?.message || e)); process.exit(2) }
}

const groups = aggregate(records, { n })
const keys = Object.keys(groups).sort()
if (!keys.length) { console.log('（没有耗时样本）'); process.exit(0) }
for (const k of keys) console.log(formatLine(k, groups[k]))
