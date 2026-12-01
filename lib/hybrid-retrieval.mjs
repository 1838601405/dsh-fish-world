// 混合检索：字符 bigram 分词 + BM25 + 向量分数 + RRF 融合（纯模块，可单测）
//
// ★ 工单（修订版）B 项。为什么单独一个纯模块：
//   · 现有 kb-vector 的 search 是「BM25 线性加权向量」，多路信号靠拍权重；
//   · RRF（Reciprocal Rank Fusion）只吃**名次**不吃分数，不用给两路定权重，
//     对「专名查询」这种 BM25 强、向量弱（或反之）的混着最稳。
//
// ★ 设计边界：
//   · 本模块**不自己调 embedding 模型**。向量分数由调用方传（`vectorScores`：
//     Map<id, number>）。没传就用本模块的 **hashed-bigram 向量** 当兜底/基准——
//     它确定、可复现，专门用于「纯向量基线」对照，不假装是什么语义模型。
//   · 默认关（memory.hybridRetrieval=false）时全仓不调这里，行为逐字一致。
//
// 判据见 tests/hybrid-retrieval.test.mjs：10 条专名/旧事查询，混合命中率 ≥ 纯向量基线；
// 去掉 BM25 → 跌到基线以下（必红）。

/** 归一：去空白、转小写。中文不转词，靠 bigram。 */
function norm(s) {
  return String(s == null ? '' : s).toLowerCase().replace(/\s+/g, '')
}

/**
 * 字符 bigram 分词（中文友好）：去空白后每相邻两字一个 gram。
 * 单字文本退回该字本身；再加单字 unigram 兜底（让单个专名首字也能命中）。
 * ★ 不用词典分词：鱼的世界里专名/缩写/BV 号太多，词典分不出来，bigram 不会漏。
 */
export function bigrams(text) {
  const s = norm(text)
  if (!s) return []
  const out = []
  for (let i = 0; i + 1 < s.length; i += 1) out.push(s.slice(i, i + 2))
  if (s.length === 1) out.push(s)
  return out
}

/** 词频表。 */
function termFreq(tokens) {
  const tf = new Map()
  for (const t of tokens) tf.set(t, (tf.get(t) || 0) + 1)
  return tf
}

/**
 * 建 BM25 索引。
 * @param {Array<{id:string}>} items
 * @param {{getText?:(item:any)=>string, k1?:number, b?:number}} [opts]
 */
export function buildBm25(items, opts = {}) {
  const getText = typeof opts.getText === 'function' ? opts.getText : (it) => String(it?.text ?? it?.name ?? '')
  const docs = []
  const df = new Map()
  let totalLen = 0
  for (const it of items || []) {
    const tokens = bigrams(getText(it))
    const tf = termFreq(tokens)
    docs.push({ id: String(it.id), tf, len: tokens.length })
    totalLen += tokens.length
    for (const term of tf.keys()) df.set(term, (df.get(term) || 0) + 1)
  }
  const n = docs.length
  const avgdl = n ? totalLen / n : 0
  return {
    docs,
    df,
    n,
    avgdl,
    k1: Number.isFinite(opts.k1) ? opts.k1 : 1.5,
    b: Number.isFinite(opts.b) ? opts.b : 0.75,
  }
}

/** BM25 打分：返回 Map<id, score>（>0 才放进去）。 */
export function bm25Scores(index, query) {
  const out = new Map()
  if (!index || !index.docs || !index.docs.length) return out
  const qTerms = bigrams(query)
  if (!qTerms.length) return out
  const { docs, df, n, avgdl, k1, b } = index
  const uniq = [...new Set(qTerms)]
  for (const doc of docs) {
    let score = 0
    const dl = doc.len || 1
    for (const term of uniq) {
      const f = doc.tf.get(term) || 0
      if (!f) continue
      const dfi = df.get(term) || 0
      // 标准 BM25 idf（加 1 防负数）
      const idf = Math.log(1 + (n - dfi + 0.5) / (dfi + 0.5))
      const norm2 = f * (k1 + 1) / (f + k1 * (1 - b + b * (dl / (avgdl || 1))))
      score += idf * norm2
    }
    if (score > 0) out.set(doc.id, score)
  }
  return out
}

/**
 * hashed-bigram 向量：把每个 bigram 哈希到 dim 维计数，再 L2 归一。
 * ★ 这是**确定可复现**的「向量」基准，用来在没有 embedding 模型时做对照。
 *   真模型接进来时，把它的 `vectorScores` 直接传给 searchHybrid 即可，替换这一路。
 */
