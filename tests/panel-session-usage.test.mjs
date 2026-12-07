// 会话体积卡（A22 面板侧）：只读统计 + 归档两步确认。
// 面板是浏览器文件不能 import，所以按本仓既有做法（panel-display.test.mjs）读源码断言。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'

const ROOT = join(import.meta.dirname, '..')
const UI = readFileSync(join(ROOT, 'ui', 'panel.js'), 'utf8')

test('体检页有「会话体积」卡，且数据来自只读路由 /sessions/usage', () => {
  assert.match(UI, /key: 'session-usage'/, '要有一张会话体积卡')
  assert.match(UI, /title: '会话体积'/)
  assert.match(UI, /getJSON\('\/dsh-fish-world\/sessions\/usage'\)/, '体积数据必须走只读路由')
})

test('单会话超过阈值要标出来（判据：>30MB 提示）', () => {
  // 超阈值那一行用 statusDot(..., 'warn') 标红点，而不是只写个数字
  assert.match(UI, /over\s*\n?\s*\? statusDot\(mb \+ ' MB · 偏大', 'warn'\)/, '超阈值要单独标出来')
  assert.match(UI, /warnMb/, '阈值来自后端回传，不在前端写死')
  assert.match(UI, /usage\.warn/, '要把超阈值的会话列出来')
})

test('归档是两步：先 dry-run 清单，再 confirm 才真搬', () => {
  // ① dry-run 只读 GET
  assert.match(UI, /function loadSessionArchivePlan\(\)/, '要有生成清单的入口')
  const planBody = UI.slice(UI.indexOf('function loadSessionArchivePlan'), UI.indexOf('function runSessionArchiveNow'))
  assert.match(planBody, /getJSON\('\/dsh-fish-world\/sessions\/archive'\)/, '清单走 GET（dry-run）')
  assert.doesNotMatch(planBody, /postJSON/, 'dry-run 阶段绝不能 POST')
  // ② 真搬必须带 confirm:true
  const runBody = UI.slice(UI.indexOf('function runSessionArchiveNow'), UI.indexOf('function loadDoctorStorage'))
  assert.match(runBody, /postJSON\('\/dsh-fish-world\/sessions\/archive',\s*\{\s*mode:\s*'write',\s*confirm:\s*true\s*\}\)/, '真搬要 mode=write + confirm:true')
  // ③ 第一次点只置确认标记，不直接搬
  assert.match(UI, /state\.sessionArchiveConfirm = true; render\(\)/, '第一次点只进入确认态')
  assert.match(UI, /再点一次「确认搬走」才会真的动文件/, '要明确告诉人还要再点一次')
})

test('进入体检页会自动统计一次，但不进首屏', () => {
  const doctorBlock = UI.slice(UI.indexOf("if (view === 'doctor')"), UI.indexOf("if (view === 'profile')"))
  assert.match(doctorBlock, /sessions\/usage/, '体检页加载时要拉一次体积')
  const overviewBlock = UI.slice(UI.indexOf("if (view === 'overview')"), UI.indexOf("if (view === 'diary')"))
  assert.doesNotMatch(overviewBlock, /sessions\/usage/, '首屏不该拉会话体积（别拖慢第一眼）')
})

test('只读语义：统计函数不发 POST、不调归档', () => {
  const usageBody = UI.slice(UI.indexOf('function loadSessionUsage'), UI.indexOf('function loadSessionArchivePlan'))
  assert.doesNotMatch(usageBody, /postJSON|archive/, '统计只许 GET，不许碰归档')
})
