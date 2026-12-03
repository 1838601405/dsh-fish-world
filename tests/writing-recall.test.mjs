// 写作入口召回 · 能红的测试（2026-12-03 · 工单「DeepSeek替代本地小模型」P1）
//
// 判据：
//   ① 写作主题检索 → 只挑写作类（craft-*）排成一段
//   ② 角色/外观等非写作条目不许混进写作参考
//   ③ 没命中 / 开关关 / 检索失败 → 空串（写作 prompt 逐字不变）
//   ④ 隐私：记忆/私密条目不许进
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { formatWritingRecall, isWritingItem, createWritingRecall, WRITING_QUERY_FALLBACK } from '../lib/writing-recall.mjs'

const CRAFT = (id, name, meaning) => ({ id, name, text: `${name}：${meaning}`, item: { id, name, meaning, category: 'knowledge' } })
const HITS = [
  CRAFT('craft-nonlinear', '非线性叙事', '本事与叙事时序分离是乱序的保险栓'),
  CRAFT('craft-rhythm', '短句节奏', '长短句交替，别每句一样长'),
  { id: 'kb:claude-yellow-fish', name: '克劳德', text: '克劳德：群里的黄鱼', item: { id: 'claude-yellow-fish', name: '克劳德', meaning: '群里的黄鱼', category: 'knowledge' } },
]

test('判据1：写作主题 → 排出写作参考段（含 craft 条目）', () => {
  const out = formatWritingRecall(HITS, { limit: 3 })
  assert.ok(out.includes('【写作参考】'))
  assert.ok(out.includes('非线性叙事'))
  assert.ok(out.includes('短句节奏'))
})

test('判据2：非写作条目（角色「克劳德」）不许混进写作参考', () => {
  const out = formatWritingRecall(HITS, { limit: 3 })
  assert.ok(!out.includes('克劳德'), '角色条目不该进写作 prompt：' + out)
})

test('判据2b：isWritingItem 认 craft-* 和写作词，不认角色', () => {
  assert.equal(isWritingItem(CRAFT('craft-x', '某写作技巧', '伏笔')), true)
  assert.equal(isWritingItem({ id: 'kb:craft-y', name: '节奏' }), true)
  assert.equal(isWritingItem({ id: 'claude-yellow-fish', name: '克劳德', item: { name: '克劳德', meaning: '群里的黄鱼' } }), false)
})

test('判据3：没命中 → 空串', () => {
  assert.equal(formatWritingRecall([], { limit: 3 }), '')
  assert.equal(formatWritingRecall([{ id: 'x', name: '无关', item: { name: '无关', meaning: '天气' } }]), '')
})

test('判据3b：开关关 → 不检索（零调用）', async () => {
  let calls = 0
  const recall = createWritingRecall({ search: async () => { calls += 1; return { ok: true, hits: HITS } }, enabled: () => false })
  assert.equal(await recall('写日记'), '')
  assert.equal(calls, 0)
})

test('判据3c：检索失败 → 空串（不崩）', async () => {
  const recall = createWritingRecall({ search: async () => { throw new Error('boom') } })
  assert.equal(await recall('写日记'), '')
  const recall2 = createWritingRecall({ search: async () => ({ ok: false }) })
  assert.equal(await recall2('写日记'), '')
})

test('判据3d：没给主题 → 用兜底写作词检索', async () => {
  let seenQuery = ''
  const recall = createWritingRecall({ search: async (q) => { seenQuery = q; return { ok: true, hits: HITS } } })
  await recall('')
  assert.equal(seenQuery, WRITING_QUERY_FALLBACK)
})

test('判据4：记忆/私密条目不许进写作参考', () => {
  const withSecret = [
    ...HITS,
    { id: 'm:1', name: '主人隐私', text: '主人住址在…', item: { id: 'm:1', name: '主人隐私', meaning: '住址', category: 'memory' } },
  ]
  const out = formatWritingRecall(withSecret, { limit: 5 })
  assert.ok(!out.includes('住址'), '记忆条目不许进：' + out)
})

test('判据1b：预算——最多 limit 条', () => {
  const many = []
  for (let i = 0; i < 8; i += 1) many.push(CRAFT('craft-' + i, '写作技巧' + i, '技巧'))
  const out = formatWritingRecall(many, { limit: 2 })
  assert.equal(out.split('\n').length, 3, '标题 + 2 条 = 3 行')
})
