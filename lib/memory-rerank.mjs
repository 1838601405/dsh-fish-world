// 记忆/知识召回精排（2026-12-03 · 工单「DeepSeek替代本地小模型」P1）。
//
// ── 为什么新建 ──
// 现状：systemMemoryBrief 是同步的（系统提示词那段的 text 回调不能 await），
// 所以召回只能走同步的词法/激活打分，DeepSeek 精排插不进去。
// 这个文件把「取候选 → LLM 精排 → 排版」这三步做成 async，供 index.js 的**两处 async 调用点**
// （写日记 prompt、回复装配）用；失败就退回同步 systemMemoryBrief。
//
// ── 隐私边界（硬）──
// 只精排 category=knowledge 的候选（知识库/公开话题）。记忆类（event/profile/群友）
// 在 llmRerank 里被 isCloudSafeDoc 挡掉，不进候选、不发云端 —— 那些条目照旧原样进简报，
// 只是**不参与精排**（不改它们的取舍：本来该召回的还召回）。
//
// ── 不改变既有行为 ──
// memory.rerankLlm=false（默认）⇒ 调用方直接走 systemMemoryBrief，一个字都不变。
import { llmRerank, isCloudSafeDoc } from './rerank.mjs'
import { formatMemoryBrief } from './memory-brief.mjs'

/**
 * 用 LLM 精排知识类候选，再与原记忆条目一起排版。
 *
 * @param {object} o
 * @param {{picked:object[], hint:string}} o.candidates  recallCandidates() 的返回
 * @param {(messages:Array)=>Promise<{ok:boolean,text?:string}>} o.chat  一次 chat 调用
 * @param {number} [o.limit=6]      最终简报最多几条
 * @param {number} [o.llmLimit=4]   精排后知识类留几条
 * @param {number} [o.timeoutMs]
 * @param {(s:string)=>string} [o.redact]
 * @returns {Promise<{text:string, used:'llm'|'fallback', picked:object[]}>}
 */
export async function rerankMemoryBrief({ candidates = {}, chat, limit = 6, llmLimit = 4, timeoutMs = 8000, redact } = {}) {
  const picked = Array.isArray(candidates?.picked) ? candidates.picked : []
  // 没召回：保持原行为（可能返回「你可以自己记」的引导）
  if (!picked.length) {
    return { text: String(candidates?.hint || ''), used: 'fallback', picked: [] }
  }
  const knowledge = picked.filter(isCloudSafeDoc)
  const memories = picked.filter((e) => !isCloudSafeDoc(e))
  // 没有知识类可精排 ⇒ 不调模型，原样排版（记忆条目不因为开了开关就丢）
  if (!knowledge.length) {
    return { text: formatMemoryBrief(picked.slice(0, limit)), used: 'fallback', picked: picked.slice(0, limit) }
  }

  const got = await llmRerank({
    query: String(candidates?.query || ''),
    docs: knowledge,
    getText: (d) => String(d?.briefText || d?.text || d?.name || ''),
    chat,
    recall: 20,
    limit: llmLimit,
    timeoutMs,
    redact,
  })

  if (!got) {
    // 失败退回：原样排版（不改召回，只是没精排）
    return { text: formatMemoryBrief(picked.slice(0, limit)), used: 'fallback', picked: picked.slice(0, limit) }
  }

  // 精排后的知识类在前，原记忆条目补在后（都不丢：记忆本来就在场子里筛过隐私）
  const merged = [...got.hits, ...memories]
  const seen = new Set()
  const final = []
  for (const e of merged) {
    const key = String(e?.id || e?.text || '')
    if (!key || seen.has(key)) continue
    seen.add(key)
    final.push(e)
    if (final.length >= Math.max(1, Number(limit) || 6)) break
  }
  return { text: formatMemoryBrief(final), used: 'llm', picked: final }
}
