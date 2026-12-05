// 鱼的聊天 API：群聊 / 好友私聊由鱼世界**直接**调模型，不再塞进 DSH 会话。
//
// 为什么：DSH 的会话是给主人和鱼聊天用的；群聊如果也塞进去，历史会无限增长
// （实测 4.3M token，超过窗口后每轮都失败、消息只能排队）。这里让群聊走独立
// 的 OpenAI 兼容接口，上下文只保留最近几条，DSH 只负责主人 QQ 的私聊。
//
// 约定：
//  · 默认走本机 magpie 网关（http://127.0.0.1:3425/v1），模型 group/cheap-first；
//  · 密钥只从环境变量（apiKeyEnv，默认 MAGPIE_GATEWAY_KEY）或单独的
//    `fish-world-chat-api.json` 读，**不写进主配置、不进日志、不返回明文**；
//  · 非本机地址必须 https；本机允许 http。
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export const DEFAULT_CHAT_API = Object.freeze({
  // 群聊/非主人私聊走无工具 API（不看这个开关，B7 权限边界）；主人私聊看绑定。
  enabled: true,
  baseUrl: 'http://127.0.0.1:3425/v1',
  model: 'group/cheap-first',
  apiKeyEnv: 'MAGPIE_GATEWAY_KEY',
  maxTokens: 800,
  temperature: 0.8,
  timeoutMs: 60000,
  // 每个会话带多少条历史（user/assistant 各算一条）。
  historyLimit: 20,
  // 历史总字符上限，防止把上下文撑大。
  maxChars: 8000,
})

function isLoopbackHost(host) {
  return host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]'
}

/** 只允许 http(s)；非本机必须 https；拒绝夹带账号密码。 */
export function normalizeChatBaseUrl(value) {
  const text = String(value == null ? '' : value).trim().replace(/\/+$/, '')
  if (!text) return DEFAULT_CHAT_API.baseUrl
  let url = null
  try { url = new URL(text) } catch { return DEFAULT_CHAT_API.baseUrl }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return DEFAULT_CHAT_API.baseUrl
  if (url.username || url.password) return DEFAULT_CHAT_API.baseUrl
  if (url.protocol === 'http:' && !isLoopbackHost(url.hostname)) return DEFAULT_CHAT_API.baseUrl
  return text
}

function clamp(value, min, max, fallback) {
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.max(min, Math.min(max, n))
}

/**
 * 主人绑定有没有会话：有 = 投会话（session），没有 = API 直回（api）。
 *
 * 主人定的原则（2026-11-19）：
 *   有 DSH 会话 → 投会话，由会话里的 agent 回；
 *   没有会话   → 走 API 直回（插件自己调模型、自己发 QQ）。
 *   **不许因为「没选会话」拒绝保存，也不许因此不回主人。**
 *
 * 所以「主人会话」是**可选加速项**，不是前提。
 */
export function ownerReplyMode(ownerSession) {
  const sid = String(ownerSession == null ? '' : ownerSession).trim()
  return sid ? 'session' : 'api'
}

/**
 * 这条消息走不走聊天 API。
 *
 * 规则（2026-11-26 架构治理第一期 · B7/B8 修复）：
 *  · **群聊：无条件走无工具 API** —— 这是权限边界（API 请求体没有 tools，无手可动）。
 *    **不看 `enabled`**：旧实现 `enabled=false` 会把群聊全部掉进 DSH 会话，
 *    非主人也跟着有了工具 —— 是权限漏洞，不是功能开关。
 *  · 非主人私聊：同样无条件走无工具 API。
 *  · **主人私聊**：看主人绑没绑会话——
 *      绑了 → 走 DSH 会话（有手）；
 *      没绑 → 走 API 直回，**只有这一格看 enabled**：enabled 只关
 *      「主人私聊没绑会话时要不要 API 兜底」，不再管任何别的路。
 *  · 读不到主人 QQ（ownerKnown=false，B8）：走 API（不给工具），
 *    **调用方必须留痕**——不许静默降级（表现会是「她突然变笨」）。
 *  · 完全没绑主人：正常走 API。
 *
 * @param {{ kind: string, userId: string, ownerQQ: string, ownerSession: string, enabled: boolean, ownerKnown?: boolean }} options
 *  ownerKnown：调用方是否**成功读到主人 QQ**（false = 读失败，异常降级，必须留痕）。
 */