export function hashVector(text, dim = 256) {
  const v = new Float64Array(dim)
  for (const g of bigrams(text)) {
    // FNV-1a 32bit
    let h = 0x811c9dc5
    for (let i = 0; i < g.length; i += 1) {
      h ^= g.charCodeAt(i)
      h = Math.imul(h, 0x01000193) >>> 0
    }
    v[h % dim] += 1
  }
  let sq = 0
  for (let i = 0; i < dim; i += 1) sq += v[i] * v[i]
  const len = Math.sqrt(sq) || 1
  for (let i = 0; i < dim; i += 1) v[i] /= len
  return v
}

/** 余弦相似度。 */
export function cosine(a, b) {
  if (!a || !b || a.length !== b.length) return 0
  let dot = 0
  for (let i = 0; i < a.length; i += 1) dot += a[i] * b[i]
  return dot
}

/** 用 hashed-bigram 向量算一批文档相对 query 的分数（Map<id, score>）。 */
export function hashedVectorScores(items, query, { getText, dim = 256 } = {}) {
  const get = typeof getText === 'function' ? getText : (it) => String(it?.text ?? it?.name ?? '')
  const qv = hashVector(query, dim)
  const out = new Map()
  for (const it of items || []) {
    const c = cosine(qv, hashVector(get(it), dim))
    if (c > 0) out.set(String(it.id), c)
  }
  return out
}

/** 把分数表按分数降序排成 id 数组（只留 >0）。 */
export function rankIds(scores) {
  const arr = [...(scores instanceof Map ? scores.entries() : Object.entries(scores || {}))]
    .filter(([, s]) => Number(s) > 0)
    .sort((a, b) => b[1] - a[1])
  return arr.map(([id]) => String(id))
}

/**
 * RRF（Reciprocal Rank Fusion）：多路名次列表融合。
 * 公式：score(id) = Σ_lists 1 / (k + rank(id))，rank 从 1 起。
 * ★ 只吃名次不吃原始分数 ⇒ 不用给两路调权重，也不会被某一路的分数尺度带偏。
 * @param {string[][]} rankedLists 每路已排好序的 id 数组
 * @param {number} [k=60] 平滑常数（经典取 60）
 */
export function rrfFuse(rankedLists, k = 60) {
  const fused = new Map()
  for (const list of rankedLists || []) {
    if (!Array.isArray(list)) continue
    for (let i = 0; i < list.length; i += 1) {
      const id = String(list[i])
      fused.set(id, (fused.get(id) || 0) + 1 / (k + (i + 1)))
    }
  }
  return fused
}

/**
 * 混合检索主入口。
 * @param {object} input
 *   items          文档数组（带 id）
 *   query          查询串
 *   getText        取文档文本
 *   vectorScores   可选：Map<id, number> 向量分数（真模型给）；不给就用 hashed 基准
 *   limit          取几条（默认 8）
 *   useBm25        默认 true
 *   useVector      默认 true
 *   k              RRF 平滑常数，默认 60
 *   dim            hashed 向量维度，默认 256
 * @returns {{hits:{id,score,bm25,vector,rankBm25,rankVec}[], backend:string, notes:string[]}}
 */
export function searchHybrid(input = {}) {
  const items = Array.isArray(input.items) ? input.items : []
  const query = String(input.query || '')
  const limit = Math.max(1, Math.round(Number(input.limit) || 8))
  const useBm25 = input.useBm25 !== false
  const useVector = input.useVector !== false
  const k = Number.isFinite(input.k) ? input.k : 60
  const notes = []

  if (!items.length || !norm(query)) return { hits: [], backend: 'empty', notes: ['没有文档或空查询'] }

  const bm25 = useBm25 ? bm25Scores(buildBm25(items, { getText: input.getText }), query) : new Map()
  let vector = new Map()
  if (useVector) {
    if (input.vectorScores instanceof Map) {
      vector = input.vectorScores
    } else {
      vector = hashedVectorScores(items, query, { getText: input.getText, dim: Number(input.dim) || 256 })
      notes.push('向量路用 hashed-bigram 基准（没传 vectorScores）')
    }
  }

  const lists = []
  if (useBm25) lists.push(rankIds(bm25))
  if (useVector) lists.push(rankIds(vector))
  const backend = lists.length === 2 ? 'hybrid' : lists.length === 1 ? (useBm25 ? 'bm25' : 'vector') : 'empty'
  if (!lists.length) return { hits: [], backend: 'empty', notes: [...notes, '两路都关了'] }

  const fused = rrfFuse(lists, k)
  // 名次表（展示用）
  const bmRank = new Map(rankIds(bm25).map((id, i) => [id, i + 1]))
  const vecRank = new Map(rankIds(vector).map((id, i) => [id, i + 1]))

  const hits = [...fused.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([id, score]) => ({
      id,
      score,
      bm25: bm25.get(id) || 0,
      vector: vector.get(id) || 0,
      rankBm25: bmRank.get(id) || 0,
      rankVec: vecRank.get(id) || 0,
    }))
  return { hits, backend, notes }
}

