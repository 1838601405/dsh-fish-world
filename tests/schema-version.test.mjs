// 第 7 段 #22：持久化文件 schema 版本 —— 三条读规则必须能真红。
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { readJsonVersioned, readJsonVersionedAndPersist, writeJson } from '../lib/util.mjs'

function tmpFile(name = 'store.json') {
  return join(mkdtempSync(join(tmpdir(), 'schema-')), name)
}

test('★ #22：没有 schema 的老文件当 v1 读，走迁移链升到当前版本', () => {
  const f = tmpFile()
  writeFileSync(f, JSON.stringify({ items: ['a'] }), 'utf8')   // 老格式：无 schema
  const r = readJsonVersioned(f, {
    current: 2,
    migrations: { 1: (d) => ({ ...d, items: [...d.items, 'b'] }) },
  })
  assert.equal(r.rejected, '', '不该拒绝')
  assert.equal(r.migrated, true, '★ 做了迁移')
  assert.deepEqual(r.data.items, ['a', 'b'], '★ 迁移函数生效')
  assert.equal(r.data.schema, 2, '★ 迁移后顶层带当前 schema')
})

test('★ #22 规则②：更低版本迁移后立即写回（文件真变了）', () => {
  const f = tmpFile()
  writeFileSync(f, JSON.stringify({ schema: 1, v: 'old' }), 'utf8')
  const r = readJsonVersionedAndPersist(f, {
    current: 2,
    migrations: { 1: (d) => ({ ...d, v: 'new' }) },
  })
  assert.equal(r.migrated, true)
  const onDisk = JSON.parse(readFileSync(f, 'utf8'))
  assert.equal(onDisk.schema, 2, '★★ 迁移后必须写回 schema=2')
  assert.equal(onDisk.v, 'new', '★★ 迁移后的内容也要落盘')
})

test('★ #22 规则①：更高版本拒绝读 + 说明原因 + 不覆盖原文件', () => {
  const f = tmpFile()
  const future = JSON.stringify({ schema: 99, secret: 'future-format' })
  writeFileSync(f, future, 'utf8')
  const r = readJsonVersionedAndPersist(f, { current: 2, fallback: { empty: true } })
  assert.notEqual(r.rejected, '', '★★ 必须拒绝，不许拿未来格式当现在读')
  assert.match(r.rejected, /schema=99/, '★ 说明里带版本号')
  assert.deepEqual(r.data, { empty: true }, '★ 返回 fallback')
  assert.equal(readFileSync(f, 'utf8'), future, '★★ 原文件一个字节都不许动')
})

test('★ #22 规则③：结构不认识 → 当空 + 另存 .unreadable 留证 + 不覆盖', () => {
  const f = tmpFile()
  writeFileSync(f, JSON.stringify([1, 2, 3]), 'utf8')   // 数组，不是对象
  const r = readJsonVersionedAndPersist(f, { current: 2, fallback: { empty: true } })
  assert.match(r.rejected, /不是对象/, '★ 认出结构不对')
  assert.deepEqual(r.data, { empty: true })
  assert.equal(existsSync(f), false, '★ 原文件被移走（不覆盖）')
  const others = readdirSync(join(f, '..')).filter((n) => n.includes('.unreadable-'))
  assert.ok(others.length >= 1, '★★ 必须另存 .unreadable 当证据')
})

test('★ #22：迁移链断了 → 当空，不读半截，不覆盖', () => {
  const f = tmpFile()
  const original = JSON.stringify({ schema: 1, x: 1 })
  writeFileSync(f, original, 'utf8')
  const r = readJsonVersioned(f, { current: 3, migrations: { 1: (d) => ({ ...d }) } })  // 缺 2→3
  assert.match(r.rejected, /缺少 v2/, '★★ 缺某一级迁移要明说')
  assert.equal(r.migrated, false)
})

test('★ #22：文件不存在 → 用 fallback，不报错', () => {
  const f = tmpFile('nope.json')
  const r = readJsonVersionedAndPersist(f, { current: 2, fallback: { fresh: true } })
  assert.deepEqual(r.data, { fresh: true })
  assert.equal(r.rejected, '')
  assert.equal(r.migrated, false)
})

test('★ #22：已是当前版本 → 原样读，不迁移不重写', () => {
  const f = tmpFile()
  writeJson(f, { schema: 2, keep: 'as-is' })
  const before = readFileSync(f, 'utf8')
  const r = readJsonVersionedAndPersist(f, { current: 2 })
  assert.equal(r.migrated, false)
  assert.deepEqual(r.data, { schema: 2, keep: 'as-is' })
  assert.equal(readFileSync(f, 'utf8'), before, '★ 不动文件')
})
