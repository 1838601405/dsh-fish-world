// 混合检索接入知识库：开关关 = 线性（现状逐字一致）；开关开 = RRF。
// 判据 4 / 判据 1 的接入侧证据（纯模块的打分已在 hybrid-retrieval.test.mjs）。
import test from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULTS, buildIndex, createEmbedder, normalizeConfig, search } from '../lib/kb-vector.mjs'

const ITEMS = [
  { id: 'poke', type: 'rule', name: '被戳就戳回去', aliases: ['戳一戳', 'poke'], meaning: '别人戳我一两下就戳回去', usage: '收到戳一戳时', avoid: '别连戳带打' },
  { id: 'claude', type: 'meme', name: '克劳德 Claude', aliases: ['克劳德', '黄头发'], meaning: '群里黄橙发的鱼是 Claude', usage: '认同人图', avoid: '别把黄发的认成我' },
  { id: 'kfc', type: 'meme', name: 'v我50 疯狂星期四', aliases: ['v我50', '疯狂星期四'], meaning: '肯德基疯狂星期四促销梗', usage: '周四玩梗', avoid: '别真跟人要钱' },
]

// 假 embedder：embedding = [字符数, 首字码]，dim 2，纯确定性、不出网。
async function makeEmbedderAndIndex() {
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body)
    const rows = body.input.map((text, index) => ({ index, embedding: [String(text).length, String(text).charCodeAt(0) || 0] }))
    return { ok: true, status: 200, json: async () => ({ data: rows }) }
  }
  const { config } = normalizeConfig({ enabled: true, mode: 'openai', baseUrl: 'http://127.0.0.1:9/v1', model: 'stub' })
  const embedder = await createEmbedder(config, { fetchImpl })
  const index = await buildIndex(ITEMS, embedder)
  return { embedder, index }
}

test('判据4：hybridRetrieval 关 → 每条的 score 就是线性加权（现状逐字一致）', async () => {
  const { embedder, index } = await makeEmbedderAndIndex()
  const cfg = { ...DEFAULTS, hybridRetrieval: false }
  const r = await search('疯狂星期四', { items: ITEMS, index, embedder, config: cfg })
  assert.equal(r.backend, 'hybrid', '有向量该是 hybrid 后端')
  const wL = DEFAULTS.weightLexical
  const wV = DEFAULTS.weightVector
  for (const h of r.hits) {
    const linear = wL * h.lexical + wV * h.vector
    assert.ok(Math.abs(h.score - linear) < 2e-3, `关着时 score 应≈线性 ${linear.toFixed(4)}，实际 ${h.score}（id=${h.id}）`)
  }
})

test('开 hybridRetrieval → 走级联（带 route，score 是主路绝对/余弦，不再等于线性加权）', async () => {
  const { embedder, index } = await makeEmbedderAndIndex()
  const on = await search('疯狂星期四', { items: ITEMS, index, embedder, config: { ...DEFAULTS, hybridRetrieval: true, hybridCoverageThreshold: 0.4 } })
  assert.ok(on.hits.length > 0)
  // 每条打上 route，且只能是 bm25 / vector
  for (const h of on.hits) assert.ok(h.route === 'bm25' || h.route === 'vector', `route 非法：${h.route}`)
  // 同一查询里 route 一致（门控是全查询级决定）
  const routes = new Set(on.hits.map((h) => h.route))
  assert.equal(routes.size, 1, '同一次查询的 route 应一致')
  // score 不再是线性加权（关着时是 wL*lex+wV*vec）
  const wL = DEFAULTS.weightLexical
  const wV = DEFAULTS.weightVector
  const both = on.hits.find((h) => h.lexical > 0 && h.vector > 0)
  if (both) assert.ok(Math.abs(both.score - (wL * both.lexical + wV * both.vector)) > 1e-3, '开着时不该还是线性分')
})

test('级联门控：字面覆盖高走 bm25、低走向量（用 coverage 直接验）', async () => {
  // 直接验 route 决策：专名式查询覆盖高 → bm25；语义式覆盖低 → vector
  const { coverage } = await import('../lib/hybrid-retrieval.mjs')
  assert.ok(coverage('疯狂星期四', 'v我50 疯狂星期四') >= 0.4, '专名式该够覆盖阈值')
  assert.ok(coverage('周四想整点便宜的吃的', 'v我50 疯狂星期四') < 0.4, '语义式该低于阈值')
})

test('开关关：同一查询两次结果逐字相同（确定性，无隐藏状态）', async () => {
  const { embedder, index } = await makeEmbedderAndIndex()
  const cfg = { ...DEFAULTS, hybridRetrieval: false }
  const a = await search('克劳德', { items: ITEMS, index, embedder, config: cfg })
  const b = await search('克劳德', { items: ITEMS, index, embedder, config: cfg })
  assert.deepEqual(a.hits.map((h) => [h.id, h.score]), b.hits.map((h) => [h.id, h.score]))
})
