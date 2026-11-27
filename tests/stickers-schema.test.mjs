// 第 7 段 #22：stickers 索引的 schema 版本。
// 用 store 的公开接口：indexFile()（路径）与 list()（读），不猜内部。
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { createStickers } from '../lib/stickers.mjs'

function newStore() {
  const home = mkdtempSync(join(tmpdir(), 'stk-schema-'))
  return { store: createStickers({ home, config: () => ({ stickers: { enabled: true, hourlyLimit: 20 } }) }), home }
}

test('★ #22：索引写出来带 schema（一次 add 之后）', async () => {
  const { store } = newStore()
  const p = store.indexFile()
  // 造一张最小合法 PNG（1x1），走 add 让它写索引。
  // add(source, options)：source 是 { bytes } / { localPath } 形状，且**返回 Promise**。
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64',
  )
  const added = await store.add({ base64: png.toString('base64') }, { name: '测试-1' })
  assert.ok(added && added.id, '★ add 应该成功（否则这条判据没意义）')

  assert.equal(existsSync(p), true, '★ 索引文件应已生成')
  const raw = JSON.parse(readFileSync(p, 'utf8'))
  assert.equal(raw.schema, 1, '★★ 索引顶层必须有 schema=1')
  assert.equal(raw.version, 1, '★ 老 version 字段保留（向后兼容）')
  assert.ok(Array.isArray(raw.stickers) && raw.stickers.length >= 1, '★ 图确实进去了')
})

test('★★ #22：更高版本的索引拒绝读（当空），原文件一字不动', () => {
  const { store } = newStore()
  const p = store.indexFile()
  mkdirSync(dirname(p), { recursive: true })
  const future = JSON.stringify({
    schema: 99,
    stickers: [{ id: 'stk_future', format: 'png', name: '未来表情', file: 'stk_future.png' }],
  })
  writeFileSync(p, future, 'utf8')

  const list = store.list()
  assert.deepEqual(list, [], '★★ 更高版本拒绝读（当空）—— 不许拿未来格式当现在用')
  assert.equal(readFileSync(p, 'utf8'), future, '★★ 原文件一个字节都不许动')
})

test('★ #22：坏 JSON 当空，不覆盖', () => {
  const { store } = newStore()
  const p = store.indexFile()
  mkdirSync(dirname(p), { recursive: true })
  const broken = '{坏掉的索引'
  writeFileSync(p, broken, 'utf8')

  assert.deepEqual(store.list(), [], '★ 坏文件当空')
  assert.equal(readFileSync(p, 'utf8'), broken, '★ 不覆盖（那是证据）')
})

test('★ #22：v1 老索引（无 schema、只有 version）正常读', () => {
  const { store } = newStore()
  const p = store.indexFile()
  mkdirSync(dirname(p), { recursive: true })
  writeFileSync(p, JSON.stringify({
    version: 1,
    stickers: [{ id: 'stk_old', format: 'png', name: '老表情', file: 'stk_old.png', tagWords: ['蓝鲸娘'] }],
    hourly: { key: '', count: 0 },
  }), 'utf8')

  const list = store.list()
  assert.equal(list.length, 1, '★ 老索引要读得到（不许因为没 schema 就拒绝）')
  assert.equal(list[0].id, 'stk_old')
})
