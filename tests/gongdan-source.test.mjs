// A12 工单外部真源（只读）· 判据 1/2/3/6 + 默认关（判据8 的模块侧）
import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  parseFrontMatter,
  titleFallback,
  listSourceTickets,
  readSourceTicket,
} from '../lib/gongdan-source.mjs'
import { normalizeConfig } from '../lib/config.mjs'

function fixture() {
  const base = mkdtempSync(join(tmpdir(), 'a12-gongdan-'))
  mkdirSync(join(base, '_在飞'), { recursive: true })
  mkdirSync(join(base, '_归档'), { recursive: true })
  // 有 front-matter
  writeFileSync(
    join(base, '_在飞', '工单-甲-20261206.md'),
    ['---', 'id: A12', 'title: 甲单', 'status: 进行中', 'owner: 开发', 'priority: P0', 'judge: 能读', '---', '', '# 工单：甲', '', '正文甲'].join('\n'),
    'utf8',
  )
  // 没 front-matter（判据3：不崩、按标题兜底）
  writeFileSync(join(base, '_在飞', '工单-乙-20261206.md'), ['# 工单：乙单', '', '正文乙'].join('\n'), 'utf8')
  // 再一张，凑够 3 张验证数量
  writeFileSync(join(base, '_在飞', '工单-丙-20261206.md'), '# 工单：丙单\n', 'utf8')
  // 归档里一张（列表不该算它，详情该读得到）
  writeFileSync(join(base, '_归档', '工单-丁-20261206.md'), '# 工单：丁单\n', 'utf8')
  // 非 md 干扰项
  writeFileSync(join(base, '_在飞', 'index.json'), '{}', 'utf8')
  return base
}

test('判据1：列表只扫 _在飞，数量 == 目录里的 md 数', () => {
  const base = fixture()
  try {
    const r = listSourceTickets(base)
    assert.equal(r.ok, true)
    assert.equal(r.items.length, 3, '应只有 _在飞 的 3 张（不含 _归档、不含 index.json）')
    assert.ok(r.items.every((it) => it.dir === '_在飞'))
  } finally { rmSync(base, { recursive: true, force: true }) }
})

test('判据2：能读正文；front-matter 与正文分开', () => {
  const base = fixture()
  try {
    const r = readSourceTicket(base, 'A12')
    assert.equal(r.ok, true)
    assert.match(r.body, /正文甲/)
    const r2 = readSourceTicket(base, '工单-丁-20261206') // 按文件名 stem 读归档里的
    assert.equal(r2.ok, true)
    assert.match(r2.body, /丁单/)
  } finally { rmSync(base, { recursive: true, force: true }) }
})

test('判据3：没有 front-matter 不崩，标题按 `# 工单：` 兜底、状态默认未开工', () => {
  const base = fixture()
  try {
    const r = listSourceTickets(base)
    const yi = r.items.find((it) => it.id === '工单-乙-20261206')
    assert.ok(yi, '没 front-matter 的单也要出现')
    assert.equal(yi.title, '乙单')
    assert.equal(yi.status, '未开工')
    assert.equal(yi.owner, '')
  } finally { rmSync(base, { recursive: true, force: true }) }
})

test('front-matter 解析：字段、引号、行尾注释、body 剥头', () => {
  const text = ['---', 'id: X1', 'title: "带引号"', 'status: 已验 # 注释', '---', '', '# 正文'].join('\n')
  const r = parseFrontMatter(text)
  assert.equal(r.hasFrontMatter, true)
  assert.equal(r.meta.id, 'X1')
  assert.equal(r.meta.title, '带引号')
  assert.equal(r.meta.status, '已验')
  assert.equal(r.body.trim(), '# 正文')
})

test('判据6：越权 id 一律拒（../、/、绝对路径）', () => {
  const base = fixture()
  try {
    for (const bad of ['../../etc/passwd', '..\\..\\windows', '/etc/passwd', 'C:\\Windows\\win.ini', 'a/b']) {
      const r = readSourceTicket(base, bad)
      assert.equal(r.ok, false, '应拒绝：' + bad)
      assert.equal(r.status, 400, '应是 400：' + bad)
    }
    // 正常但不存在的 id → 404（不是越权）
    const r404 = readSourceTicket(base, '不存在的单')
    assert.equal(r404.ok, false)
    assert.equal(r404.status, 404)
  } finally { rmSync(base, { recursive: true, force: true }) }
})

test('判据8（模块侧）：默认 sourceDir 为空 → 不启用外部真源', () => {
  assert.equal(normalizeConfig({}).gongdan.sourceDir, '', '默认必须是空（老行为）')
  assert.equal(normalizeConfig({ gongdan: { sourceDir: '  ' } }).gongdan.sourceDir, '', '空白当空')
  assert.equal(listSourceTickets('').ok, false, '空 sourceDir 不许列')
})

test('titleFallback：没标题行就用文件名', () => {
  assert.equal(titleFallback('没有标题\n正文', '工单-某-20261206'), '工单-某-20261206')
})

test('titleFallback：行首有 BOM 也能剥掉 `# 工单：` 前缀（真机踩过的坑）', () => {
  assert.equal(titleFallback('\uFEFF# 工单：说话流程收口 · 2026-12-05', 'x'), '说话流程收口 · 2026-12-05')
})
