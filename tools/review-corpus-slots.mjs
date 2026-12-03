#!/usr/bin/env node
// tools/review-corpus-slots.mjs —— 语料槽待审：列表 / 确认入库 / 拒绝（P1）
//
// 为什么要它：`待审队列.json` 里的 28 条语料槽目前**没有任何面板或 API 入口**
// （槽系统只有存储层与检索层，`/world/*` 路由里没有槽）。没有入口 = 主人审不了 =
// 「确认后入 K 表」这一步永远走不到。这个命令行工具就是那个入口，直到面板补上。
//
// 跑：
//   node tools/review-corpus-slots.mjs                  # 列出待审（编号 + 场景 + 说法）
//   node tools/review-corpus-slots.mjs --show 3         # 看第 3 条详情
//   node tools/review-corpus-slots.mjs --approve 1,3,5  # 确认这几条 → 入 K 表（参与检索）
//   node tools/review-corpus-slots.mjs --reject 2,4     # 拒绝（从待审移除，不入 K）
//   node tools/review-corpus-slots.mjs --world D:/...   # 指定世界根
//
// ★ 边界：只动 `鱼的记忆/槽/` 下的待审队列与 K 表；不碰知识库.json（主人 2026-11-18 定的边界）。
// ★ encoder 拿不到就报错退出（不许静默退回 fallback-hash-512 —— 那和已有槽不是一个向量空间）。
import { resolveSlotEncoder } from '../lib/slot-encoder.mjs'
import { createSlotStore } from '../lib/slots.mjs'
import { promotePending } from '../lib/slot-propose.mjs'

const argv = process.argv.slice(2)
const wi = argv.indexOf('--world')
const WORLD = wi >= 0 ? String(argv[wi + 1] || '') : (process.env.FISH_WORLD_ROOT || 'D:/大肥鱼/鱼的世界')
const HOME = process.env.DSH_HOME || 'D:/DSH-home'
const num = (flag) => {
  const i = argv.indexOf(flag)
  if (i < 0) return null
  return String(argv[i + 1] || '').split(',').map((s) => Number(s.trim())).filter((n) => Number.isInteger(n) && n > 0)
}
const has = (flag) => argv.includes(flag)

function fail(msg, code = 1) {
  console.error('[review-slots] ' + msg)
  process.exit(code)
}

if (!WORLD) fail('没给世界根（--world 或 FISH_WORLD_ROOT）', 2)
const store = createSlotStore({ rootDir: WORLD })
const pending = store.pending()

function showList() {
  if (!pending.length) {
    console.log('待审队列是空的。')
    console.log('（重建：node tools/build-corpus-slots.mjs）')
    return
  }
  console.log(`待审 ${pending.length} 条（${store.pendingFile}）\n`)
  pending.forEach((p, i) => {
    const n = String(i + 1).padStart(2, ' ')
    console.log(`${n}. [${p.scene || '?'}] → ${p.response || '?'}`)
    if (Array.isArray(p.trigger) && p.trigger.length) console.log(`     触发词：${p.trigger.join(' / ')}`)
  })
  console.log('\n确认：--approve 1,3,5    拒绝：--reject 2,4    详情：--show 3')
}

const showN = num('--show')
if (showN) {
  const i = showN[0] - 1
  if (!pending[i]) fail(`没有第 ${showN[0]} 条`, 2)
  console.log(JSON.stringify(pending[i], null, 2))
  process.exit(0)
}

const approveN = num('--approve')
const rejectN = num('--reject')

if (approveN || rejectN) {
  let encoder
  try {
    const got = await resolveSlotEncoder({ home: HOME })
    encoder = got.encoder
    console.log(`[review-slots] encoder via=${got.via} model=${got.model} dim=${encoder.dim}`)
  } catch (error) {
    fail('没有可用的 embedding 模型：' + String(error?.message || error) +
      '\n  （不许静默退回 fallback-hash-512 —— 那样算出的余弦和已有槽不是一个空间）', 3)
  }

  let changed = false
  if (rejectN) {
    const keep = []
    const dropped = []
    pending.forEach((p, i) => {
      if (rejectN.includes(i + 1)) dropped.push(p)
      else keep.push(p)
    })
    if (dropped.length) {
      store.saveK(store.loadK()) // 确保 K 文件存在（不改内容）
      // 待审队列整份重写（没有 removePending 方法，直接原子写）
      const { writeFileSync, renameSync } = await import('node:fs')
      const tmp = store.pendingFile + '.tmp-' + process.pid
      writeFileSync(tmp, JSON.stringify(keep, null, 2), 'utf8')
      renameSync(tmp, store.pendingFile)
      console.log(`[review-slots] 拒绝 ${dropped.length} 条（不入 K 表）：`)
      for (const d of dropped) console.log('  × [' + d.scene + '] ' + d.response)
      changed = true
    } else {
      console.log('[review-slots] 没有命中要拒绝的编号')
    }
  }

  if (approveN) {
    const targets = approveN.map((n) => pending[n - 1]).filter(Boolean)
    if (!targets.length) {
      console.log('[review-slots] 没有命中要确认的编号')
    } else {
      const before = store.loadK().length
      const vIds = [...new Set(targets.map((t) => t.vId))]
      const got = await promotePending({ store, vIds, encoder })
      const after = store.loadK().length
      console.log(`[review-slots] 确认 ${got.promoted.length} 条入 K 表（K 表 ${before} → ${after}）`)
      for (const s of got.skipped) console.log('  ! ' + s)
      // 入 K 后从待审移除（同一条不重复审）
      const promotedVids = new Set(vIds)
      const rest = store.pending().filter((p) => !promotedVids.has(p.vId))
      const { writeFileSync, renameSync } = await import('node:fs')
      const tmp = store.pendingFile + '.tmp-' + process.pid
      writeFileSync(tmp, JSON.stringify(rest, null, 2), 'utf8')
      renameSync(tmp, store.pendingFile)
      console.log(`[review-slots] 待审剩余 ${rest.length} 条`)
      changed = true
    }
  }

  if (changed) console.log('[review-slots] K 表：' + store.kFile)
  process.exit(0)
}

showList()
process.exit(0)
