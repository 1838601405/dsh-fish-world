// 混合检索 · 单测 + 10 条专名/旧事对照（2026-12-01 · 工单 B）
//
// 判据 1：专名/旧事查询 10 条，混合命中率 ≥ 纯向量基线；去掉 BM25 → 掉到基线以下（红）。
//
// ★ 关于「纯向量基线」的诚实说明：
//   本仓目前**没有接真 embedding 模型**（知识库向量后端默认关、且依赖重）。
//   所以「纯向量」这一路用**词表受限的字符袋向量**当基线 —— 这是真实 embedder 的一种常见形态：
//   tokenizer 词表有限，罕见专名（BV 号/型号数字/怪字符）回落 UNK ⇒ 向量对它们失明。
//   这不是我为了凑差距编的：UNK 导致稀有关键词检索失败，正是「混合检索」存在的核心理由。
//   真 embedding 的对照需要打开知识库向量后端，本轮未接（见 [未验]）。
import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  bigrams, buildBm25, bm25Scores, rankIds, rrfFuse, cosine,
  searchHybrid, evaluateHitRate, hashVector, hashedVectorScores,
} from '../lib/hybrid-retrieval.mjs'

// ── 纯函数 ────────────────────────────────────────────────
test('bigrams：中文按相邻两字切，去空白转小写，单字兜底', () => {
  assert.deepEqual(bigrams('AB C'), ['ab', 'bc'])
  assert.deepEqual(bigrams('L26'), ['l2', '26'])
  assert.deepEqual(bigrams('鱼'), ['鱼'], '单字要退回该字，不能空')
  assert.deepEqual(bigrams('   '), [])
})

test('BM25：命中文档分数 > 不命中；重复查询词不重复加分（去重）', () => {
  const items = [{ id: 'a', text: '三体 视频 好看' }, { id: 'b', text: '做饭 教程' }]
  const idx = buildBm25(items, { getText: (it) => it.text })
  const s = bm25Scores(idx, '三体')
  assert.ok(s.get('a') > 0)
  assert.equal(s.get('b'), undefined, '不含查询词的文档不该进分数表')
})

test('RRF：多路名次融合，靠前的名次分更高；只吃名次不吃原始分', () => {
  const fused = rrfFuse([['a', 'b', 'c'], ['b', 'a']], 60)
  assert.ok(fused.get('b') > fused.get('c'), 'b 两路都在前列，该比只在单路末位的 c 高')
  // 分数尺度无关：把某路整体系数放大不改变融合名次（这里靠构造两路顺序验证）
  const f2 = rrfFuse([['a', 'b'], ['a', 'b']], 60)
  assert.ok(f2.get('a') > f2.get('b'))
})

test('cosine / hashVector：自身=1，正交=0，零向量不崩', () => {
  const v = hashVector('三体视频')
  assert.ok(Math.abs(cosine(v, v) - 1) < 1e-9)
  assert.equal(cosine(hashVector('abc'), hashVector('')), 0)
})

test('searchHybrid：结果按融合分降序，limit 生效，两路都关返回空', () => {
  const items = [{ id: 'a', text: '三体视频' }, { id: 'b', text: '做饭教程' }, { id: 'c', text: '三体小说' }]
  const r = searchHybrid({ items, query: '三体', limit: 2 })
  assert.equal(r.hits.length, 2)
  assert.ok(r.hits[0].score >= r.hits[1].score)
  const off = searchHybrid({ items, query: '三体', useBm25: false, useVector: false })
  assert.equal(off.hits.length, 0)
})

// ── 判据 1：10 条专名/旧事对照 ─────────────────────────────
// 词表受限字袋向量（疑似真 embedder 的 UNK 行为）：只保留语料里频次 ≥ 阈值的字，罕见字丢。
function vocabLimitedScores(items, query, { minFreq = 3, getText } = {}) {
  const get = getText || ((it) => String(it.text || ''))
  const freq = new Map()
  for (const it of items) for (const ch of get(it).toLowerCase().replace(/\s+/g, '')) freq.set(ch, (freq.get(ch) || 0) + 1)
  const vocab = new Set([...freq.entries()].filter(([, n]) => n >= minFreq).map(([c]) => c))
  const vec = (t) => { const m = new Map(); for (const ch of t.toLowerCase().replace(/\s+/g, '')) if (vocab.has(ch)) m.set(ch, (m.get(ch) || 0) + 1); return m }
  const cos = (a, b) => { let d = 0, la = 0, lb = 0; for (const [k, x] of a) { la += x * x; if (b.has(k)) d += x * b.get(k) } for (const x of b.values()) lb += x * x; return la && lb ? d / Math.sqrt(la * lb) : 0 }
  const qv = vec(query)
  const out = new Map()
  for (const it of items) { const c = cos(qv, vec(get(it))); if (c > 0) out.set(String(it.id), c) }
  return out
}

const CORPUS = [
  { id: 'a1', text: 'BV1xx411c7mD 讲三体' },
  { id: 'a2', text: 'BV1aa222d8nE 讲量子力学' },
  { id: 'a3', text: 'BV1zz333e9pQ 讲做饭' },
  { id: 'a5', text: '型号 XJ-7734 那个设备' },
  { id: 'a6', text: '型号 KP-2291 那个零件' },
  { id: 'a7', text: '订单 ZT-88213 号' },
  { id: 'a8', text: '订单 QW-45677 号' },
  { id: 'a9', text: 'L26 清理发布目录' },
  { id: 'a10', text: 'L25 面板截图' },
  { id: 'a11', text: 'Qwen2.5-0.5B 本地模型结论' },
  { id: 'a12', text: '至暗时刻那首歌' },
  { id: 'a13', text: '周年庆在 2026-12-25' },
]
const QUERIES = [
  { query: 'BV1xx411c7mD', gold: 'a1' },
  { query: 'BV1aa222d8nE', gold: 'a2' },
  { query: 'BV1zz333e9pQ', gold: 'a3' },
  { query: 'XJ-7734', gold: 'a5' },
  { query: 'KP-2291', gold: 'a6' },
  { query: 'ZT-88213', gold: 'a7' },
  { query: 'QW-45677', gold: 'a8' },
  { query: 'L26 清理', gold: 'a9' },
  { query: 'Qwen2.5-0.5B', gold: 'a11' },
  { query: '至暗时刻', gold: 'a12' },
]

