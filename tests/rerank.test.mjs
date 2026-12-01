// 精排（rerank）· 单测（2026-12-01 · 工单 D，P1 可关）
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { rerank, bigramCrossScore, loadOnnxReranker, RERANK_DEFAULTS } from '../lib/rerank.mjs'

const DOCS = [
  { id: 'x1', text: '今天天气不错' },
  { id: 'x2', text: '三体视频 BV1xx411c7mD 看完了' },
  { id: 'x3', text: '做饭教程' },
]

test('bigramCrossScore：越相关分越高，空查询 0', () => {
  assert.ok(bigramCrossScore('三体', '三体视频看完了') > bigramCrossScore('三体', '做饭教程'))
  assert.equal(bigramCrossScore('', '任意'), 0)
})

test('判据7：精排把相关文档排到前面（精排前后对照）', () => {
  // 粗排乱序进来：把相关的放最后
  const rough = [DOCS[0], DOCS[2], DOCS[1]]
  const before = rough[0].id // 粗排第一条是 x1（不相关）
  const r = rerank({ query: '三体 BV1xx411c7mD', docs: rough, getText: (d) => d.text, keep: 1 })
  assert.equal(r.hits.length, 1)
  assert.notEqual(before, r.hits[0].id, '精排第一条应该换了（不然等于没排）')
  assert.equal(r.hits[0].id, 'x2', '最相关的 x2 应排到第一')
  assert.equal(r.usedScorer, 'bigram-fallback')
})

test('精排只对前 recall 条工作，recall 截断生效', () => {
  const many = Array.from({ length: 30 }, (_, i) => ({ id: 'd' + i, text: i === 25 ? '目标词' : '噪声' }))
  // recall=20 时，第 25 条的「目标词」根本进不了精排视野 ⇒ 取不到它
  const r = rerank({ query: '目标词', docs: many, getText: (d) => d.text, recall: 20, keep: 3 })
  assert.ok(!r.hits.some((h) => h.id === 'd25'), 'recall=20 截断了 d25，不该出现')
  // recall 放到 30 就能取到
  const r2 = rerank({ query: '目标词', docs: many, getText: (d) => d.text, recall: 30, keep: 3 })
  assert.equal(r2.hits[0].id, 'd25', 'recall 放开后最相关的应排第一')
})

test('判据7：模型不在时 loadOnnxReranker 返回 ok:false（不抛，安静退化）', () => {
  const r = loadOnnxReranker({})
  assert.equal(r.ok, false)
  assert.match(r.reason, /不在本机|未接/)
})

test('默认参数：recall=20 / keep=3', () => {
  assert.equal(RERANK_DEFAULTS.recall, 20)
  assert.equal(RERANK_DEFAULTS.keep, 3)
})
