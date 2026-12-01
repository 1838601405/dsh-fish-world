// 工具 description 体检 · 单测（2026-12-01 · 工单 F）
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkToolDescription, collectTools, WHEN_CUES, BOUND_CUES } from '../tools/tool-desc-check.mjs'

test('判据F：缺「何时用」→ 红', () => {
  const r = checkToolDescription({ name: 't', description: '本工具把数据交回给你，q 是输入串，r 是格式。边界：只读，不会修改，默认只查本机，不联网。', parameters: { properties: { q: { description: 'x' } } } })
  assert.equal(r.ok, false)
  assert.ok(r.missing.some((m) => /何时用/.test(m)))
})

test('判据F：缺「边界」→ 红', () => {
  const r = checkToolDescription({ name: 't', description: '当主人让你查东西时用它查看内容并返回。参数 q 是查询串。', parameters: { properties: { q: { description: 'x' } } } })
  assert.equal(r.ok, false)
  assert.ok(r.missing.some((m) => /边界/.test(m)))
})

test('判据F：参数缺含义 → 红（结构判定）', () => {
  const r = checkToolDescription({ name: 't', description: '当主人让你查东西时用它查看内容。边界：只读，不修改，默认本机。', parameters: { properties: { q: {}, r: {} } } })
  assert.equal(r.ok, false)
  assert.ok(r.missing.some((m) => /参数缺含义/.test(m)))
})

test('判据F：三样齐全 → 过（阳性对照）', () => {
  const r = checkToolDescription({ name: 't', description: '当主人让你查东西时用它：查看内容。参数 q 是查询串。边界：只读，不会修改，默认只查本机。', parameters: { properties: { q: { description: '查询串' } } } })
  assert.equal(r.ok, true, r.missing.join('；'))
})

test('判据F：当前实际注册的工具全部合规（不能有假绿）', () => {
  const tools = collectTools()
  assert.ok(tools.length >= 4, `应至少收集到 4 个工具，实际 ${tools.length}`)
  const bad = tools.filter((t) => !checkToolDescription(t).ok)
  assert.equal(bad.length, 0, `有工具描述缺项：${bad.map((t) => t.name + '：' + checkToolDescription(t).missing.join('/')).join(' | ')}`)
})

test('判据F：词表非空（不然「缺何时用/边界」永远测不出来）', () => {
  assert.ok(WHEN_CUES.length >= 5)
  assert.ok(BOUND_CUES.length >= 5)
})
