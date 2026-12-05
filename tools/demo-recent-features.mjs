#!/usr/bin/env node
// 演示最近两个功能（跑真实现，不复制规则）：
//   ① 发图积极性四档（lib/sticker-guard.mjs 的 checkSticker / noteSend）
//   ② QQ 攒批 + 插话窗口（lib/qq-inbox.mjs 的 readyToFlush，经测试钩子直接调用）
//
// 用法：
//   node tools/demo-recent-features.mjs            人读表格
//   node tools/demo-recent-features.mjs --json     JSON（给别的程序/页面用）
//   node tools/demo-recent-features.mjs --html <路径>  写一份可离线打开的演示页
import { writeFileSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { checkSticker, noteSend, noteIncoming } from '../lib/sticker-guard.mjs'
import { createQQInbox } from '../lib/qq-inbox.mjs'

const LEVELS = ['off', 'quiet', 'normal', 'lively']
const LEVEL_LABEL = { off: '不发图', quiet: '看气氛(3-5轮)', normal: '活跃(2轮)', lively: '每轮都可以' }
const TURNS = 12

// ── ① 发图积极性：12 轮闲聊里放行几次 ───────────────────────────────
function runStickerLadder(level) {
  const chatKey = 'demo-ladder-' + level + '-' + Math.random()
  const blocked = {}
  let sent = 0
  const timeline = []
  for (let i = 1; i <= TURNS; i++) {
    const r = checkSticker({ chatKey, text: '', activity: level })
    if (r.ok) {
      sent++
      noteSend({ chatKey, kind: 'sticker' })
      timeline.push('图')
    } else {
      blocked[r.reason] = (blocked[r.reason] || 0) + 1
      noteSend({ chatKey, kind: 'text' })
      timeline.push('文')
    }
  }
  return { level, label: LEVEL_LABEL[level], turns: TURNS, sent, ratio: sent / TURNS, blocked, timeline }
}

// ── ② 硬闸：这几种情况任何档位都不许发 ─────────────────────────────
// 单独判硬闸（需要先把状态设成对方难过）
function gateProbe(name, setup, args) {
  const chatKey = 'demo-gate-' + name + Math.random()
  if (setup) setup(chatKey)
  const r = checkSticker({ chatKey, ...args })
  return { name, ok: r.ok, reason: r.reason || '' }
}

// ── ③ QQ 攒批：消息排期 → 什么时候真的回 ────────────────────────────
function makeInbox(clockRef) {
  const root = mkdtempSync(join(tmpdir(), 'demo-inbox-'))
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
  return createQQInbox({
    qq,
    world,
    deliver: async () => ({ ok: true }),
    now: () => clockRef.t,
  })
}

function simulateFlush({ settings, schedule, label, stepMs = 250, horizonMs = 60_000 }) {
  const clockRef = { t: 0 }
  const inbox = makeInbox(clockRef)
  const batch = { messages: [], firstAt: 0, lastAt: 0, lastSpeaker: { text: '' }, target: { chatKey: 'private:1' } }
  let idx = 0
  let flushedAt = null
  for (let t = 0; t <= horizonMs; t += stepMs) {
    clockRef.t = t
    while (idx < schedule.length && schedule[idx] <= t) {
      const at = schedule[idx]
      if (!batch.messages.length) batch.firstAt = at
      batch.messages.push({ text: '闲聊', at })
      batch.lastAt = at
      batch.lastSpeaker = { text: '闲聊' }
      idx++
    }
    if (!batch.messages.length) continue
    if (inbox._readyToFlushForTest(batch, settings)) {
      flushedAt = t
      break
    }
  }
  return { label, settings, schedule, flushedAt, messages: schedule.length }
}

function runBatching() {
  const busySchedule = [0, 3000, 6000, 9000, 12000, 15000, 18000, 21000] // 每 3 秒一条，一直没安静
  const stopSchedule = [0, 2000, 4000] // 说 3 句就停了
  const base = { batchQuietSec: 6, batchMaxWaitSec: 20, batchUnfinishedExtraSec: 0 }
  return {
    busy: [
      simulateFlush({ label: '只等安静（关掉插话 = 旧行为）', settings: { ...base, batchInterjectSec: 0, batchInterjectMinMessages: 0 }, schedule: busySchedule }),
      simulateFlush({ label: '攒批 + 插话窗口（当前）', settings: { ...base, batchInterjectSec: 10, batchInterjectMinMessages: 3 }, schedule: busySchedule }),
    ],
    stop: [
      simulateFlush({ label: '只等安静（关掉插话）', settings: { ...base, batchInterjectSec: 0, batchInterjectMinMessages: 0 }, schedule: stopSchedule }),
      simulateFlush({ label: '攒批 + 插话（当前）', settings: { ...base, batchInterjectSec: 10, batchInterjectMinMessages: 3 }, schedule: stopSchedule }),
    ],
    perMessageReply: { label: '逐条回（对照：本项目不这么做）', replies: busySchedule.length, schedule: busySchedule },
  }
}

// ── 组装 ────────────────────────────────────────────────────────────
const ladder = LEVELS.map(runStickerLadder)
const hardGates = [
  gateProbe('图与文字挤同一条', null, { text: '哈哈', activity: 'lively' }),
  gateProbe('一条要发两张图', null, { text: '', images: 2, activity: 'lively' }),
  gateProbe('对方在难过', (ck) => noteIncoming({ chatKey: ck, text: '我有点难过' }), { text: '', activity: 'lively' }),
  gateProbe('主人把发图关了', null, { text: '', activity: 'off' }),
]
const batching = runBatching()

const data = { ladder, hardGates, batching, turns: TURNS }

const wantJson = process.argv.includes('--json')
const htmlIdx = process.argv.indexOf('--html')

if (wantJson) {
  console.log(JSON.stringify(data, null, 2))
} else if (htmlIdx > 0) {
  const out = process.argv[htmlIdx + 1]
  writeFileSync(out, renderHtml(data), 'utf8')
  console.log('已写出演示页：' + out)
} else {
  console.log('=== ① 发图积极性：12 轮闲聊里能配几张图 ===')
  for (const row of ladder) {
    const bars = row.timeline.map((x) => (x === '图' ? '■' : '·')).join('')
    console.log(`  ${row.label.padEnd(14)} 发 ${String(row.sent).padStart(2)}/${row.turns}  ${bars}  ${JSON.stringify(row.blocked)}`)
  }
  console.log('\n=== ② 硬闸（任何档位都不放）===')
  for (const g of hardGates) console.log(`  ${g.ok ? '✗ 没拦住!' : '✓ 拦住'}  ${g.name}${g.reason ? '（' + g.reason + '）' : ''}`)
  console.log('\n=== ③ 一直有人说话、始终不安静 ===')
  for (const s of batching.busy) console.log(`  ${s.label.padEnd(26)} → 第 ${(s.flushedAt ?? 0) / 1000}s 才回（共 ${s.messages} 条）`)
  console.log(`  ${batching.perMessageReply.label.padEnd(26)} → 回 ${batching.perMessageReply.replies} 次（一句一回）`)
  console.log('\n=== ④ 说完就停 ===')
  for (const s of batching.stop) console.log(`  ${s.label.padEnd(26)} → 第 ${(s.flushedAt ?? 0) / 1000}s 回（共 ${s.messages} 条）`)
  console.log('\n加 --json 出机器读，加 --html <路径> 出演示页。')
}

function renderHtml(d) {
  const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]))
  const ladderRows = d.ladder
    .map((r) => {
      const pct = Math.round(r.ratio * 100)
      const cells = r.timeline.map((x) => `<span class="cell ${x === '图' ? 'on' : 'off'}">${x}</span>`).join('')
      return `<tr><td>${esc(r.label)}</td><td class="num">${r.sent}/${r.turns}</td><td><div class="bar"><i style="width:${pct}%"></i></div></td><td class="num">${pct}%</td><td class="tl">${cells}</td><td class="muted">${esc(JSON.stringify(r.blocked))}</td></tr>`
    })
    .join('')
  const gateRows = d.hardGates
    .map((g) => `<tr><td>${esc(g.name)}</td><td>${g.ok ? '<b class="bad">没拦住</b>' : '<b class="good">拦住</b>'}</td><td class="muted">${esc(g.reason)}</td></tr>`)
    .join('')
  const rowsOf = (list) =>
    list
      .map((s) => `<tr><td>${esc(s.label)}</td><td class="num">${s.messages}</td><td class="num">${s.flushedAt == null ? '没回' : (s.flushedAt / 1000) + 's'}</td></tr>`)
      .join('')
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>发图积极性 + QQ 节奏 · 演示</title>
<style>
body{background:#0f1216;color:#e6edf3;font:14px/1.6 "Microsoft YaHei",system-ui,sans-serif;margin:0;padding:28px 32px}
h1{font-size:20px;margin:0 0 4px}h2{font-size:15px;margin:26px 0 8px;color:#9cc4ff}
p.note{color:#8b98a5;margin:0 0 14px}
table{border-collapse:collapse;width:100%;margin:6px 0 4px}
th,td{border-bottom:1px solid #232a33;padding:7px 10px;text-align:left;vertical-align:middle}
th{color:#8b98a5;font-weight:500;font-size:12px}
.num{text-align:right;font-variant-numeric:tabular-nums}
.muted{color:#6f7b88;font-size:12px}
.bar{background:#1b222b;border-radius:4px;height:10px;width:180px;overflow:hidden}
.bar i{display:block;height:100%;background:linear-gradient(90deg,#2f6fed,#4aa3ff)}
.tl{font-family:Consolas,monospace;letter-spacing:2px}
.cell{display:inline-block;width:18px;text-align:center}
.cell.on{color:#4aa3ff}.cell.off{color:#3a434e}
.good{color:#3fb950}.bad{color:#f85149}
</style></head><body>
<h1>发图积极性 + QQ 节奏 · 演示</h1>
<p class="note">数据由 <code>tools/demo-recent-features.mjs</code> 跑真实实现生成（checkSticker / noteSend / readyToFlush），不是手写示例。</p>

<h2>① 发图积极性：连续 ${d.turns} 轮闲聊，每轮都想配一张图</h2>
<table><tr><th>档位</th><th>能发</th><th>比例</th><th></th><th>每轮结果</th><th>被拦原因</th></tr>${ladderRows}</table>
<p class="note">■=配了图，·=这轮只发文字。四档只改「轮到没有」，硬闸一律不放。</p>

<h2>② 硬闸：任何档位都不许发</h2>
<table><tr><th>情况</th><th>结果</th><th>判据</th></tr>${gateRows}</table>

<h2>③ 一直有人说话、始终不安静（每 3 秒一条）</h2>
<table><tr><th>策略</th><th>收到条数</th><th>第几秒回</th></tr>${rowsOf(d.batching.busy)}
<tr><td>${esc(d.batching.perMessageReply.label)}</td><td class="num">${d.batching.perMessageReply.replies}</td><td class="num">一句一回</td></tr></table>
<p class="note">关掉插话 = 只能干等「安静」或最长 20s；插话窗口在 10s（≥3 条）先投一次。</p>

<h2>④ 说完就停（3 句后不再发）</h2>
<table><tr><th>策略</th><th>收到条数</th><th>第几秒回</th></tr>${rowsOf(d.batching.stop)}</table>
<p class="note">这种情况下两种策略一样：等到安静 6s（第 10s）再回——插话不会让它变慢。</p>
</body></html>`
}
