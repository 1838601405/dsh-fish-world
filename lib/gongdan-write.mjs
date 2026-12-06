// gongdan-write.mjs —— 工单外部真源的写口（A12 · 2026-12-06）
//
// 只做三件事（照 A12 §三.4）：认领（owner→鱼）、改状态（走 STATUS_FLOW）、追加进度。
// ✗ 不提供删除、✗ 不改正文/判据。
//
// ★ 写纪律（A12 §三.5 / §四）：
//   · 改前备份 `.bak-YYYYMMDD-HHMMSS`；tmp + rename 原子写（防写坏成 0 字节）；
//   · 只改 front-matter 的 owner/status/updated，或在**正文末尾追加**一行；
//     **正文其它字节一个不动**（判据7：按行替换，不整文件重排）；
//   · 写失败如实报错、不假成功；成功必须回读确认（判据5）。
import { readFileSync, writeFileSync, copyFileSync, renameSync } from 'node:fs'

import { findSourceTicket, parseFrontMatter } from './gongdan-source.mjs'
import { STATUSES, STATUS_FLOW } from './gongdan.mjs'

const pad = (n) => String(n).padStart(2, '0')

function stamp(ms) {
  const d = new Date(ms)
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
}
function ymd(ms) {
  const d = new Date(ms)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}
function ymdhm(ms) {
  const d = new Date(ms)
  return `${ymd(ms)} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/**
 * 只改 front-matter 里的一个字段；正文一个字节不动。
 * 没有 front-matter 时在最前面补一个最小块（正文原样接在后面）。
 * @returns {string}
 */
export function setFrontMatterField(text, key, value) {
  const src = String(text == null ? '' : text)
  const k = String(key == null ? '' : key).trim()
  const v = String(value == null ? '' : value).trim()
  if (!k) return src
  const m = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*\r?\n?/.exec(src)
  if (!m) return `---\n${k}: ${v}\n---\n\n` + src
  const lines = m[1].split(/\r?\n/)
  let done = false
  for (let i = 0; i < lines.length; i += 1) {
    if (new RegExp('^\\s*' + k + '\\s*:').test(lines[i])) {
      lines[i] = `${k}: ${v}`
      done = true
      break
    }
  }
  if (!done) lines.push(`${k}: ${v}`)
  const tail = src.slice(m.index + m[0].length)
  return `---\n${lines.join('\n')}\n---\n${tail}`
}

/** 备份 + tmp/rename 原子写。 */
function writeAtomic(file, text, nowMs) {
  try { copyFileSync(file, file + '.bak-' + stamp(nowMs)) } catch {}
  const tmp = file + '.tmp-' + process.pid + '-' + Date.now()
  writeFileSync(tmp, text, 'utf8')
  renameSync(tmp, file)
}

/** 认领：owner → 鱼（+ updated）。 */
export function claimTicket(sourceDir, id, { owner = '鱼', nowMs = Date.now() } = {}) {
  const f = findSourceTicket(sourceDir, id)
  if (!f.ok) return f
  try {
    const text = readFileSync(f.path, 'utf8')
    let out = setFrontMatterField(text, 'owner', owner)
    out = setFrontMatterField(out, 'updated', ymd(nowMs))
    writeAtomic(f.path, out, nowMs)
    const meta = parseFrontMatter(readFileSync(f.path, 'utf8')).meta
    if (meta.owner !== owner) return { ok: false, error: '回读校验失败：owner 没写进去' }
    return { ok: true, path: f.path, owner: meta.owner }
  } catch (e) {
    return { ok: false, error: String(e?.message || e) }
  }
}

/** 改状态：必须走 STATUS_FLOW（直跳拒）。 */
export function transitionTicket(sourceDir, id, next, { nowMs = Date.now() } = {}) {
  const to = String(next == null ? '' : next).trim()
  if (!STATUSES.includes(to)) return { ok: false, error: `状态非法：${to}` }
  const f = findSourceTicket(sourceDir, id)
  if (!f.ok) return f
  try {
    const text = readFileSync(f.path, 'utf8')
    const from = String(parseFrontMatter(text).meta.status || '未开工')
    const allow = STATUS_FLOW[from] || []
    if (!allow.includes(to)) return { ok: false, error: `不能从「${from}」直接到「${to}」` }
    let out = setFrontMatterField(text, 'status', to)
    out = setFrontMatterField(out, 'updated', ymd(nowMs))
    writeAtomic(f.path, out, nowMs)
    const meta = parseFrontMatter(readFileSync(f.path, 'utf8')).meta
    if (meta.status !== to) return { ok: false, error: '回读校验失败：status 没写进去' }
    return { ok: true, path: f.path, from, to }
  } catch (e) {
    return { ok: false, error: String(e?.message || e) }
  }
}

/** 追加进度：正文末尾加一行 `- YYYY-MM-DD HH:mm 鱼：<一句话>`（带时间可回溯）。 */
export function appendProgress(sourceDir, id, note, { nowMs = Date.now(), actor = '鱼' } = {}) {
  const line = String(note == null ? '' : note).replace(/\r?\n/g, ' ').trim().slice(0, 300)
  if (!line) return { ok: false, error: '进度不能为空' }
  const f = findSourceTicket(sourceDir, id)
  if (!f.ok) return f
  try {
    const text = readFileSync(f.path, 'utf8')
    const entry = `- ${ymdhm(nowMs)} ${actor}：${line}`
    const out = text.endsWith('\n') ? text + entry + '\n' : text + '\n' + entry + '\n'
    writeAtomic(f.path, out, nowMs)
    if (!readFileSync(f.path, 'utf8').includes(entry)) {
      return { ok: false, error: '回读校验失败：进度没写进去' }
    }
    return { ok: true, path: f.path, line: entry }
  } catch (e) {
    return { ok: false, error: String(e?.message || e) }
  }
}
