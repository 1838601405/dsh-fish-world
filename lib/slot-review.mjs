// 槽待审的审批逻辑（2026-12-04 · 工单「面板入口补齐」项 1）。
//
// ★ 为什么单独抽出来：工单要求「面板与 CLI 同一实现（别写两套）」。
//   所以 tools/review-corpus-slots.mjs（命令行）和 lib/http.mjs 的 /world/slots/review（面板）
//   都调这里。谁也别再自己重写一遍「approve 就 promotePending / reject 就删」。
//
// 边界：只动 `<根>/鱼的记忆/槽/` 下的待审队列与 K 表；不碰知识库.json（主人 2026-11-18 定的边界）。
import { writeFileSync, renameSync } from 'node:fs'
import { createSlotStore } from './slots.mjs'
import { promotePending } from './slot-propose.mjs'

/** 原子写待审队列（整份重写）。没有 removePending 方法，只能整份写。 */
function writePending(store, list) {
  const tmp = store.pendingFile + '.tmp-' + process.pid
  writeFileSync(tmp, JSON.stringify(list, null, 2), 'utf8')
  renameSync(tmp, store.pendingFile)
}

/** 待审条目整形给面板（只给看得懂的字段）。 */
export function shapePending(pending = []) {
  return (Array.isArray(pending) ? pending : []).map((p, i) => ({
    index: i + 1,
    vId: String(p?.vId || ''),
    scene: String(p?.scene || ''),
    response: String(p?.response || ''),
    semantic: String(p?.semantic || ''),
    trigger: Array.isArray(p?.trigger) ? p.trigger.map(String) : [],
    source: String(p?.source || ''),
    kind: String(p?.kind || ''),
  }))
}

/** 读待审队列（给面板列表）。损坏时如实抛错，由调用方报。 */
export function readPending({ rootDir } = {}) {
  const store = createSlotStore({ rootDir })
  return { pending: store.pending(), pendingFile: store.pendingFile, kFile: store.kFile }
}

/**
 * 批准或拒绝若干条待审槽。
 *
 * @param {object} o
 * @param {string} o.rootDir
 * @param {'approve'|'reject'} o.action
 * @param {number[]} [o.indexes]  1-based 下标（面板/CLI 编号）
 * @param {string[]} [o.vIds]     也可直接给 vId
 * @param {object} [o.encoder]    approve 必需（真 bge；不许静默降级）
 * @returns {Promise<{ok:boolean, error?:string, promoted?:string[], rejected?:string[], skipped?:string[], remaining?:number}>}
 */
export async function reviewPending({ rootDir, action, indexes = [], vIds = [], encoder } = {}) {
  const store = createSlotStore({ rootDir })
  const pending = store.pending()
  const targets = new Set((Array.isArray(vIds) ? vIds : []).map(String))
  for (const i of Array.isArray(indexes) ? indexes : []) {
    const p = pending[Number(i) - 1]
    if (p && p.vId) targets.add(String(p.vId))
  }
  if (!targets.size) return { ok: false, error: '没有选中要处理的槽（编号越界或为空）' }

  if (action === 'reject') {
    const rest = pending.filter((p) => !targets.has(String(p.vId)))
    writePending(store, rest)
    return { ok: true, rejected: [...targets], remaining: rest.length }
  }

  if (action === 'approve') {
    if (!encoder) return { ok: false, error: '没有可用的 embedding 模型（不许静默退回 fallback）' }
    const got = await promotePending({ store, vIds: [...targets], encoder })
    const rest = store.pending().filter((p) => !targets.has(String(p.vId)))
    writePending(store, rest)
    return { ok: true, promoted: got.promoted, skipped: got.skipped, remaining: rest.length }
  }

  return { ok: false, error: 'action 只认 approve / reject' }
}
