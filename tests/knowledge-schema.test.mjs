// 第 7 段 #22：知识库（meme-store 写的那份）的 schema 版本。
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import test from 'node:test'

import { addCandidate, setStatus, KNOWLEDGE_SCHEMA } from '../lib/meme-store.mjs'

function newKB(content = { items: [] }) {
  const dir = mkdtempSync(join(tmpdir(), 'kb-schema-'))
  const file = join(dir, '知识库.json')
  writeFileSync(file, JSON.stringify(content), 'utf8')
  return file
}

test('★★ #22：写入知识库时带 schema=1', () => {
  const file = newKB()
  const r = addCandidate({
    file,
    candidate: { name: '测试梗', kind: 'meme', why: '测', sentence: '原句', meaning: '意思' },
    source: '单元测试',
  })
  assert.equal(r.ok, true, '★ 写候选应成功')
  const raw = JSON.parse(readFileSync(file, 'utf8'))
  assert.equal(raw.schema, KNOWLEDGE_SCHEMA, '★★ 知识库顶层要有 schema')
  assert.ok(Array.isArray(raw.items) && raw.items.length === 1, '★ 条目进去了')
})

test('★★ #22：更高版本的知识库拒绝写（不覆盖）', () => {
  const future = {
    schema: 99,
    items: [{ id: 'future1', name: '未来的梗', status: 'pending' }],
    futureField: '别删我',
  }
  const file = newKB(future)
  const before = readFileSync(file, 'utf8')

  // addCandidate 应拒写
  const r = addCandidate({
    file,
    candidate: { name: '新梗', kind: 'meme', why: '测', sentence: 'x', meaning: 'y' },
    source: '单元测试',
  })
  assert.equal(r.ok, false, '★★ 更高版本必须拒绝写')
  assert.match(String(r.error), /更高版本|拒绝写入/, '★★ 失败原因要可读')
  assert.equal(readFileSync(file, 'utf8'), before, '★★ 原文件一个字节都不许动')

  // setStatus 也应拒写
  const r2 = setStatus({ file, id: 'future1', status: 'confirmed' })
  assert.equal(r2.ok, false, '★★ setStatus 同样要拒')
  assert.equal(readFileSync(file, 'utf8'), before, '★★ 还是不许动')
})

test('★ #22：v1 老知识库（无 schema）正常写，且升级后带 schema', () => {
  const file = newKB({ items: [{ id: 'old1', name: '老梗', status: 'pending' }] })
  const r = setStatus({ file, id: 'old1', status: 'confirmed' })
  assert.equal(r.ok, true, '★ 老知识库要能写（不许误判成只读）')
  const raw = JSON.parse(readFileSync(file, 'utf8'))
  assert.equal(raw.schema, KNOWLEDGE_SCHEMA, '★ 写完之后带 schema（就地升级）')
  assert.equal(raw.items[0].status, 'confirmed')
})
