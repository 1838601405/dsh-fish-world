// L4 · 引导状态世界根文件（插件侧）：原子写 / 白名单 / 高版本拒写 / 坏结构留档。
// 与应用版 dart:io 实现同形；两边写同一个 ui_state.json。
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { readUiState, uiStatePath, writeUiStateKey } from '../lib/ui-state.mjs'

function tmpRoot() {
  return mkdtempSync(join(tmpdir(), 'fw-uistate-'))
}

test('L4：写入后回读校验通过，且不残留 .tmp', () => {
  const root = tmpRoot()
  const file = uiStatePath(root)
  const w = writeUiStateKey(file, 'fw.setup.hidden', '1')
  assert.equal(w.ok, true)
  assert.equal(w.verified, true)
  assert.equal(readUiState(file).items['fw.setup.hidden'], '1')
  assert.equal(readdirSync(root).filter((n) => n.includes('.tmp-')).length, 0)
})

test('L4：写第二个键不覆盖第一个', () => {
  const root = tmpRoot()
  const file = uiStatePath(root)
  writeUiStateKey(file, 'fw.setup.hidden', '0')
  writeUiStateKey(file, 'fw.setup.collapsed', '1')
  const back = readUiState(file)
  assert.equal(back.items['fw.setup.hidden'], '0')
  assert.equal(back.items['fw.setup.collapsed'], '1')
})

test('L4：白名单外的键拒绝写入', () => {
  const root = tmpRoot()
  const file = uiStatePath(root)
  const w = writeUiStateKey(file, 'wg.bento.cells', 'x')
  assert.equal(w.ok, false)
  assert.match(w.error, /白名单/)
  assert.equal(existsSync(file), false)
})

test('L4：高版本 schema 只读，拒绝写且原文件不动', () => {
  const root = tmpRoot()
  const file = uiStatePath(root)
  const raw = JSON.stringify({ schema: 99, items: { 'fw.setup.hidden': '1' } })
  writeFileSync(file, raw, 'utf8')
  const w = writeUiStateKey(file, 'fw.setup.hidden', '0')
  assert.equal(w.ok, false)
  assert.equal(readUiState(file).newer, 99)
  assert.equal(readFileSync(file, 'utf8'), raw)
})

test('L4：坏结构先留档再重建', () => {
  const root = tmpRoot()
  const file = uiStatePath(root)
  writeFileSync(file, 'not json', 'utf8')
  const w = writeUiStateKey(file, 'fw.setup.collapsed', '1')
  assert.equal(w.ok, true)
  assert.equal(readdirSync(root).filter((n) => n.includes('.bak-corrupt-')).length, 1)
  assert.equal(readUiState(file).items['fw.setup.collapsed'], '1')
})

test('L4：超长值截断到 200（不把整份 JSON 塞进来）', () => {
  const root = tmpRoot()
  const file = uiStatePath(root)
  const w = writeUiStateKey(file, 'fw.setup.hidden', 'x'.repeat(5000))
  assert.equal(w.value.length, 200)
})
