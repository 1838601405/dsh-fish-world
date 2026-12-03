// 精排（rerank）· bge-reranker 机制（工单 D · P1 可关 · 2026-12-01）
//
// ★★ 状态：【未完成（骨架 + 兜底）】——不是「已完成」。
//   · 真 bge-reranker-base int8（~140MB ONNX）**没下载**、onnxruntime 运行库**没装**
//     ⇒ loadOnnxReranker 永远返回 {ok:false}；
//   · 「粗排 20 → 精排取 3」的**流程和边界**已用纯 bigram 交叉打分单测验证（机制对）；
//   · 真 ONNX 精排打分**未验**。默认关，不影响现有召回。
//   要标「完成」得等模型+运行库到位、真跑一次精排前后命中对照。
//
// 思路：粗排先召回一批（默认 20），再用 query×doc 的交叉打分精排出前 K（默认 3）。
// 交叉打分比双塔向量准（它同时看 query 和 doc），代价是慢 —— 所以只对粗排的前 20 条用。
//
// ★ 默认关（memory.rerank=false）。开着且**真模型在**才生效；模型不在就安静退回粗排，
//   绝不因为精排缺席把召回搞没（判据7：开关关/模型缺 → 不影响现有召回）。
import { existsSync } from 'node:fs'
import { join } from 'node:path'

/** 默认参数。 */
export const RERANK_DEFAULTS = Object.freeze({ recall: 20, keep: 3 })

/** 字符 bigram（和 hybrid-retrieval 同口径，精排兜底用）。 */
function grams(text) {
  const s = String(text == null ? '' : text).toLowerCase().replace(/\s+/g, '')
  const out = []
  for (let i = 0; i + 1 < s.length; i += 1) out.push(s.slice(i, i + 2))
  if (s.length === 1) out.push(s)
  return out
}

/**
 * 纯 bigram 交叉打分（兜底/单测用）：query 的 bigram 有多大比例出现在 doc 里。
 * 不做 idf（精排不需要区分稀有度，交给粗排的 BM25），只看覆盖。
 */
export function bigramCrossScore(query, text) {
  const q = [...new Set(grams(query))]
  if (!q.length) return 0
  const d = new Set(grams(text))
  let hit = 0
  for (const g of q) if (d.has(g)) hit += 1
  return hit / q.length
}

/**
 * 尝试加载 ONNX bge-reranker。**加载不到就返回 {ok:false, reason}，不抛**。
 * 真实现要 onnxruntime-node + 模型文件 + tokenizer；本轮只做「能不能加载」的探测骨架。
 * @param {{modelDir?:string}} opts
 * @returns {{ok:boolean, score?:(query:string,text:string)=>number, reason?:string}}
 */
export function loadOnnxReranker({ modelDir = '' } = {}) {
  const model = modelDir ? join(modelDir, 'model.onnx') : ''
  if (!model || !existsSync(model)) {
    return { ok: false, reason: '精排模型不在本机（未下载 bge-reranker ONNX），走兜底' }
  }
  // ★ 真接法（未实现验证）：require('onnxruntime-node') → InferenceSession → tokenize → 打分。
  //   本轮不引 onnxruntime（没装），且模型没下载，所以直接如实返回「未接真模型」。
  return { ok: false, reason: 'ONNX 精排未接入（模型已就位但运行库未装，见工单 D 未验）' }
}

/**
 * 精排：把 docs 按 score 降序，取前 keep。
 * @param {object} input
 *   query    查询串
 *   docs     粗排召回的一批（每个带 id + 取文本）
 *   getText  取文本
 *   scorer   (query, text) => number（默认 bigramCrossScore，或 ONNX 的 score）
 *   recall   只看前 recall 条（先截断再精排）
 *   keep     精排后留几条
 * @returns {{hits:Array, usedScorer:string}}
 */
export function rerank({ query, docs, getText, scorer, recall, keep } = {}) {
  const get = typeof getText === 'function' ? getText : (d) => String(d?.text ?? d?.name ?? '')
  const list = Array.isArray(docs) ? docs.slice(0, Math.max(1, Number(recall) || RERANK_DEFAULTS.recall)) : []
  const fn = typeof scorer === 'function' ? scorer : bigramCrossScore
  const scored = list.map((d) => ({ doc: d, score: Number(fn(query, get(d))) || 0 }))
  scored.sort((a, b) => b.score - a.score || String(a.doc?.id).localeCompare(String(b.doc?.id)))
  const k = Math.max(1, Number(keep) || RERANK_DEFAULTS.keep)
  return {
    hits: scored.slice(0, k).map((s) => ({ ...s.doc, rerankScore: s.score })),
    usedScorer: fn === bigramCrossScore ? 'bigram-fallback' : 'custom',
  }
}