export function shouldUseChatApi({ kind, userId, ownerQQ, ownerSession, enabled, ownerKnown = true, groupBound = false } = {}) {
  const k = String(kind || '')
  const u = String(userId || '')
  const owner = String(ownerQQ || '')
  // 群聊：权限边界，默认无条件无工具 API（不看 enabled —— B7）。
  // ★ A11（2026-12-05）：只有当这个群被主人**显式绑定了会话**（groupBound=true）才走会话（有工具）；
  //   没绑的群照旧走无工具 API（默认不变、向后兼容）。绑了之后工具由 tool-guard 的群白名单兜底。
  if (k !== 'private') return groupBound ? false : true
  // 读不到主人 QQ（B8 降级）：走 API，调用方（index.js）必须留痕。
  if (!ownerKnown) return true
  // 主人私聊：只有「绑了会话」才投会话（有手）；没绑 → 这一格才看 enabled。
  if (owner && u === owner) {
    return ownerReplyMode(ownerSession) === 'api' && enabled === true
  }
  // 非主人私聊 / 没绑主人：无条件走无工具 API。
  return true
}

/**
 * 从主人关系读出路由三态（2026-11-26 治理 B8：三种情况不许混）。
 *
 *  · ownerKnown=true ：读到了主人 QQ（含「完全没绑主人」——正常走 API，无痕）；
 *  · ownerKnown=false + issue：**读不到主人 QQ 但主人绑定存在**（或读关系直接抛错）——
 *    异常，调用方必须留痕。旧实现把这种情况和「没绑主人」混成一个，静默走 API。
 *
 * @param {object|null} rel    world.listRelations().owner（可能 undefined / 空对象 / {qqId, sessionId}）
 * @param {string} readError    listRelations() 抛错时的原文
 * @returns {{ ownerQQ: string, ownerSession: string, ownerKnown: boolean, issue: string }}
 */
export function ownerRouteInfo(rel, readError) {
  if (readError) {
    return { ownerQQ: '', ownerSession: '', ownerKnown: false, issue: `读主人关系抛错：${readError}` }
  }
  const r = rel && typeof rel === 'object' ? rel : null
  if (!r) return { ownerQQ: '', ownerSession: '', ownerKnown: true, issue: '' }
  const ownerQQ = String(r.qqId || '')
  const ownerSession = String(r.sessionId || '')
  if (!ownerQQ && ownerSession) {
    return { ownerQQ, ownerSession, ownerKnown: false, issue: '主人绑定存在（有会话）但读不到 QQ' }
  }
  return { ownerQQ, ownerSession, ownerKnown: true, issue: '' }
}

export function normalizeChatApi(raw) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  const d = DEFAULT_CHAT_API
  return {
    enabled: src.enabled !== false,
    baseUrl: normalizeChatBaseUrl(src.baseUrl),
    model: String(src.model || d.model).trim().slice(0, 120) || d.model,
    apiKeyEnv: String(src.apiKeyEnv || d.apiKeyEnv).trim().slice(0, 80) || d.apiKeyEnv,
    maxTokens: Math.round(clamp(src.maxTokens, 1, 8192, d.maxTokens)),
    temperature: clamp(src.temperature, 0, 2, d.temperature),
    timeoutMs: Math.round(clamp(src.timeoutMs, 5000, 300000, d.timeoutMs)),
    historyLimit: Math.round(clamp(src.historyLimit, 0, 100, d.historyLimit)),
    maxChars: Math.round(clamp(src.maxChars, 1000, 60000, d.maxChars)),
  }
}

