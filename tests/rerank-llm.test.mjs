// DeepSeek chat 精排 · 能红的测试（2026-12-03 · 工单「DeepSeek替代本地小模型」P1 判据 1/2）
//
// 判据：
//   ① 正常：llmRerank 按模型给的顺序选对 id
//   ② 失败/超时/乱码 → null（调用方退回 bigram 兜底，不崩）
//   ③ 隐私（硬）：候选里 category=memory 的条目不进 prompt（塞进去就红）
//   ④ 全部候选都不可发云 → 不调 chat（0 次）
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { llmRerank, isCloudSafeDoc } from '../lib/rerank.mjs'

const DOCS = [
  { id: 'k1', category: 'knowledge', name: '怎么写具体场面', meaning: '用动作和细节代替形容词' },
  { id: 'k2', category: 'knowledge', name: '短句节奏', meaning: '长短句交替' },
  { id: 'mem1', category: 'memory', name: '群友张三是程序员', meaning: '私聊记忆，绝不能发云' },
  { id: 'k3', category: 'knowledge', name: '别升华', meaning: '不要在段尾总结' },
]

// ── 判据①：正常选 id ────────────────────────────────────────

test('判据1：模型回 keep → 按顺序选对 id', async () => {
  let seenPrompt = ''
  const got = await llmRerank({
    query: '写日记怎么写得具体',
    docs: DOCS,
    chat: async (messages) => {
      seenPrompt = messages[0].content
      return '{"keep":["k3","k1"]}'
    },
    limit: 4,
  })
  assert.ok(got, '正常路径不该返回 null')
  assert.equal(got.usedScorer, 'llm')
  assert.deepEqual(got.hits.map((d) => d.id), ['k3', 'k1'], '要按模型给的顺序')
  assert.ok(seenPrompt.includes('k1'), 'prompt 里应有知识库候选')
})

test('判据1b：模型瞎编的 id 丢掉，只认候选里真有的', async () => {
  const got = await llmRerank({
    query: '写日记',
    docs: DOCS,
    chat: async () => '{"keep":["不存在","k1"]}',
    limit: 4,
  })
  assert.deepEqual(got.hits.map((d) => d.id), ['k1'])
})

test('判据1c：返回带解释的 JSON 也能取（模型多说了话）', async () => {
  const got = await llmRerank({
    query: '写日记',
    docs: DOCS,
    chat: async () => '好的，结果如下：\n{"keep":["k2"]}\n以上。',
    limit: 4,
  })
  assert.deepEqual(got.hits.map((d) => d.id), ['k2'])
})

// ── 判据②：失败路径返回 null ────────────────────────────────

test('判据2：chat 抛错 → null（退回兜底）', async () => {
  const got = await llmRerank({ query: '写日记', docs: DOCS, chat: async () => { throw new Error('boom') }, limit: 4 })
  assert.equal(got, null)
})

test('判据2b：模型回乱码（无 JSON）→ null', async () => {
  const got = await llmRerank({ query: '写日记', docs: DOCS, chat: async () => '我不知道该选哪个', limit: 4 })
  assert.equal(got, null)
})

test('判据2c：超时 → null（不卡住调用方）', async () => {
  const got = await llmRerank({
    query: '写日记',
    docs: DOCS,
    chat: () => new Promise((resolve) => setTimeout(() => resolve('{"keep":["k1"]}'), 500)),
    limit: 4,
    timeoutMs: 60,
  })
  assert.equal(got, null)
})

test('判据2d：没给 chat（精排没接线）→ null', async () => {
  assert.equal(await llmRerank({ query: '写日记', docs: DOCS }), null)
})

// ── 判据③：隐私（硬）──────────────────────────────────────

test('判据3：category=memory 的候选绝不进 prompt（塞进去就红）', async () => {
  let seenPrompt = ''
  const got = await llmRerank({
    query: '写日记',
    docs: DOCS,
    chat: async (messages) => {
      seenPrompt = messages[0].content
      return '{"keep":["k1"]}'
    },
    limit: 4,
  })
  assert.ok(got)
  assert.ok(!seenPrompt.includes('mem1'), '记忆条目 id 不许出现在发云的 prompt 里')
  assert.ok(!seenPrompt.includes('群友张三是程序员'), '记忆正文不许出现在发云的 prompt 里')
  assert.ok(!got.hits.some((d) => d.id === 'mem1'), '记忆条目也不许被选进结果')
})

test('判据3b：isCloudSafeDoc 分类正确', () => {
  assert.equal(isCloudSafeDoc({ category: 'knowledge' }), true)
  assert.equal(isCloudSafeDoc({ category: 'craft' }), true)
  assert.equal(isCloudSafeDoc({ category: 'memory' }), false)
  assert.equal(isCloudSafeDoc({ category: 'private' }), false)
  assert.equal(isCloudSafeDoc({ category: '记忆' }), false)
  assert.equal(isCloudSafeDoc({ name: '没标类' }), false, '没标类的默认不发云（宁严勿漏）')
  assert.equal(isCloudSafeDoc({ name: '公开', publicTopic: true }), true)
})

test('判据3c：redact 钩子会被用到（脱敏后才发）', async () => {
  let seen = ''
  await llmRerank({
    query: 'q',
    docs: [{ id: 'k1', category: 'knowledge', name: '电话13800000000' }],
    chat: async (m) => { seen = m[0].content; return '{"keep":["k1"]}' },
    redact: (s) => s.replace(/\d{8,}/g, '[号码]'),
    limit: 4,
  })
  assert.ok(seen.includes('[号码]'), 'redact 要生效')
  assert.ok(!seen.includes('13800000000'), '原号码不许发云')
})

// ── 判据④：全不可发云 → 不调 chat ──────────────────────────

test('判据4：候选全是记忆/私密 → 0 次 chat 调用', async () => {
  let calls = 0
  const got = await llmRerank({
    query: '写日记',
    docs: [{ id: 'mem1', category: 'memory', name: '私密' }, { id: 'mem2', category: 'private', name: '私密2' }],
    chat: async () => { calls += 1; return '{"keep":[]}' },
  })
  assert.equal(got, null)
  assert.equal(calls, 0, '没有可发云的候选就不该调模型')
})
