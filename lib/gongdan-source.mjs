// gongdan-source.mjs —— 工单「外部真源」只读适配（A12 · 2026-12-06）
//
// 目的：她的工单页能读 DSH 开发工单目录（唯一真源 E:\AI agent\docs\工单），
//   不用再跟世界根 `鱼的工单` 那套两套互不相通。
//
// ★ 边界（照 A12 工单）：
//   · 只读；写口在别处（claim/status/progress）。
//   · 默认关：只有 config.gongdan.sourceDir 非空才用这里；空着走老 gongdan.mjs（逐字不变，判据8）。
//   · 列表口径 = `_在飞/*.md`（判据1：数量要等于目录里 md 数）；详情允许 `_在飞` + `_归档`。
//   · front-matter 手写解析（项目只依赖 sharp，不引 yaml）；没有 front-matter 也不崩，按文件名兜底（判据3）。
//   · 路径白名单：只认 sourceDir 下的 `_在飞` / `_归档`，`..`/绝对路径/越界一律拒（判据6）。
import { readdirSync, readFileSync, existsSync, statSync } from 'node:fs'
import { join, resolve, relative, isAbsolute, basename } from 'node:path'

export const LIST_SUBDIR = '_在飞'
export const READ_SUBDIRS = Object.freeze(['_在飞', '_归档'])
export const DEFAULT_STATUS = '未开工'

const FIELD_RE = /^([A-Za-z_][A-Za-z0-9_]*)\s*:\s*(.*)$/

/**
 * 手写 front-matter 解析：只认 `---` 包起来的 `key: value` 行。
 * 没有 front-matter 时 hasFrontMatter=false，body 是原文（调用方走兜底）。
 * @returns {{ meta: Record<string,string>, body: string, hasFrontMatter: boolean }}
 */
export function parseFrontMatter(text) {
  const src = String(text == null ? '' : text).replace(/^\uFEFF/, '')
  const m = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*\r?\n?/.exec(src)
  if (!m) return { meta: {}, body: src, hasFrontMatter: false }
  const meta = {}
  for (const raw of m[1].split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const mm = FIELD_RE.exec(line)
    if (!mm) continue
    let v = mm[2].trim()
    v = v.replace(/^(["'])(.*)\1$/, '$2')
    const hash = v.indexOf(' #')
    if (hash >= 0) v = v.slice(0, hash).trim()
    meta[mm[1]] = v
  }
  return { meta, body: src.slice(m[0].length), hasFrontMatter: true }
}

/** 标题兜底：正文第一行 `# 工单：xxx`（或任意 `# xxx`），再不行用文件名。 */
export function titleFallback(body, fileName) {
  for (const raw of String(body == null ? '' : body).split(/\r?\n/)) {
    // ★ 行首可能有 BOM（\uFEFF，看不见）—— 不剥掉的话 `# 工单：` 匹配不上，标题会把整行原样带出来。
    const t = raw.replace(/^\uFEFF/, '').trim()
    if (!t) continue
    const m = /^#\s*工单[:：]\s*(.+)$/.exec(t) || /^#\s*(.+)$/.exec(t)
    if (m) return m[1].trim()
    break
  }
  return String(fileName || '').replace(/\.md$/i, '')
}

/** 工单 id 的白名单：不许路径分隔符 / `..` / 绝对路径（防越权）。 */
export function safeTicketId(id) {
  const s = String(id == null ? '' : id).trim()
  if (!s || s.length > 200) return ''
  if (s.includes('..') || s.includes('/') || s.includes('\\') || s.includes('\0')) return ''
  if (isAbsolute(s)) return ''
  return s
}

function dirOfSource(sourceDir) {
  const base = String(sourceDir == null ? '' : sourceDir).trim()
  return base ? resolve(base) : ''
}

/** 扫一个子目录，返回工单条目（不抛）。 */
function scanSub(base, sub) {
  const out = []
  const dir = join(base, sub)
  if (!existsSync(dir)) return out
  let names = []
  try { names = readdirSync(dir) } catch { return out }
  for (const name of names) {
    if (!name.toLowerCase().endsWith('.md')) continue
    const file = join(dir, name)
    let st
    try { st = statSync(file) } catch { continue }
    if (!st.isFile()) continue
    let text = ''
    try { text = readFileSync(file, 'utf8') } catch { continue }
    const { meta, body } = parseFrontMatter(text)
    const stem = basename(name).replace(/\.md$/i, '')
    out.push({
      id: String(meta.id || stem),
      title: String(meta.title || titleFallback(body, stem)),
      status: String(meta.status || DEFAULT_STATUS),
      owner: String(meta.owner || ''),
      priority: String(meta.priority || ''),
      judge: String(meta.judge || ''),
      updatedAt: new Date(st.mtimeMs).toISOString(),
      dir: sub,
      path: file,
    })
  }
  return out
}

/**
 * 列出 sourceDir 下 `_在飞` 的全部 .md（解析 front-matter，缺字段走兜底）。
 * @returns {{ ok: true, items: object[] } | { ok: false, error: string }}
 */
export function listSourceTickets(sourceDir) {
  const base = dirOfSource(sourceDir)
  if (!base) return { ok: false, error: 'sourceDir 为空' }
  const items = scanSub(base, LIST_SUBDIR)
  items.sort((a, b) => a.id.localeCompare(b.id))
  return { ok: true, items }
}

/**
 * 按 id / 文件名 stem 定位到具体文件（白名单校验过），给写口复用。
 * @returns {{ ok: true, path: string, dir: string } | { ok: false, status: number, error: string }}
 */
export function findSourceTicket(sourceDir, id) {
  const base = dirOfSource(sourceDir)
  if (!base) return { ok: false, status: 400, error: 'sourceDir 为空' }
  const safe = safeTicketId(id)
  if (!safe) return { ok: false, status: 400, error: '工单 id 不合法' }
  const all = []
  for (const sub of READ_SUBDIRS) all.push(...scanSub(base, sub))
  const hit = all.find((it) => it.id === safe || basename(it.path).replace(/\.md$/i, '') === safe)
  if (!hit) return { ok: false, status: 404, error: '没有这张工单' }
  const target = resolve(hit.path)
  const rel = relative(base, target)
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) {
    return { ok: false, status: 400, error: '越权路径' }
  }
  const top = rel.split(/[\\/]/)[0]
  if (!READ_SUBDIRS.includes(top)) return { ok: false, status: 400, error: '越权路径' }
  return { ok: true, path: target, dir: hit.dir }
}

/**
 * 读单张正文（按 id 或文件名 stem 找；允许 `_在飞` + `_归档`，且必须在白名单子目录内）。
 * @returns {{ ok: true, status: 200, id: string, body: string } | { ok: false, status: number, error: string }}
 */
export function readSourceTicket(sourceDir, id) {
  const found = findSourceTicket(sourceDir, id)
  if (!found.ok) return found
  try {
    return { ok: true, status: 200, id: safeTicketId(id), body: readFileSync(found.path, 'utf8') }
  } catch (e) {
    return { ok: false, status: 500, error: String(e?.message || e) }
  }
}