// ── 级联融合（BM25 优先 + 向量补召回）──────────────────────────────────
//
// ★ 2026-12-01 实测发现：plain RRF 在两类查询上都是「两头不讨好」——
//   专名集 RRF 8（BM25 10）；语义集 RRF 8（向量 9）。RRF 只吃名次、把两路等权，
//   于是「BM25 对、向量错」和「向量对、BM25 错」的两种情形它都拉不平。
//
// 级联思路（复核建议的「BM25 优先 + 向量补召回」，实测有效）：
//   · 用 BM25 top1 的**字面覆盖度**当门：覆盖 ≥ 阈值 ⇒ 这查询字面能对上（专名/代号），
//     以 BM25 为主排序；否则（语义/口语改写，字面覆盖低）以向量为主排序。
//   · 主信号那些排完，再把另一路**没出现的**结果按它的分数补在后面（补召回）。
//   实测（10 语义 + 10 专名，阈值 0.35–0.5 结果一致）：级联 语义 9 / 专名 10，
//   两类都「最优或打平」；RRF 是 8/8。
//
// ★ 仍属**实验**：只在 2 个人造小集（各 10 条）上验过，阈值在 0.35–0.5 稳；
//   真实查询还没跑，所以开关仍默认关。

/** 查询的 bigram 有多大比例出现在 text 里（字面覆盖度，0~1）。 */
export function coverage(query, text) {
  const qg = [...new Set(bigrams(query))]
  if (!qg.length) return 0
  const dg = new Set(bigrams(text))
  let hit = 0
  for (const g of qg) if (dg.has(g)) hit += 1
  return hit / qg.length
}

/**
 * 级联融合检索：BM25 强字面覆盖 → BM25 为主；弱覆盖 → 向量为主；另一路补召回。
 * @param {object} input 同 searchHybrid，额外 coverageThreshold（默认 0.4）、dim
 * @returns {{hits, backend, route, notes}}
 */
export function searchCascade(input = {}) {
  const items = Array.isArray(input.items) ? input.items : []
  const query = String(input.query || '')
  const limit = Math.max(1, Math.round(Number(input.limit) || 8))
  const TH = Number.isFinite(input.coverageThreshold) ? input.coverageThreshold : 0.4
  const getText = typeof input.getText === 'function' ? input.getText : (it) => String(it?.text ?? it?.name ?? '')
  const notes = []
  if (!items.length || !norm(query)) return { hits: [], backend: 'empty', route: '', notes: ['没有文档或空查询'] }

  const bm25 = bm25Scores(buildBm25(items, { getText }), query)
  const vector = input.vectorScores instanceof Map
    ? input.vectorScores
    : hashedVectorScores(items, query, { getText, dim: Number(input.dim) || 256 })
  const bmRank = rankIds(bm25)
  const vecRank = rankIds(vector)

  const byId = new Map(items.map((it) => [String(it.id), it]))
  const topCov = bmRank.length ? coverage(query, getText(byId.get(bmRank[0]) || {})) : 0
  const route = topCov >= TH ? 'bm25' : 'vector'

  // 主信号在前，另一路补在后面（去重）
  const primary = route === 'bm25' ? bmRank : vecRank
  const secondary = route === 'bm25' ? vecRank : bmRank
  const seen = new Set()
  const order = []
  for (const id of primary) { if (!seen.has(id)) { seen.add(id); order.push(id) } }
  for (const id of secondary) { if (!seen.has(id)) { seen.add(id); order.push(id) } }

  const hits = order.slice(0, limit).map((id) => ({
    id,
    score: route === 'bm25' ? (bm25.get(id) || 0) : (vector.get(id) || 0),
    bm25: bm25.get(id) || 0,
    vector: vector.get(id) || 0,
    route,
  }))
  notes.push(`级联：BM25 top1 覆盖 ${topCov.toFixed(2)} ≥ ${TH} → 走 ${route}`)
  return { hits, backend: 'cascade', route, topCoverage: topCov, notes }
}

/**
 * 命中率：给定 10 条 {query, gold:期望命中的id}，跑一遍，看前 topN 里有没有 gold。
 * 专门给对照表用。
 * @returns {{ hits:number, total:number, rate:number, detail:Array }}
 */
export function evaluateHitRate(cases, opts = {}) {
  const topN = Math.max(1, Number(opts.topN) || 3)
  const detail = []
  let hit = 0
  for (const c of cases) {
    const r = searchHybrid({ ...opts, query: c.query })
    const topIds = r.hits.slice(0, topN).map((h) => h.id)
    const ok = topIds.includes(String(c.gold))
    if (ok) hit += 1
    detail.push({ query: c.query, gold: c.gold, top: topIds, hit: ok })
  }
  const total = cases.length
  return { hits: hit, total, rate: total ? hit / total : 0, detail }
}
