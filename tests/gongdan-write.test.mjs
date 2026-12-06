// A12 工单写口 · 判据 4/5/6/7（认领 / 改状态 / 追加进度 / 正文不变 / 越权拒）
import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { parseFrontMatter, listSourceTickets } from '../lib/gongdan-source.mjs'
import { claimTicket, transitionTicket, appendProgress, setFrontMatterField } from '../lib/gongdan-write.mjs'

const FIXED = Date.UTC(2026, 11, 6, 5, 30, 0) // 2026-12-06 13:30 +08

function fixture() {
  const base = mkdtempSync(join(tmpdir(), 'a12-write-'))
  mkdirSync(join(base, '_在飞'), { recursive: true })
  writeFileSync(
    join(base, '_在飞', '工单-甲-20261206.md'),
    ['---', 'id: A12', 'title: 甲单', 'status: 未开工', 'owner: 开发', 'priority: P0', 'judge: 能读', '---', '', '# 工单：甲', '', '正文甲第一行', '正文甲第二行'].join('\n'),
    'utf8',
  )
  writeFileSync(join(base, '_在飞', '工单-乙-20261206.md'), ['# 工单：乙单', '', '正文乙'].join('\n'), 'utf8')
  return base
}

const bodyOf = (file) => parseFrontMatter(readFileSync(file, 'utf8')).body
const metaOf = (file) => parseFrontMatter(readFileSync(file, 'utf8')).meta

test('认领：owner→鱼 + updated；正文一个字节不动；留 .bak 备份', () => {
  const base = fixture()
  const file = join(base, '_在飞', '工单-甲-20261206.md')
  try {
    const before = bodyOf(file)
    const r = claimTicket(base, 'A12', { nowMs: FIXED })
    assert.equal(r.ok, true)
    assert.equal(metaOf(file).owner, '鱼')
    assert.equal(metaOf(file).updated, '2026-12-06')
    assert.equal(bodyOf(file), before, '★ 判据7：正文必须一字不动')
    const baks = readdirSync(join(base, '_在飞')).filter((n) => n.includes('.bak-'))
    assert.ok(baks.length >= 1, '改前要留备份')
  } finally { rmSync(base, { recursive: true, force: true }) }
})

test('判据4：未开工 → 已验 直跳被拒；未开工 → 进行中 放行', () => {
  const base = fixture()
  try {
    const bad = transitionTicket(base, 'A12', '已验', { nowMs: FIXED })
    assert.equal(bad.ok, false, '直跳必须拒')
    assert.match(bad.error, /不能从/)
    const ok1 = transitionTicket(base, 'A12', '进行中', { nowMs: FIXED })
    assert.equal(ok1.ok, true)
    const ok2 = transitionTicket(base, 'A12', '已验', { nowMs: FIXED })
    assert.equal(ok2.ok, true, '进行中 → 已验 允许')
    assert.equal(metaOf(join(base, '_在飞', '工单-甲-20261206.md')).status, '已验')
  } finally { rmSync(base, { recursive: true, force: true }) }
})

test('判据5：追加进度 → 文件多一行带时间戳，回读可见', () => {
  const base = fixture()
  const file = join(base, '_在飞', '工单-甲-20261206.md')
  try {
    const r = appendProgress(base, 'A12', '做完了读取端', { nowMs: FIXED })
    assert.equal(r.ok, true)
    const text = readFileSync(file, 'utf8')
    assert.match(text, /- 2026-12-06 13:30 鱼：做完了读取端/)
    // 回读（列表里也能看到它还在）
    assert.equal(listSourceTickets(base).items.length, 2)
  } finally { rmSync(base, { recursive: true, force: true }) }
})

test('判据6：写口越权 id 一律拒', () => {
  const base = fixture()
  try {
    for (const bad of ['../../etc/passwd', '..\\..\\win', '/etc/passwd', 'C:\\Windows\\win.ini']) {
      assert.equal(claimTicket(base, bad).ok, false, 'claim 应拒：' + bad)
      assert.equal(transitionTicket(base, bad, '进行中').ok, false, 'status 应拒：' + bad)
      assert.equal(appendProgress(base, bad, 'x').ok, false, 'progress 应拒：' + bad)
    }
  } finally { rmSync(base, { recursive: true, force: true }) }
})

test('无 front-matter 的老单：认领时补头，正文不变', () => {
  const base = fixture()
  const file = join(base, '_在飞', '工单-乙-20261206.md')
  try {
    const before = readFileSync(file, 'utf8')
    const r = claimTicket(base, '工单-乙-20261206', { nowMs: FIXED })
    assert.equal(r.ok, true)
    const after = readFileSync(file, 'utf8')
    assert.ok(after.startsWith('---'), '应补出 front-matter 头')
    assert.ok(after.endsWith(before), '正文原样接在后面（一个字节不动）')
    assert.equal(metaOf(file).owner, '鱼')
  } finally { rmSync(base, { recursive: true, force: true }) }
})

test('setFrontMatterField：只改目标行，其它行与正文不动', () => {
  const src = ['---', 'id: X', 'status: 未开工', 'owner: 开发', '---', '', '正文'].join('\n')
  const out = setFrontMatterField(src, 'status', '进行中')
  assert.equal(parseFrontMatter(out).meta.status, '进行中')
  assert.equal(parseFrontMatter(out).meta.owner, '开发', '别的字段不许动')
  assert.equal(parseFrontMatter(out).body, '\n正文', '正文不许动')
})
