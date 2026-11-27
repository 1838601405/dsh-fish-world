// 把候选梗写进现有 知识库.json：去重、只追加 alias、或新建 pending 条目。
import { existsSync, copyFileSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { findDuplicate, buildPendingItem } from './meme-capture.mjs'

/**
 * ★ 第 7 段 #22（2026-11-27）：知识库的 schema 版本。
 *
 * 知识库 `<根>/鱼的记忆/知识库.json` 是鱼世界的真源（knowledge.mjs 注释），
 * 所以版本标记归这里管。原来没有任何版本号 —— 加 v1，并为以后留出判断位。
 *
 * 读规则：更高版本 → 拒绝写（**不覆盖**，那是别的版本写的）；更低/无版本 → 照读并升级。
 */
export const KNOWLEDGE_SCHEMA = 1

/** 读知识库；返回 { raw, rejected }。rejected 非空表示版本更新、不许写。 */
function readKnowledge(file) {
  const raw = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { raw: { items: [] }, rejected: '' }
  }
  const v = Number.isFinite(Number(raw.schema)) ? Math.round(Number(raw.schema)) : 1
  if (v > KNOWLEDGE_SCHEMA) {
    return { raw, rejected: `知识库 schema=${v} 比当前 ${KNOWLEDGE_SCHEMA} 新，拒绝写入（不覆盖）` }
  }
  return { raw, rejected: '' }
}

export function addCandidate({ file, candidate, source, now = Date.now() }) {
  if (!file || !existsSync(file)) return { ok: false, error: '知识库文件不在了' }
  if (!candidate || !candidate.name) return { ok: false, error: '候选没有名字' }
  let raw, rejected
  try {
    ({ raw, rejected } = readKnowledge(file))
  } catch (error) {
    return { ok: false, error: '知识库读不动：' + String(error?.message || error) }
  }
  // ★ #22：更高版本不许写（照旧结构写回去会丢掉新版本才有的字段）
  if (rejected) return { ok: false, error: rejected }
  const items = Array.isArray(raw.items) ? raw.items : []
  const hit = findDuplicate(items, candidate.name)
  if (hit) {
    // 命中已有：只追加一条 alias，不新建（同一条目也补一次 source 里的原句线索）。
    const aliases = Array.isArray(hit.aliases) ? hit.aliases : []
    if (!aliases.includes(candidate.name) && hit.name !== candidate.name) aliases.push(candidate.name)
    hit.aliases = aliases
    raw.exportedAt = new Date(now).toISOString()
    writeAtomic(file, raw)
    return { ok: true, effect: 'alias', id: hit.id, name: hit.name }
  }
  const item = buildPendingItem({
    name: candidate.name,
    kind: candidate.kind,
    why: candidate.why,
    sentence: candidate.sentence,
    meaning: candidate.meaning,
    source,
    now,
  })
  items.push(item)
  raw.items = items
  raw.exportedAt = new Date(now).toISOString()
  writeAtomic(file, raw)
  return { ok: true, effect: 'new', id: item.id, name: item.name }
}

function writeAtomic(file, raw) {
  copyFileSync(file, file + '.bak-meme')
  // ★ #22：落盘时带 schema（raw 里其它字段一律保留）
  const payload = raw && typeof raw === 'object' && !Array.isArray(raw)
    ? { ...raw, schema: KNOWLEDGE_SCHEMA }
    : { schema: KNOWLEDGE_SCHEMA, items: [] }
  const tmp = file + '.tmp-' + process.pid
  writeFileSync(tmp, JSON.stringify(payload, null, 2), 'utf8')
  renameSync(tmp, file)
}

// 主人确认 / 拒绝：pending → confirmed / rejected。
export function setStatus({ file, id, status }) {
  if (!file || !existsSync(file)) return { ok: false, error: '知识库文件不在了' }
  if (!['confirmed', 'rejected', 'pending'].includes(status)) return { ok: false, error: '状态不对' }
  let raw, rejected
  try {
    ({ raw, rejected } = readKnowledge(file))
  } catch (error) {
    return { ok: false, error: '知识库读不动：' + String(error?.message || error) }
  }
  // ★ #22：更高版本不许写
  if (rejected) return { ok: false, error: rejected }
  const items = Array.isArray(raw.items) ? raw.items : []
  const item = items.find((it) => String(it.id || '') === String(id))
  if (!item) return { ok: false, error: '知识库里没有这一条' }
  item.status = status
  item.checkedAt = Date.now()
  raw.exportedAt = new Date().toISOString()
  writeAtomic(file, raw)
  return { ok: true, id, status }
}

// 面板列表：按 status 筛。
export function listByStatus(file, status) {
  if (!file || !existsSync(file)) return []
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
    const items = Array.isArray(raw.items) ? raw.items : []
    if (!status) return items
    return items.filter((it) => String(it.status || 'confirmed') === status)
  } catch {
    return []
  }
}