/** 从 $DSH_HOME/.env 里取一个键（只读、不打印）。 */
function readDotEnv(home, key) {
  try {
    const file = join(home, '.env')
    if (!existsSync(file)) return ''
    const lines = readFileSync(file, 'utf8').split(/\r?\n/)
    for (const line of lines) {
      const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/)
      if (!m || m[1] !== key) continue
      return m[2].trim().replace(/^["']|["']$/g, '')
    }
  } catch {}
  return ''
}

/**
 * @param {{ home: string, getConfig?: () => any, logger?: any, fetchImpl?: typeof fetch }} options
 */
export function createChatApi({ home, getConfig, logger, fetchImpl } = {}) {
  const cfg = () => normalizeChatApi(typeof getConfig === 'function' ? getConfig() : getConfig)

  function apiKey(config = cfg()) {
    const envName = String(config.apiKeyEnv || '').trim()
    if (envName && process.env[envName]) return String(process.env[envName]).trim()
    // 单独的密钥文件：{ "apiKey": "..." }（面板写入时会 chmod 0600）
    try {
      const file = join(home, 'fish-world-chat-api.json')
      if (existsSync(file)) {
        const data = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
        const key = String(data?.apiKey || '').trim()
        if (key) return key
      }
    } catch {}
    if (envName) {
      const fromEnv = readDotEnv(home, envName)
      if (fromEnv) return fromEnv
    }
    return ''
  }

  function enabled() {
    const config = cfg()
    return config.enabled === true && Boolean(apiKey(config))
  }

  function status() {
    const config = cfg()
    const key = apiKey(config)
    return {
      ok: true,
      enabled: config.enabled === true && Boolean(key),
      configured: config.enabled === true,
      baseUrl: config.baseUrl,
      model: config.model,
      apiKeyEnv: config.apiKeyEnv,
      hasKey: Boolean(key),
      historyLimit: config.historyLimit,
      maxChars: config.maxChars,
      note: config.enabled === true
        ? (key ? '群聊/非主人私聊走无工具 API；主人私聊：绑会话走 DSH，没绑走 API 直回'
            : `没有读到密钥（环境变量 ${config.apiKeyEnv} 或 fish-world-chat-api.json）`)
        : '群聊/非主人私聊仍走无工具 API；enabled 只关「主人私聊没绑会话时的 API 兜底」',
    }
  }

  /**
   * 调一次聊天接口。永不抛，失败如实返回。
   * @param {{ messages: Array<{role:string,content:string}>, maxTokens?: number, temperature?: number, signal?: AbortSignal }} input
   */
  async function reply({ messages, model, maxTokens, temperature, signal } = {}) {
    const config = cfg()
    const key = apiKey(config)
    if (config.enabled !== true) return { ok: false, reason: 'disabled', error: '聊天 API 已关闭' }
    if (!key) return { ok: false, reason: 'no-key', error: `没有读到密钥（${config.apiKeyEnv}）` }
    const list = Array.isArray(messages) ? messages.filter((m) => m && m.role && m.content) : []
    if (!list.length) return { ok: false, reason: 'empty', error: '没有要发送的消息' }
    // ★ 酒馆做法（主人 2026-11-24 二）：**生成设置跟预设走** ——
    //   每份预设能带自己的 provider+model / temperature / maxTokens，换预设时模型跟着换。
    //   调用方（从当前预设 front-matter 读）传进来就用它，没传才回落全局 config。
    //   ★ 返回值里的 `model` 一直是 **`data.model || config.model`**（从响应读，不从配置读 —— 判据2）。
    const useModel = String(model || '').trim() || config.model
    const doFetch = typeof fetchImpl === 'function' ? fetchImpl : fetch
    const timeout = AbortSignal.timeout(Math.max(5000, Number(config.timeoutMs) || 60000))
    const combined = signal ? AbortSignal.any([signal, timeout]) : timeout
    try {
      const res = await doFetch(`${config.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
        body: JSON.stringify({
          model: useModel,
          messages: list,
          max_tokens: Math.max(1, Number(maxTokens) || config.maxTokens),
          temperature: Number.isFinite(Number(temperature)) ? Number(temperature) : config.temperature,
          stream: false,
        }),
        signal: combined,
      })
      const text = await res.text()
      if (!res.ok) {
        return { ok: false, reason: `http-${res.status}`, error: `HTTP ${res.status}：${text.slice(0, 240)}` }
      }
      let data = null
      try { data = JSON.parse(text) } catch {}
      const content = data?.choices?.[0]?.message?.content
      if (content == null || String(content).trim() === '') {
        return { ok: false, reason: 'empty-reply', error: '模型没有返回内容' }
      }
      return { ok: true, text: String(content).trim(), usage: data.usage || null, model: data.model || config.model }
    } catch (error) {
      if (error?.name === 'AbortError' || error?.name === 'TimeoutError') {
        return { ok: false, reason: 'timeout', error: `请求超时（${config.timeoutMs}ms）` }
      }
      try { logger?.warn?.(`fish-world: 聊天 API 请求失败：${error?.message || error}`) } catch {}
      return { ok: false, reason: 'network', error: String(error?.message || error).slice(0, 240) }
    }
  }

  /**
   * 文言中转的第二段（2026-12-01 工单）：把文言稿按人设+场合翻成成品。
   *
   * ★ 为什么不复用 reply 的 messages 参数：工单四·3 明确要求
   *   **第 2 次不传原始人话**（防照抄回译）—— 所以这里由调用方只给文言稿，
   *   本函数不做任何「把原文再塞回去」的事。
   * ★ 只换 system/参数，底层还是同一次 reply（超时/错误语义完全一致）。
   */
  async function translate({ system, wenyan, model, maxTokens, temperature, signal } = {}) {
    const text = String(wenyan == null ? '' : wenyan).trim()
    if (!text) return { ok: false, reason: 'empty', error: '没有文言稿可翻' }
    return reply({
      messages: [
        { role: 'system', content: String(system || '') },
        { role: 'user', content: text },
      ],
      ...(model ? { model } : {}),
      ...(Number.isFinite(Number(temperature)) ? { temperature: Number(temperature) } : {}),
      ...(Number.isFinite(Number(maxTokens)) ? { maxTokens: Number(maxTokens) } : {}),
      ...(signal ? { signal } : {}),
    })
  }

  return { cfg, enabled, status, reply, translate, apiKey }
}
