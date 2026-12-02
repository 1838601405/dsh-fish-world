// reply-suggest.mjs —— 对话页「回复建议」的纯逻辑（2026-12-02 工单）
//
// 参考 RikkaHub 的「替用户想下一句」提示词，改造成中文。这里是**纯函数**：
// 拼提示词、清洗模型输出、从最近消息建 <content>。不碰网络、不碰磁盘，好单测。
//
// ★ 提示词是独立常量，**不进人设 / 不进系统提示**（工单边界）。

/** 单次最多几条建议。 */
export const SUGGEST_MAX = 5
/** 每条硬上限（字）。工单：提示词要求 ≤10，判据允许 ≤12（超了截断）。 */
export const SUGGEST_MAXLEN = 12
/** 单次调用 max_tokens 上限（判据 6）。 */
export const SUGGEST_MAX_TOKENS = 160
/** 最近取多少条对话进 <content>（工单：8~12）。 */
export const SUGGEST_CONTEXT = 12

/** 空历史时的通用开场（3 条，判据 3）。 */
export const GENERIC_OPENINGS = Object.freeze(['在忙吗', '想你了', '在干嘛呢'])

/**
 * 提示词模板（中文，改造版）。{content} 会被替换成最近 8~12 条对话。
 * ★ 独立常量，注入时只拼这一条 user message，不进人设/系统提示。
 */
export const SUGGEST_PROMPT = `下面是用户和AI助手的一段聊天，在 <content> 里。
你要扮演【用户】，替用户想 3~5 条适合接着说的回复。
规则：1 直接输出，每行一条，不要编号/markdown/解释；2 用中文；
3 每条不超过 10 个字；4 像这个用户平时说话的样子；5 你是用户，不是 AI 助手。
<content>
{content}
</content>`

/** 把最近消息拼成 <content> 文本。ownerQQ 的消息标「我」，其余标「AI」。空则返回 ''。 */
export function buildSuggestContent(recentMessages, { ownerQQ = '', limit = SUGGEST_CONTEXT } = {}) {
  const list = (Array.isArray(recentMessages) ? recentMessages : [])
    .filter((m) => m && String(m.text || '').trim())
    .slice(-Math.max(1, Number(limit) || SUGGEST_CONTEXT))
  if (!list.length) return ''
  return list
    .map((m) => {
      const who = ownerQQ && String(m.userId || '') === String(ownerQQ) ? '我' : 'AI'
      return `${who}：${String(m.text || '').replace(/\s+/g, ' ').trim().slice(0, 200)}`
    })
    .join('\n')
}

/** 拼最终发出去的提示词（把 <content> 填好）。 */
export function buildSuggestPrompt(content) {
  return SUGGEST_PROMPT.replace('{content}', String(content || '（还没有聊天记录）'))
}

// 明显是「解释/交代」而不是一条回复的行：以这些开头就丢。
const EXPLAIN_HEAD = /^(以下是|下面是|建议|几个|回复建议|可以这么回|示例|说明|注意|提示)[:：]?/
// 明显是 AI 口吻、不是「用户」该说的话（判据 7）：出现就丢。
const AI_VOICE = /(我是\s*(鱼|助手|AI|人工智能)|作为\s*(AI|人工智能|助手|语言模型)|我可以帮你|需要我)/i

/**
 * 清洗模型输出 → 建议数组：去编号/bullet/markdown、去引号、去解释行、去 AI 口吻、
 * 超长截断到 maxLen、去重、最多 max 条。判据 2 / 7。
 * @returns {string[]}
 */
export function cleanSuggestions(rawText, { max = SUGGEST_MAX, maxLen = SUGGEST_MAXLEN } = {}) {
  const out = []
  const seen = new Set()
  const lines = String(rawText == null ? '' : rawText).split(/\r?\n/)
  for (let raw of lines) {
    let s = String(raw || '').trim()
    if (!s) continue
    // 去行首标记：引用(>)、标题(#)、bullet(- * • ·)、序号(1. 1、 1))
    s = s.replace(/^\s*>\s*/, '').trim()
    s = s.replace(/^#{1,6}\s*/, '').trim()
    s = s.replace(/^[-*•·]\s*/, '').trim()
    s = s.replace(/^\d+\s*[.、)）]\s*/, '').trim()
    // 去包裹的 markdown 强调符与反引号
    s = s.replace(/[*_`]/g, '').trim()
    // 去成对引号
    s = s.replace(/^["'「『“]+/, '').replace(/["'」』”]+$/, '').trim()
    if (!s) continue
    // 去「以下是/建议：」这类解释行
    if (EXPLAIN_HEAD.test(s)) continue
    // 去 AI 口吻（判据 7）
    if (AI_VOICE.test(s)) continue
    // 超长截断（判据 2）
    if (s.length > maxLen) s = s.slice(0, maxLen)
    if (seen.has(s)) continue
    seen.add(s)
    out.push(s)
    if (out.length >= max) break
  }
  return out
}

/**
 * 回复建议的决策核心（可注入 callModel，纯逻辑好单测，判据 3/5/6/7 都能红）。
 * @param {object} o
 *   recent      最近消息 [{userId,text}]
 *   ownerQQ     主人 QQ（判 user/assistant）
 *   enabled     开关（关→ ok:false reason:'disabled'，不调模型）
 *   callModel   (prompt) => Promise<{ok:boolean, text?:string, reason?:string}>
 * @returns {Promise<{ok:boolean, suggestions?:string[], generic?:boolean, reason?:string, called?:boolean}>}
 */
export async function suggestReplies({ recent = [], ownerQQ = '', enabled = true, limit = SUGGEST_CONTEXT, callModel } = {}) {
  if (enabled === false) return { ok: false, reason: 'disabled', called: false }
  const content = buildSuggestContent(recent, { ownerQQ, limit })
  // 空历史 → 通用开场，不调模型（判据 3）
  if (!content) return { ok: true, suggestions: GENERIC_OPENINGS.slice(0, 3), generic: true, called: false }
  if (typeof callModel !== 'function') return { ok: false, reason: 'no-chat-api', called: false }
  let rr = null
  try { rr = await callModel(buildSuggestPrompt(content)) } catch { return { ok: false, reason: 'error', called: true } }
  if (!rr || rr.ok !== true) return { ok: false, reason: String(rr?.reason || 'fail'), called: true }
  const suggestions = cleanSuggestions(rr.text)
  if (!suggestions.length) return { ok: false, reason: 'empty', called: true }
  return { ok: true, suggestions, called: true }
}
