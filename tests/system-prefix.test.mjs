// system prompt 固定前缀检查 · 单测（2026-12-02 工单：推理侧两条检查 之二）
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkFixedPrefix, GOOD_FIXTURE, BAD_FIXTURE } from '../tools/system-prefix-check.mjs'

test('判据2：正常 system prompt（固定人设）→ 绿', () => {
  const r = checkFixedPrefix(GOOD_FIXTURE)
  assert.equal(r.ok, true, JSON.stringify(r.hits))
})

test('判据2 --neg：开头插时间戳 → 红', () => {
  const r = checkFixedPrefix(BAD_FIXTURE)
  assert.equal(r.ok, false)
  assert.ok(r.hits.some((h) => /时间戳/.test(h.name)), JSON.stringify(r.hits))
})

test('动态标记：UUID / chatKey / unix毫秒 都能检出', () => {
  assert.equal(checkFixedPrefix('前缀 abc 4f4ba27e-532e-4b22-a255-5330de3465b7').ok, false)
  assert.equal(checkFixedPrefix('当前对话 private:1838601405 你是…').ok, false)
  assert.equal(checkFixedPrefix('t=1796176250581 你是…').ok, false)
})

test('边界：动态字段在 prefixChars 之后 → 放行（允许出现在后半段）', () => {
  const text = 'X'.repeat(500) + ' 2026-12-02 10:00:00 private:1'
  const r = checkFixedPrefix(text, { prefixChars: 400 })
  assert.equal(r.ok, true) // 前 400 字符干净
})

test('空输入 → 绿（没内容就没动态标记）', () => {
  assert.equal(checkFixedPrefix('').ok, true)
})