// ─────────────────────────────────────────────────────────────────────
// DeepSeek chat 精排（2026-12-03 · 工单「DeepSeek替代本地小模型」P1）
//
// 为什么不用 bge-reranker：ONNX 模型没下、onnxruntime 没装（loadOnnxReranker 永远 ok:false）。
// 主人拍板：直接用 DeepSeek chat 当交叉打分器 —— 把候选清单丢给模型，让它挑相关的。
//
// ★★ 隐私边界（硬）：候选**只发知识库/公开话题**（category=knowledge）。
//    记忆类（会话记忆 / 群友印象 / 私密）**不进候选、不发云端**；
//    发送前再过一遍 privacy-redact。这条不是靠调用方自觉，是函数里先过滤。
// ─────────────────────────────────────────────────────────────────────

/** 候选正文进 prompt 前截多少字（省 token，且别把整篇私密稿送出去）。 */
export const LLM_RERANK_DOC_CHARS = 120

/**
 * 只留可以发云的候选：category === 'knowledge'（知识库/公开话题）。
 * 记忆/私密一律 false —— 调用方塞进来也在这里被挡掉（判据 2：塞进去就红）。
 */
export function isCloudSafeDoc(doc) {
  if (!doc || typeof doc !== 'object') return false
  const cat = String(doc.category || doc.kind || '').toLowerCase()
  // 明确的知识库类：knowledge / kb / craft（写作技巧条目也属公开知识）
  if (cat === 'knowledge' || cat === 'kb' || cat === 'craft') return true
  // 明确私密：memory / private / 记忆 / 群友 —— 一票否决
  if (['memory', 'private', 'secret', 'semantic', '记忆', '群友'].includes(cat)) return false
  // 没标 category 的：只认显式 publicTopic === true
  return doc.publicTopic === true
}

/**
 * DeepSeek chat 精排。失败/超时/解析不过 → 返回 null（调用方退回 bigram 兜底）。
 *
 * @param {object} opts
 * @param {string}   opts.query
 * @param {object[]} opts.docs         粗排候选（每个应有 id + name/meaning/text + category）
 * @param {(doc:object)=>string} [opts.getText]
 * @param {(messages:Array)=>Promise<string>} opts.chat  一次 chat 调用（messages → 文本）
 * @param {number} [opts.recall=20]    只看前 recall 条
 * @param {number} [opts.limit=4]      精排后留几条
 * @param {number} [opts.timeoutMs=8000]
 * @param {(s:string)=>string} [opts.redact]  发送前脱敏（默认原样）
 * @returns {Promise<{hits:Array, usedScorer:'llm'} | null>}
 */
export async function llmRerank({ query = '', docs = [], getText, chat, recall = RERANK_DEFAULTS.recall, limit = 4, timeoutMs = 8000, redact } = {}) {
  if (typeof chat !== 'function') return null
  const q = String(query || '').trim()
  if (!q) return null
  const get = typeof getText === 'function' ? getText : (d) => String(d?.name || d?.meaning || d?.text || '')
  const pool = (Array.isArray(docs) ? docs : []).slice(0, Math.max(1, Number(recall) || RERANK_DEFAULTS.recall))
  // ★ 隐私：先把不能发云的剔掉（记忆/私密）。剔完为空 → 不调模型。
  const safe = pool.filter(isCloudSafeDoc)
  if (!safe.length) return null
  const clean = typeof redact === 'function' ? redact : (s) => String(s == null ? '' : s)

  const lines = safe.map((d) => {
    const id = String(d?.id || '')
    const text = clean(String(get(d) || '')).replace(/\s+/g, ' ').slice(0, LLM_RERANK_DOC_CHARS)
    return `- id=${id}｜${text}`
  })

  const prompt = [
    '你是检索精排器。下面是一条查询和一批候选（id｜摘要）。',
    '挑出和查询**最相关**的候选，按相关度从高到低，只回 JSON：{"keep":["id1","id2",...]}。',
    '只从给定 id 里选，最多 ' + Math.max(1, Number(limit) || 4) + ' 个；都不相关就回 {"keep":[]}。',
    '查询：' + clean(q).slice(0, 200),
    '候选：',
    ...lines,
  ].join('\n')

  let timer = null
  try {
    const race = Promise.resolve().then(() => chat([{ role: 'user', content: prompt }]))
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('llm 精排超时')), Math.max(500, Number(timeoutMs) || 8000))
    })
    const raw = await Promise.race([race, timeout])
    const text = String(raw || '')
    const m = text.match(/\{[\s\S]*\}/)
    if (!m) return null
    let parsed
    try { parsed = JSON.parse(m[0]) } catch { return null }
    const keepIds = Array.isArray(parsed?.keep) ? parsed.keep.map((x) => String(x)) : null
    if (!keepIds) return null
    // 只认候选里真有的 id（模型瞎编的 id 丢掉），保持模型给的顺序
    const byId = new Map(safe.map((d) => [String(d?.id || ''), d]))
    const picked = []
    for (const id of keepIds) {
      const d = byId.get(id)
      if (d && !picked.includes(d)) picked.push(d)
      if (picked.length >= Math.max(1, Number(limit) || 4)) break
    }
    return { hits: picked, usedScorer: 'llm' }
  } catch {
    return null
  } finally {
    if (timer) clearTimeout(timer)
  }
}
