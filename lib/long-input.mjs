// long-input.mjs —— 单次大量信息「落盘 + 按需读回 + 分块重叠入库」（2026-12-02 工单）
//
// 长消息不靠 400 字截断硬扛：完整读进来 → 落盘世界根 → 上下文只留摘要+路径 → 需要细节按路径读回。
// 分块+重叠是主路径（按《分块与重叠.md》口径：chunk 500~800、overlap 10~20%、中文标点递归切、
// 表格/代码块整块不切）。本模块纯本地、零模型调用。
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'
import { join, dirname, relative } from 'node:path'
import { createHash } from 'node:crypto'

export const LONG_INPUT_DIR = '鱼的笔记/长文'
export const DEFAULT_THRESHOLD = 1500

/** 是否该进「大信息」流程（看截断前原文长度 / 转发特征）。 */
export function shouldArchive(text, cfg = {}) {
  if (cfg.enabled === false) return false
  const s = String(text == null ? '' : text)
  const th = clampThreshold(cfg.threshold)
  if (s.length >= th) return true
  if (cfg.forwarded === true && s.length >= 200) return true
  return false
}

export function clampThreshold(v) {
  const n = Number(v)
  if (!Number.isFinite(n)) return DEFAULT_THRESHOLD
  return Math.min(20000, Math.max(500, Math.round(n)))
}

export function sha256(text) {
  return createHash('sha256').update(String(text || ''), 'utf8').digest('hex')
}

