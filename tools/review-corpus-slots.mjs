#!/usr/bin/env node
// tools/review-corpus-slots.mjs —— 语料槽待审：列表 / 确认入库 / 拒绝（P1）
//
// ★ 2026-12-04 起，审批逻辑抽到 lib/slot-review.mjs —— 与面板 /world/slots/review 同一实现，
//   这里只负责命令行读写盘与打印。别再在这里写第二套。
//
// 跑：
//   node tools/review-corpus-slots.mjs                  # 列出待审
//   node tools/review-corpus-slots.mjs --show 3         # 看第 3 条详情
//   node tools/review-corpus-slots.mjs --approve 1,3,5  # 确认入 K 表
//   node tools/review-corpus-slots.mjs --reject 2,4     # 拒绝（移出待审，不入 K）
//   node tools/review-corpus-slots.mjs --world D:/...   # 指定世界根
import { resolveSlotEncoder } from '../lib/slot-encoder.mjs'
import { readPending, reviewPending, shapePending } from '../lib/slot-review.mjs'

const argv = process.argv.slice(2)
const wi = argv.indexOf('--world')
const WORLD = wi >= 0 ? String(argv[wi + 1] || '') : (process.env.FISH_WORLD_ROOT || 'D:/大肥鱼/鱼的世界')
const HOME = process.env.DSH_HOME || 'D:/DSH-home'
const nums = (flag) => {
  const i = argv.indexOf(flag)
  if (i < 0) return null
  return String(argv[i + 1] || '').split(',').map((s) => Number(s.trim())).filter((n) => Number.isInteger(n) && n > 0)
}
const fail = (msg, code = 1) => { console.error('[review-slots] ' + msg); process.exit(code) }

if (!WORLD) fail('没给世界根（--world 或 FISH_WORLD_ROOT）', 2)
const { pending, pendingFile } = readPending({ rootDir: WORLD })
const rows = shapePending(pending)

const showN = nums('--show')
if (showN) {
  const row = rows[showN[0] - 1]
  if (!row) fail(`没有第 ${showN[0]} 条`, 2)
  console.log(JSON.stringify(pending[showN[0] - 1], null, 2))
  process.exit(0)
}

const approveN = nums('--approve')
const rejectN = nums('--reject')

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
  if (rejectN) {
    const r = await reviewPending({ rootDir: WORLD, action: 'reject', indexes: rejectN })
    if (!r.ok) fail(r.error || '拒绝失败', 4)
    console.log(`[review-slots] 拒绝 ${r.rejected.length} 条（不入 K 表），待审剩 ${r.remaining}`)
  }
  if (approveN) {
    const r = await reviewPending({ rootDir: WORLD, action: 'approve', indexes: approveN, encoder })
    if (!r.ok) fail(r.error || '确认失败', 4)
    console.log(`[review-slots] 确认 ${r.promoted.length} 条入 K 表，待审剩 ${r.remaining}`)
    for (const s of r.skipped || []) console.log('  ! ' + s)
  }
  console.log('[review-slots] K 表：' + pendingFile.replace('待审队列.json', '槽表.json'))
  process.exit(0)
}

if (!rows.length) {
  console.log('待审队列是空的。')
  console.log('（重建：node tools/build-corpus-slots.mjs）')
  process.exit(0)
}
console.log(`待审 ${rows.length} 条（${pendingFile}）\n`)
for (const r of rows) {
  console.log(`${String(r.index).padStart(2, ' ')}. [${r.scene || '?'}] → ${r.response || '?'}`)
  if (r.trigger.length) console.log(`     触发词：${r.trigger.join(' / ')}`)
}
console.log('\n确认：--approve 1,3,5    拒绝：--reject 2,4    详情：--show 3')
process.exit(0)