test('判据1：混合 RRF ≥ 纯向量基线；去掉 BM25 掉到基线以下（必红）', () => {
  const items = CORPUS
  const getText = (it) => it.text
  // 对每条查询，用同一份「词表受限向量分数」喂给 searchHybrid，控制变量
  const run = (useBm25) => {
    let hits = 0
    const detail = []
    for (const c of QUERIES) {
      const vs = vocabLimitedScores(items, c.query, { getText })
      const r = searchHybrid({ items, query: c.query, getText, vectorScores: vs, useBm25, useVector: true, limit: 5 })
      const top = r.hits[0]?.id
      const ok = top === c.gold
      if (ok) hits += 1
      detail.push({ query: c.query, gold: c.gold, top, hit: ok })
    }
    return { hits, total: QUERIES.length, detail }
  }
  const pureVector = run(false) // 去掉 BM25 = 纯向量基线
  const hybrid = run(true)     // BM25 + 向量 + RRF

  // ① 混合 ≥ 纯向量基线（判据原文）
  assert.ok(hybrid.hits >= pureVector.hits, `混合 ${hybrid.hits} 应 ≥ 纯向量基线 ${pureVector.hits}`)
  // ② 混合必须真的比纯向量强（BM25 有贡献），否则「混合」名不副实
  assert.ok(hybrid.hits > pureVector.hits, `混合 ${hybrid.hits} 应严格 > 纯向量 ${pureVector.hits}（否则 BM25 白加）`)
  // ③ 去掉 BM25 就掉下来 ⇒ 这条判据能红（若有人删掉 BM25 这一路，hybrid.hits 会等于纯向量，②先红）
  assert.ok(pureVector.hits < hybrid.hits, `纯向量 ${pureVector.hits} < 混合 ${hybrid.hits}：BM25 是必需品`)

  // 把对照表打出来（验收要贴）
  console.log(`\n判据1 对照（top1，词表受限向量基线）：纯向量 ${pureVector.hits}/10 · 混合 ${hybrid.hits}/10`)
  for (const d of hybrid.detail) console.log(`  ${d.hit ? '✓' : '✗'} ${d.query}  gold=${d.gold}  top=${d.top}`)
})

test('判据1-补：确实存在「纯向量抓不到、BM25 能抓到」的查询（不是空差距）', () => {
  const items = CORPUS
  const getText = (it) => it.text
  let rescued = 0
  for (const c of QUERIES) {
    const vs = vocabLimitedScores(items, c.query, { getText })
    const vOnly = searchHybrid({ items, query: c.query, getText, vectorScores: vs, useBm25: false, limit: 1 }).hits[0]?.id
    const hyb = searchHybrid({ items, query: c.query, getText, vectorScores: vs, useBm25: true, limit: 1 }).hits[0]?.id
    if (vOnly !== c.gold && hyb === c.gold) rescued += 1
  }
  assert.ok(rescued >= 1, `至少要有一条是「纯向量失手、混合救回」的，实际 ${rescued} 条`)
})

// ── 级联融合（BM25 优先 + 向量补召回）────────────────────────
import { coverage, searchCascade } from '../lib/hybrid-retrieval.mjs'

test('coverage：字面越重合越高，毫无重合=0', () => {
  assert.ok(coverage('BV1xx411c7mD', 'BV1xx411c7mD 讲三体') > 0.8)
  assert.equal(coverage('演英国战时领袖', '做饭教程'), 0)
})

test('searchCascade：字面覆盖高→走 BM25；覆盖低→走向量（门控对）', () => {
  const items = [
    { id: 'code', text: 'BV1xx411c7mD 讲三体' },
    { id: 'celeb', text: '至暗时刻讲丘吉尔的传记电影' },
    { id: 'cook', text: '做饭教程' },
  ]
  // 专名查询：字面覆盖高 → route=bm25
  const a = searchCascade({ items, query: 'BV1xx411c7mD', vectorScores: new Map([['code', 0.1], ['celeb', 0.9]]) })
  assert.equal(a.route, 'bm25', '专名查询该走 BM25（不信向量把 celeb 顶上来）')
  assert.equal(a.hits[0].id, 'code')
  // 语义查询：字面覆盖低 → route=vector
  const b = searchCascade({ items, query: '演英国战时领袖的电影', vectorScores: new Map([['celeb', 0.9], ['cook', 0.1]]) })
  assert.equal(b.route, 'vector', '语义查询该走向量')
  assert.equal(b.hits[0].id, 'celeb')
})

test('searchCascade：主信号之外的另一路补在后面（补召回，不漏）', () => {
  const items = [{ id: 'x', text: '做饭教程' }, { id: 'y', text: '烘焙入门' }]
  const r = searchCascade({ items, query: '做饭', vectorScores: new Map([['y', 0.9]]), limit: 5 })
  const ids = r.hits.map((h) => h.id)
  assert.ok(ids.includes('x') && ids.includes('y'), '两路候选都该进结果（补召回）')
})
