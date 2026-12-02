import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { redactForCloud } from './privacy-redact.mjs'

const FILE = 'fish-world-model.json'

function pathOf(home) { return join(home || process.env.DSH_HOME || '', FILE) }
function env(name, fallback = '') { try { return String(process.env[name] || fallback).trim() } catch { return fallback } }

function readJson(file) {
  try { return JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, '')) } catch { return {} }
}

export function readModelConfig({ home = process.env.DSH_HOME || '' } = {}) {
  const saved = readJson(pathOf(home))
  return {
    baseUrl: env('DSH_FISH_MODEL_BASE_URL', String(saved.baseUrl || '')).replace(/\/+$/, ''),
    model: env('DSH_FISH_MODEL_MODEL', String(saved.model || '')),
    hasKey: Boolean(env('DSH_FISH_MODEL_API_KEY', String(saved.apiKey || ''))),
    source: env('DSH_FISH_MODEL_API_KEY') ? 'env' : (saved.apiKey ? 'file' : 'none'),
  }
}

export function saveModelConfig({ home = process.env.DSH_HOME || '', baseUrl, model, apiKey } = {}) {
  const file = pathOf(home)
  const old = readJson(file)
  const next = {
    baseUrl: String(baseUrl == null ? old.baseUrl || '' : baseUrl || '').trim().replace(/\/+$/, ''),
    model: String(model == null ? old.model || '' : model || '').trim(),
    apiKey: apiKey == null || String(apiKey) === '' ? String(old.apiKey || '') : String(apiKey),
  }
  const envKey = env('DSH_FISH_MODEL_API_KEY', '')
  if (!next.baseUrl) throw new Error('还没填 API 地址')
  if (!next.model) throw new Error('还没填模型名（常用 deepseek-chat）')
  if (!next.apiKey && !envKey) throw new Error('还没填 API Key')
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, JSON.stringify(next, null, 2), { encoding: 'utf8', mode: 0o600 })
  return readModelConfig({ home })
}

function endpoint(baseUrl) {
  const base = String(baseUrl || '').replace(/\/+$/, '')
  if (!base) throw new Error('还没配置模型 API 地址')
  return /\/chat\/completions$/i.test(base) ? base : base + '/chat/completions'
}

// ★ A1：构造发往云端的 body —— 默认对 system/messages 做隐私脱敏（cfg.redactCloud===false 才关）。
export function buildCloudBody({ model, system, messages, redact = true } = {}) {
  const clean = (t) => (redact ? redactForCloud(t) : String(t == null ? '' : t))
  return {
    model: model || 'deepseek-chat',
    messages: [
      ...(system ? [{ role: 'system', content: clean(system) }] : []),
      ...(Array.isArray(messages) ? messages : [])
        .filter((m) => m && m.role && m.content)
        .map((m) => ({ role: String(m.role), content: clean(m.content) })),
    ],
    stream: false,
  }
}

export async function chatWithModel({ home = process.env.DSH_HOME || '', messages, system } = {}) {
  const cfg = readModelConfig({ home })
  if (!cfg.baseUrl) throw new Error('还没填 API 地址')
  if (!cfg.model) throw new Error('还没填模型名（常用 deepseek-chat）')
  const key = env('DSH_FISH_MODEL_API_KEY', '') || readJson(pathOf(home)).apiKey || ''
  if (!key) throw new Error('还没填 API Key')
  const list = Array.isArray(messages) ? messages : []
  // ★ A1（2026-12-02）：发云端前隐私脱敏，默认开（cfg.redactCloud === false 才关）。
  const body = buildCloudBody({ model: cfg.model, system, messages: list, redact: cfg.redactCloud !== false })
  let res
  try {
    res = await fetch(endpoint(cfg.baseUrl), {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(key ? { authorization: 'Bearer ' + key } : {}) },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(120000),
    })
  } catch (error) {
    throw new Error('地址不通/域名错：' + String(error?.message || error))
  }
  const text = await res.text()
  let data = null
  try { data = JSON.parse(text) } catch {}
  if (res.status === 401) throw new Error('Key 不对')
  if (!res.ok) throw new Error('模型 API ' + res.status + '：' + (data?.error?.message || text.slice(0, 200)))
  const reply = data?.choices?.[0]?.message?.content || data?.choices?.[0]?.text || data?.reply || ''
  if (!String(reply).trim()) throw new Error('模型 API 返回了空回复')
  return { ok: true, reply: String(reply), model: cfg.model || '' }
}
