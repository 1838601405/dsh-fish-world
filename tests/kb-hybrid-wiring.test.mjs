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

test('开 hybridRetrieval → score 变成 RRF（不再等于线性加权）', async () => {
  const { embedder, index } = await makeEmbedderAndIndex()
  const off = await search('疯狂星期四', { items: ITEMS, index, embedder, config: { ...DEFAULTS, hybridRetrieval: false } })
  const on = await search('疯狂星期四', { items: ITEMS, index, embedder, config: { ...DEFAULTS, hybridRetrieval: true, rrfK: 60 } })
  // 至少有一条命中，两路都有分（lexical>0 且 vector>0），它的 score 该偏离线性
  const wL = DEFAULTS.weightLexical
  const wV = DEFAULTS.weightVector
  const both = on.hits.find((h) => h.lexical > 0 && h.vector > 0)
  assert.ok(both, '应有 lexical 和 vector 都命中的条目')
  const linear = wL * both.lexical + wV * both.vector
  assert.ok(Math.abs(both.score - linear) > 2e-3, `开着时 score 应是 RRF，不该还等于线性 ${linear.toFixed(4)}（实际 ${both.score}）`)
  // RRF 分是若干 1/(k+rank) 之和，量级在 0.0x —— 不该等于线性 [0,1] 那条
  assert.ok(off.hits.length > 0 && on.hits.length > 0)
})

test('开关关：同一查询两次结果逐字相同（确定性，无隐藏状态）', async () => {
  const { embedder, index } = await makeEmbedderAndIndex()
  const cfg = { ...DEFAULTS, hybridRetrieval: false }
  const a = await search('克劳德', { items: ITEMS, index, embedder, config: cfg })
  const b = await search('克劳德', { items: ITEMS, index, embedder, config: cfg })
  assert.deepEqual(a.hits.map((h) => [h.id, h.score]), b.hits.map((h) => [h.id, h.score]))
})
