// 记忆精排组装 · 能红的测试（2026-12-03 · 工单「DeepSeek替代本地小模型」P1 判据）
//
// 判据：
//   ① 知识类被精排、记忆类不参与精排但也不丢
//   ② 没召回 / 全记忆类 / 精排失败 → 退回原样排版，行为不变
//   ③ 隐私：记忆条目的 id/正文不出现在发云的 prompt 里
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { rerankMemoryBrief } from '../lib/memory-rerank.mjs'

const KB_A = { id: 'kb:a', category: 'knowledge', text: '怎么写具体：用动作替形容词' }
const KB_B = { id: 'kb:b', category: 'knowledge', text: '短句节奏：长短交替' }
const KB_C = { id: 'kb:c', category: 'knowledge', text: '别升华：段尾不总结' }
const MEM = { id: 'm:1', category: 'event', text: '主人喜欢吃烤串', person: '1838601405' }

const CAND = { query: '写日记怎么写得具体', audience: { kind: 'private', person: '1838601405' }, picked: [KB_A, KB_B, KB_C, MEM], hint: '' }

test('判据1：知识类被精排、记忆类不参与但保留', async () => {
  let prompt = ''
  const got = await rerankMemoryBrief({
    candidates: CAND,
    chat: async (m) => { prompt = m[0].content; return '{"keep":["kb:a","kb:b"]}' },
    limit: 6,
  })
  assert.equal(got.used, 'llm')
  const ids = got.picked.map((e) => e.id)
  assert.ok(ids.includes('kb:a') && ids.includes('kb:b'), '精排选中的知识类要在')
  assert.ok(ids.includes('m:1'), '记忆类不能因为开了精排就丢')
  assert.ok(!ids.includes('kb:c'), '没被选中的知识类应该让位')
})

test('判据2：没召回 → 退回，不去调模型', async () => {
  let calls = 0
  const got = await rerankMemoryBrief({
    candidates: { picked: [], hint: '', query: '' },
    chat: async () => { calls += 1; return '{"keep":[]}' },
  })
  assert.equal(calls, 0)
  assert.equal(got.used, 'fallback')
})

test('判据2b：全是记忆类（没知识可精排）→ 不调模型、原样排版', async () => {
  let calls = 0
  const got = await rerankMemoryBrief({
    candidates: { query: 'q', picked: [MEM], hint: '' },
    chat: async () => { calls += 1; return '{"keep":[]}' },
  })
  assert.equal(calls, 0, '没有知识类候选就不该调模型')
  assert.equal(got.used, 'fallback')
  assert.ok(got.text.includes('烤串'), '记忆条目要还在简报里')
})

test('判据2c：精排失败（chat 抛错）→ 退回原样排版，不丢条目', async () => {
  const got = await rerankMemoryBrief({
    candidates: CAND,
    chat: async () => { throw new Error('boom') },
    limit: 6,
  })
  assert.equal(got.used, 'fallback')
  assert.ok(got.picked.length >= 1)
})

test('判据3：记忆条目正文不进发云 prompt', async () => {
  let prompt = ''
  await rerankMemoryBrief({
    candidates: CAND,
    chat: async (m) => { prompt = m[0].content; return '{"keep":["kb:a"]}' },
  })
  assert.ok(!prompt.includes('烤串'), '记忆类正文（吃烤串）不许出现在发云的 prompt 里')
  assert.ok(!prompt.includes('m:1'), '记忆类 id 不许出现在发云的 prompt 里')
})

test('判据1b：精排后总数受 limit 约束', async () => {
  const many = []
  for (let i = 0; i < 8; i += 1) many.push({ id: 'kb:' + i, category: 'knowledge', text: '知识' + i })
  const got = await rerankMemoryBrief({
    candidates: { query: 'q', picked: many, hint: '' },
    chat: async () => '{"keep":["kb:0","kb:1","kb:2"]}',
    limit: 3,
  })
  assert.ok(got.picked.length <= 3)
})
