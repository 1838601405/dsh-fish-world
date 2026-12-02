// 单轮工具调用上限 + 引用回查 · 单测（2026-12-02 手册三缺口，纯逻辑层）
import test from 'node:test'
import assert from 'node:assert/strict'
import { createTurnBudget } from '../lib/turn-budget.mjs'
import { checkCitations, extractClaims } from '../lib/citation-check.mjs'

test('限流：单轮预算耗尽后拒绝，reset 复位', () => {
  const b = createTurnBudget(3)
  assert.equal(b.tryConsume(), true)
  assert.equal(b.tryConsume(), true)
  assert.equal(b.tryConsume(), true)
  assert.equal(b.tryConsume(), false) // 第 4 次超
  assert.equal(b.used, 3)
  assert.equal(b.remaining, 0)
  b.reset()
  assert.equal(b.tryConsume(), true)
})

test('限流：一次占多个 / 边界 / 非法参数兜底', () => {
  const b = createTurnBudget(5)
  assert.equal(b.tryConsume(3), true)
  assert.equal(b.tryConsume(3), false) // 3+3>5
  assert.equal(b.tryConsume(2), true)  // 3+2=5 ok
  assert.equal(b.remaining, 0)
  assert.equal(createTurnBudget(0).limit, 1)   // clamp ≥1
  assert.equal(createTurnBudget('x').limit, 8) // 非数兜底
})

test('引用回查：事实源为空 ⇒ 不查（闲聊别误伤）', () => {
  const r = checkCitations('今天好累，想睡 3 觉', '')
  assert.equal(r.ok, true)
  assert.equal(r.checked, 0)
})

test('引用回查：数字/引用都在源里 ⇒ ok', () => {
  const r = checkCitations('这本书 120 页，作者说「多读」', '这本书共120页，作者强调多读')
  assert.equal(r.ok, true, JSON.stringify(r.missing))
  assert.ok(r.checked >= 2)
})

test('引用回查：源里没有的数字/引用 ⇒ 标 missing（不擅改正文）', () => {
  const r = checkCitations('这本书 999 页，说「暴富」', '这本书共120页，说多读')
  assert.equal(r.ok, false)
  const vals = r.missing.map((m) => m.value)
  assert.ok(vals.includes('999'))
  assert.ok(vals.includes('暴富'))
})

test('extractClaims：抽数字与引号短语', () => {
  const c = extractClaims('约 3.5%，见「条款A」和"B项"')
  const vals = c.map((x) => x.value)
  assert.ok(vals.includes('3.5%'))
  assert.ok(vals.includes('条款A'))
  assert.ok(vals.includes('B项'))
})
