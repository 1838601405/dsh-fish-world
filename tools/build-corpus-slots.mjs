#!/usr/bin/env node
// tools/build-corpus-slots.mjs —— 语料槽定义 → 待审队列（P1，工单「语料与自我改进闭环」）
//
// 跑：
//   node tools/build-corpus-slots.mjs --dry-run   # 只打印，不写盘
//   node tools/build-corpus-slots.mjs             # 编码（真 bge 512 维）→ 写待审队列
//   node tools/build-corpus-slots.mjs --world D:/大肥鱼/鱼的世界
//
// 为什么要有它（不是写死在代码里）：见 lib/corpus-slots.mjs 头注释。
// ★ 进**待审队列**，不进 K 表：主人逐条确认后走 slot-propose.promotePending 才入库（拆错比不拆更糟）。
// ★ encoder 拿不到就报错退出（不许静默退回 fallback-hash-512，主人 2026-11-18 P0-1 第 2 条）。
import { resolveSlotEncoder } from '../lib/slot-encoder.mjs'
import { createSlotStore, makeSlotAsync } from '../lib/slots.mjs'
import { SLOT_DEFS, validateSlotDefs, toPendingCandidate } from '../lib/corpus-slots.mjs'

const argv = process.argv.slice(2)
const DRY = argv.includes('--dry-run')
const wi = argv.indexOf('--world')
const WORLD = wi >= 0 ? String(argv[wi + 1] || '') : (process.env.FISH_WORLD_ROOT || 'D:/大肥鱼/鱼的世界')
const HOME = process.env.DSH_HOME || 'D:/DSH-home'

async function main() {
  const v = validateSlotDefs(SLOT_DEFS)
  if (!v.ok) {
    console.error('[corpus-slots] 定义不合法，拒绝入库：')
    for (const p of v.problems) console.error('  - ' + p)
    process.exit(2)
  }
  if (!WORLD) { console.error('[corpus-slots] 没给世界根（--world 或 FISH_WORLD_ROOT）'); process.exit(2) }

  let encoder
  try {
    const got = await resolveSlotEncoder({ home: HOME })
    encoder = got.encoder
    console.log(`[corpus-slots] encoder via=${got.via} model=${got.model} dim=${encoder.dim}`)
  } catch (error) {
    console.error('[corpus-slots] 没有可用的 embedding 模型：' + String(error?.message || error))
    console.error('  （不许静默退回 fallback-hash-512 —— 那样算出来的余弦和别的槽不是一个空间）')
    process.exit(3)
  }

  const store = createSlotStore({ rootDir: WORLD })
  const before = store.pending().length
  const at = new Date().toISOString()
  const candidates = []
  for (const def of SLOT_DEFS) {
    const slot = await makeSlotAsync({
      kind: '事实',
      semantic: def.semantic,
      trigger: def.trigger,
      response: def.response,
      tags: { 场景: def.tag },
      source: '语料-二创台词',
      person: '',
      at,
      publicTopic: true,
      encoder,
      vId: 'corpus-' + String(def.scene).slice(0, 12).replace(/[^\u4e00-\u9fa5a-zA-Z0-9]/g, ''),
    })
    const c = toPendingCandidate(def, { at, encoderName: encoder.id, vecLen: slot.vec?.q?.length || 0 })
    // 把编码好的向量一起带上（待审队列保留向量，promotePending 会按 encoder 重建；这里存一份便于核对）
    candidates.push({ ...c, vec: slot.vec, encoderId: encoder.id })
  }

  console.log(`[corpus-slots] 准备入待审 ${candidates.length} 条；当前待审 ${before} 条`)
  if (DRY) {
    for (const c of candidates.slice(0, 3)) {
      console.log('  样例: ' + JSON.stringify({ scene: c.scene, tags: c.tags, response: c.response, vecLen: c.vecLen }))
    }
    console.log('[corpus-slots] --dry-run：不写盘')
    process.exit(0)
  }

  for (const c of candidates) store.addPending(c)
  const after = store.pending().length
  console.log(`[corpus-slots] 待审队列 ${before} → ${after}（+${after - before}）`)
  console.log(`[corpus-slots] 落点 ${store.pendingFile}`)
  console.log('[corpus-slots] 下一步：主人在面板审这批槽 → 确认后 promotePending 入 K 表')
}

main().catch((e) => { console.error('[corpus-slots] 失败：' + String(e?.stack || e)); process.exit(1) })
