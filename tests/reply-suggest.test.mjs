// 回复建议 · 纯逻辑单测（2026-12-02 工单）
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  cleanSuggestions, buildSuggestContent, buildSuggestPrompt,
  GENERIC_OPENINGS, SUGGEST_MAX_TOKENS, SUGGEST_MAXLEN, SUGGEST_MAX,
} from '../lib/reply-suggest.mjs'

test('判据2：去编号/bullet/markdown，纯文本', () => {
  const raw = '1. 好呀\n2、**在忙吗**\n- `想你了`\n> 在干嘛'
  const r = cleanSuggestions(raw)
  assert.deepEqual(r, ['好呀', '在忙吗', '想你了', '在干嘛'])
  for (const s of r) assert.ok(!/[0-9][.、]|[*_`#>]/.test(s), '不该残留编号/markdown：' + s)
})

test('判据2：每条超长截断到 ≤12 字', () => {
  const r = cleanSuggestions('这是一条非常非常长的建议超过十二个字了肯定超')
  assert.equal(r.length, 1)
  assert.ok(r[0].length <= SUGGEST_MAXLEN, '应 ≤12：' + r[0].length)
})

test('去重 + 最多 5 条', () => {
  const raw = ['好呀', '好呀', '在吗', '在的', '晚安', '吃饭了吗', '再来一句'].join('\n')
  const r = cleanSuggestions(raw)
  assert.ok(r.length <= SUGGEST_MAX)
  assert.equal(new Set(r).size, r.length, '不该有重复')
})

test('判据7：AI 口吻/解释行丢掉', () => {
  const raw = ['我是鱼，不能替你回', '作为 AI 我觉得', '以下是一些建议：', '在忙吗'].join('\n')
  const r = cleanSuggestions(raw)
  assert.deepEqual(r, ['在忙吗'])
})

test('空输入 → 空数组', () => {
  assert.deepEqual(cleanSuggestions(''), [])
  assert.deepEqual(cleanSuggestions('\n  \n'), [])
})

test('判据6：max_tokens 常量 ≤160', () => {
  assert.ok(SUGGEST_MAX_TOKENS <= 160)
})

test('判据3：GENERIC_OPENINGS 至少 3 条通用开场', () => {
  assert.ok(Array.isArray(GENERIC_OPENINGS) || GENERIC_OPENINGS.length >= 3)
  assert.ok(GENERIC_OPENINGS.length >= 3)
})

test('buildSuggestContent：owner 的消息标「我」，其余「AI」；空→空串', () => {
  const msgs = [
    { userId: '1838601405', text: '你在吗' },
    { userId: '457310173', text: '在的，怎么啦' },
  ]
  const c = buildSuggestContent(msgs, { ownerQQ: '1838601405' })
  assert.match(c, /我：你在吗/)
  assert.match(c, /AI：在的/)
  assert.equal(buildSuggestContent([], {}), '')
})

test('buildSuggestContent：只取最近 limit 条', () => {
  const msgs = Array.from({ length: 20 }, (_, i) => ({ userId: 'x', text: 'm' + i }))
  const c = buildSuggestContent(msgs, { ownerQQ: 'o', limit: 5 })
  assert.equal(c.split('\n').length, 5)
  assert.match(c, /m19$/)
})

test('buildSuggestPrompt：把 {content} 填进去，且是独立提示词（含规则）', () => {
  const p = buildSuggestPrompt('我：你在吗\nAI：在的')
  assert.match(p, /<content>\n我：你在吗\nAI：在的\n<\/content>/)
  assert.match(p, /扮演【用户】/)
  assert.match(p, /每行一条/)
})

// ── 决策核心 suggestReplies（判据 3/5/6/7）──────────────────────
import { suggestReplies } from '../lib/reply-suggest.mjs'

test('判据5：开关关 → ok:false 且零调用', async () => {
  let called = false
  const r = await suggestReplies({ recent: [{ userId: 'o', text: 'x' }], ownerQQ: 'o', enabled: false, callModel: () => { called = true; return { ok: true, text: 'a' } } })
  assert.equal(r.ok, false); assert.equal(r.reason, 'disabled'); assert.equal(called, false)
})

test('判据3：空历史 → 通用开场，不调模型', async () => {
  let called = false
  const r = await suggestReplies({ recent: [], ownerQQ: 'o', enabled: true, callModel: () => { called = true; return { ok: true, text: 'a' } } })
  assert.equal(r.ok, true); assert.equal(r.generic, true); assert.ok(r.suggestions.length >= 3); assert.equal(called, false)
})

test('正常：调模型 → 清洗后返回（去编号/≤12/≤5）', async () => {
  const r = await suggestReplies({ recent: [{ userId: 'o', text: '在吗' }], ownerQQ: 'o', enabled: true, callModel: async () => ({ ok: true, text: '1. 在的\n2. 怎么了\n3. 有事吗' }) })
  assert.equal(r.ok, true); assert.deepEqual(r.suggestions, ['在的', '怎么了', '有事吗'])
})

test('失败/超时 → ok:false（前端静默收起）', async () => {
  const r = await suggestReplies({ recent: [{ userId: 'o', text: '在吗' }], ownerQQ: 'o', enabled: true, callModel: async () => ({ ok: false, reason: 'timeout' }) })
  assert.equal(r.ok, false); assert.equal(r.reason, 'timeout')
})

test('模型只回 AI 口吻 → 清洗后空 → ok:false empty', async () => {
  const r = await suggestReplies({ recent: [{ userId: 'o', text: '在吗' }], ownerQQ: 'o', enabled: true, callModel: async () => ({ ok: true, text: '作为 AI 我不能' }) })
  assert.equal(r.ok, false); assert.equal(r.reason, 'empty')
})
