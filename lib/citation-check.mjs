// citation-check.mjs —— 引用回查（AGENT_DEV_GUIDE §8.4 编造率三动作之「动作2」缺口）
//
// 纯逻辑：从回复里抽出可核的「声明」（数字 / 引号里的引用短语），回查事实源文本；
// 查不到的标出来（missing）。事实源为空 ⇒ 不查（闲聊没有事实表，别误伤）。
// 只做「找出来 + 标记」，删/改由调用方按策略决定（不擅自改动回复原文）。
export function extractClaims(text) {
  const s = String(text == null ? '' : text)
  const claims = []
  for (const m of s.matchAll(/[「『"“]([^」』"”]{2,40})[」』"”]/g)) claims.push({ type: 'quote', value: m[1].trim() })
  for (const m of s.matchAll(/\d+(?:[.,]\d+)?%?/g)) claims.push({ type: 'number', value: m[0] })
  return claims
}

/**
 * @param {string} text   回复正文
 * @param {string} source 事实源（检索片段/长文/工单等）。空 ⇒ 不查（ok, checked:0）
 * @returns {{ok:boolean, checked:number, missing:Array<{type:string,value:string}>}}
 */
export function checkCitations(text, source) {
  const src = String(source == null ? '' : source)
  if (!src.trim()) return { ok: true, checked: 0, missing: [] }
  const claims = extractClaims(text)
  const missing = claims.filter((c) => !src.includes(c.value))
  return { ok: missing.length === 0, checked: claims.length, missing }
}
