/**
 * lib/ui-state.mjs —— 引导状态（应用版/插件版共用一份）的世界根真源
 *
 * 落点：`<世界根>/ui_state.json`（默认 D:\大肥鱼\鱼的世界），与桌面应用版写的是**同一个文件**。
 * 契约（与 E:\WhaleGirl\tools\ui-state.mjs、flutter/lib/data/ui_state_bridge_io.dart 同形）：
 *   · schema 守卫：读到更高版本 ⇒ 只读、拒绝写；
 *   · 键白名单：只有 fw.setup.hidden / fw.setup.collapsed；
 *   · 原子写：临时文件 + rename；写完回读校验，验不过 ok:false；
 *   · 坏结构不覆盖：先留 .bak-corrupt-*，再重建。
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

export const UI_STATE_SCHEMA = 1
export const UI_STATE_KEYS = Object.freeze(['fw.setup.hidden', 'fw.setup.collapsed'])
export const WORLD_ROOT_DEFAULT = 'D:\\大肥鱼\\鱼的世界'

const VALUE_MAX = 200

export function uiStatePath(worldRoot) {
  return join(worldRoot || WORLD_ROOT_DEFAULT, 'ui_state.json')
}

function clean(v) {
  return String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, '').slice(0, VALUE_MAX)
}

export function readUiState(file) {
  const out = { schema: UI_STATE_SCHEMA, at: '', items: {} }
  let raw
  try { raw = readFileSync(file, 'utf8') } catch { out.missing = true; return out }
  let obj
  try { obj = JSON.parse(raw) } catch { out.corrupt = true; return out }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) { out.corrupt = true; return out }
  const schema = Number(obj.schema)
  if (Number.isFinite(schema) && schema > UI_STATE_SCHEMA) { out.newer = schema; return out }
  out.schema = Number.isFinite(schema) ? schema : 0
  out.at = typeof obj.at === 'string' ? obj.at : ''
  const src = obj.items && typeof obj.items === 'object' ? obj.items : {}
  for (const k of UI_STATE_KEYS) if (typeof src[k] === 'string') out.items[k] = clean(src[k])
  return out
}

export function writeUiStateKey(file, key, value) {
  if (!UI_STATE_KEYS.includes(key)) return { ok: false, verified: false, key: String(key || ''), value: '', error: '键不在白名单' }
  const val = clean(value)
  const prev = readUiState(file)
  if (prev.newer) return { ok: false, verified: false, key, value: val, error: '文件 schema 更高（' + prev.newer + '），本程序拒绝写' }
  if (prev.corrupt) { try { copyFileSync(file, file + '.bak-corrupt-' + Date.now()) } catch {} }
  const payload = { schema: UI_STATE_SCHEMA, at: new Date().toISOString(), items: Object.assign({}, prev.items, { [key]: val }) }
  const tmp = file + '.tmp-' + process.pid + '-' + Date.now()
  try {
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(tmp, JSON.stringify(payload, null, 2) + '\n', 'utf8')
    renameSync(tmp, file)
  } catch (e) {
    try { if (existsSync(tmp)) unlinkSync(tmp) } catch {}
    return { ok: false, verified: false, key, value: val, error: String(e?.message || e) }
  }
  const back = readUiState(file)
  const verified = !back.corrupt && !back.newer && back.items[key] === val
  return { ok: verified, verified, key, value: val, schema: UI_STATE_SCHEMA, error: verified ? '' : '回读不一致' }
}