function slug(s, n = 24) {
  return String(s || '').replace(/[\\/:*?"<>|\s]+/g, '-').replace(/^-+|-+$/g, '').slice(0, n) || 'long'
}

function dayKey(d = new Date()) {
  return new Date(d.getTime() + 8 * 3600 * 1000).toISOString().slice(0, 10)
}

/**
 * 完整正文落盘。返回 {ok, path, absPath, sha256, chars, file}。
 * 同 messageId 已在 index 里 → 不重复落盘，返回 {ok:true, duplicate:true, ...}。
 */
export function archiveLongText({ root, text, meta = {}, nowMs = Date.now() } = {}) {
  try {
    if (!root) return { ok: false, reason: '缺世界根' }
    const body = String(text == null ? '' : text).replace(/\r\n/g, '\n')
    if (!body) return { ok: false, reason: '空正文' }
    const hash = sha256(body)
    const idx = readIndex(root)
    const mid = String(meta.messageId || '').trim()
    if (mid && idx.byMessageId[mid]) {
      return { ok: true, duplicate: true, path: idx.byMessageId[mid], sha256: hash, chars: body.length }
    }
    const dir = join(root, ...LONG_INPUT_DIR.split('/'))
    mkdirSync(dir, { recursive: true })
    const stamp = dayKey(new Date(nowMs))
    const file = `${stamp}-${slug(mid || meta.title || body.slice(0, 20), 8)}.md`
    const absPath = join(dir, file)
    const rel = LONG_INPUT_DIR + '/' + file
    const fm = [
      '---',
      `source_chatKey: ${JSON.stringify(String(meta.chatKey || ''))}`,
      `source_sender: ${JSON.stringify(String(meta.sender || ''))}`,
      `source_messageId: ${JSON.stringify(mid)}`,
      `source_at: ${JSON.stringify(String(meta.at || new Date(nowMs).toISOString()))}`,
      `chars: ${body.length}`,
      `sha256: ${hash}`,
      `forwarded: ${meta.forwarded === true}`,
      '---',
    ].join('\n')
    writeFileSync(absPath, fm + '\n\n' + body + '\n', 'utf8')
    if (mid) { idx.byMessageId[mid] = rel; writeIndex(root, idx) }
    return { ok: true, path: rel, absPath, sha256: hash, chars: body.length, file }
  } catch (e) {
    return { ok: false, reason: String(e?.message || e) }
  }
}

/** 上下文摘要（≤200 字，不调模型：首段 80 字 + 字数 + 路径）。 */
export function buildBrief({ path, chars, text, chatKey = '' } = {}) {
  const first = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 80)
  const src = chatKey ? `（来源 ${chatKey}）` : ''
  const tail = `需要细节读文件。`
  let s = `【收到长文】约 ${Number(chars) || 0} 字，已存 ${path}${src}。摘要：${first}… ${tail}`
  if (s.length > 200) s = s.slice(0, 197) + '…'
  return s
}

// ── 分块 + 重叠 ──────────────────────────────────────────────

const BREAK_CHARS = new Set(['。', '！', '？', '；', '\n', '!', '?', ';'])

/** 标记「保护字符」（代码块 / 表格内，不在此处切）。 */
function protectedMask(src) {
  const mask = new Uint8Array(src.length)
  let pos = 0
  let inCode = false
  let inTable = false
  for (const line of src.split('\n')) {
    const start = pos
    const end = pos + line.length
    const fence = /^```/.test(line.trim())
    if (fence) { inCode = !inCode; for (let i = start; i < end; i++) mask[i] = 1; inTable = false }
    else if (inCode) { for (let i = start; i < end; i++) mask[i] = 1 }
    else if (/^\s*\|/.test(line)) { inTable = true; for (let i = start; i < end; i++) mask[i] = 1 }
    else if (line.trim() === '') { inTable = false }
    pos = end + 1
  }
  return mask
}

/**
 * 分块（递归按中文标点切、带重叠、表格/代码整块不切）。
 * @returns {Array<{i:number, offset:number, text:string}>}
 */
export function chunkText(text, { chunkSize = 600, overlap } = {}) {
  const src = String(text == null ? '' : text)
  const len = src.length
  let cs = Math.min(800, Math.max(300, Math.round(Number(chunkSize) || 600)))
  let ov = overlap == null ? Math.round(cs * 0.15) : Math.round(Number(overlap))
  if (!Number.isFinite(ov) || ov < 0) ov = Math.round(cs * 0.15)
  ov = Math.min(cs - 1, ov) // 坑1：overlap 必须 < chunk_size
  if (len === 0) return []
  const mask = protectedMask(src)
  // 安全切点：p 之前是断句标点、且 p-1/p 都不在保护区内
  const breaks = []
  for (let p = 1; p <= len; p++) {
    if (p < len && (mask[p - 1] || mask[p])) continue
    if (p === len || BREAK_CHARS.has(src[p - 1])) breaks.push(p)
  }
  const nextBreakAfter = (x) => { for (const b of breaks) if (b > x) return b; return len }
  const lastBreakAtOrBefore = (x) => { let r = -1; for (const b of breaks) { if (b <= x) r = b; else break } return r }

  const out = []
  let start = 0
  let i = 0
  while (start < len) {
    let end = Math.min(len, start + cs)
    if (end < len) {
      const bp = lastBreakAtOrBefore(end)
      if (bp > start) end = bp
      else end = nextBreakAfter(end) // 区间内无安全切点（多在保护区）→ 延到下一个切点，保表格/代码整块
    }
    out.push({ i: i++, offset: start, text: src.slice(start, end) })
    if (end >= len) break
    let next = end - ov
    if (next <= start) next = end
    start = next
  }
  return out
}

// ── index（去重 / 幂等）────────────────────────────────────────

function indexPath(root) { return join(root, ...LONG_INPUT_DIR.split('/'), 'index.json') }

export function readIndex(root) {
  try {
    const raw = JSON.parse(readFileSync(indexPath(root), 'utf8'))
    return { version: raw.version || 1, byMessageId: raw.byMessageId || {}, chunks: raw.chunks || {} }
  } catch {
    return { version: 1, byMessageId: {}, chunks: {} }
  }
}

export function writeIndex(root, idx) {
  try {
    mkdirSync(dirname(indexPath(root)), { recursive: true })
    writeFileSync(indexPath(root), JSON.stringify({ version: 1, byMessageId: idx.byMessageId || {}, chunks: idx.chunks || {} }, null, 2), 'utf8')
    return true
  } catch { return false }
}

// ── 分块入库：把长文分块加成知识库 doc_chunk 条目（2026-12-02 工单 §三 主路径）──

export function knowledgeFile(root) {
  return join(String(root || ''), '鱼的记忆', '知识库.json')
}

/**
 * 把某长文分块追加进知识库 items（doc_chunk 条目）。幂等：同一文件先移除旧 doc_chunk 再加。
 * 只增/只删**本文件**的 doc_chunk，保留其它条目不动（判据：新增只增不扰）。
 * @returns {{ok:boolean, added?:number, removed?:number, reason?:string}}
 */
export function ingestChunksToKnowledge(root, relFile, text) {
  try {
    const kfile = knowledgeFile(root)
    let kb = { items: [] }
    try { kb = JSON.parse(readFileSync(kfile, 'utf8').replace(/^\uFEFF/, '')) } catch { kb = { items: [] } }
    if (!kb || typeof kb !== 'object') kb = { items: [] }
    if (!Array.isArray(kb.items)) kb.items = []
    const before = kb.items.length
    kb.items = kb.items.filter((it) => !(it && it.kind === 'doc_chunk' && it.docFile === relFile))
    const removed = before - kb.items.length
    const hash = sha256(text)
    const base = String(relFile).split('/').pop()
    const chunks = chunkText(text)
    for (const c of chunks) {
      kb.items.push({
        id: 'dc-' + hash.slice(0, 10) + '-' + c.i,
        title: base + ' #' + c.i,
        source: relFile + '#' + c.offset,
        text: c.text,
        kind: 'doc_chunk',
        docFile: relFile,
      })
    }
    mkdirSync(dirname(kfile), { recursive: true })
    writeFileSync(kfile, JSON.stringify(kb, null, 2), 'utf8')
    return { ok: true, added: chunks.length, removed }
  } catch (e) {
    return { ok: false, reason: String(e?.message || e) }
  }
}

/** 写 <file>.chunks.json，并记 index（同 sha 复用、不重复入库）。返回 {ok, path, chunks, reused}。 */
export function writeChunks(root, relFile, text) {
  try {
    const chunks = chunkText(text)
    const abs = join(root, ...relFile.split('/'))
    const chunksPath = abs + '.chunks.json'
    const payload = chunks.map((c) => ({ i: c.i, offset: c.offset, text: c.text }))
    writeFileSync(chunksPath, JSON.stringify(payload), 'utf8')
    const idx = readIndex(root)
    idx.chunks[relFile] = { sha256: sha256(text), count: chunks.length }
    writeIndex(root, idx)
    // ★ 分块入库（主路径）：追加成知识库 doc_chunk 条目，让检索能命中中间段。失败不影响落盘。
    let ingested = null
    try { ingested = ingestChunksToKnowledge(root, relFile, text) } catch {}
    return { ok: true, path: relative(root, chunksPath).replace(/\\/g, '/'), chunks: chunks.length, ingested }
  } catch (e) {
    return { ok: false, reason: String(e?.message || e) }
  }
}
