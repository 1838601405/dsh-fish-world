// 第 7 段 #22：notes-store 的 schema 版本。
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import test from 'node:test'

import { createNotesStore } from '../lib/notes-store.mjs'

function newStore() {
  const home = mkdtempSync(join(tmpdir(), 'notes-schema-'))
  // dir 由 store 从 home 派生，不传
  const store = createNotesStore({ home, logger: { warn() {}, info() {} } })
  return { store, dir: store.dir }
}

function notesFile(dir) {
  try {
    const f = readdirSync(dir).find((n) => n.endsWith('.json'))
    return f ? join(dir, f) : null
  } catch { return null }
}

test('★★ #22：新建笔记存储带 schema=1', () => {
  const { store, dir } = newStore()
  store.list()   // 触发 migrate 建文件
  const f = notesFile(dir)
  assert.ok(f, '★ 存储文件应已生成')
  const raw = JSON.parse(readFileSync(f, 'utf8'))
  assert.equal(raw.schema, 1, '★★ 顶层要有 schema=1')
  assert.equal(raw.version, 1, '★ 老 version 字段保留')
  assert.ok(Array.isArray(raw.items), '★ items 数组在')
})

test('★★ #22：更高版本的笔记存储拒绝覆盖（保住主人的笔记）', () => {
  const { store, dir } = newStore()
  store.list()
  const f = notesFile(dir)
  assert.ok(f, '★ 存储文件应已生成')

  const future = JSON.stringify({
    schema: 99,
    items: [{ id: 'n1', title: '未来的笔记', body: '别删我', folder: '未分组' }],
  })
  writeFileSync(f, future, 'utf8')

  const r = store.list()
  assert.deepEqual(r.items, [], '★★ 更高版本拒绝读（当空）')

  assert.throws(
    () => store.save({ title: '试图写', folder: '未分组' }),
    /更高版本|拒绝覆盖/,
    '★★ 更高版本必须拒绝写入',
  )
  assert.equal(readFileSync(f, 'utf8'), future, '★★ 原文件一个字节都不许动')
})

test('★ #22：v1 老存储（无 schema 只有 version）正常读', () => {
  const { store, dir } = newStore()
  store.list()
  const f = notesFile(dir)
  assert.ok(f)
  writeFileSync(f, JSON.stringify({
    version: 1,
    items: [{
      id: 'old1', title: '老笔记', body: '内容', folder: '未分组',
      createdAt: '2026-01-01', updatedAt: '2026-01-01',
    }],
  }), 'utf8')

  const r = store.list()
  assert.equal(r.items.length, 1, '★ 老存储要读得到（不许误判成只读）')
  assert.equal(r.items[0].id, 'old1')
})
