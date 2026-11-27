// 第 7 段 #22：config / state 的 schema 版本（更高版本拒绝读 + 不覆盖）。
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { createConfigStore, CONFIG_SCHEMA } from '../lib/config.mjs'

function newStore() {
  const home = mkdtempSync(join(tmpdir(), 'cfg-schema-'))
  return { store: createConfigStore({ home }), home }
}

test('★ #22：正常保存后配置文件带 schema', () => {
  const { store } = newStore()
  store.saveConfig({ logLimit: 50 })
  const raw = JSON.parse(readFileSync(store.configPath, 'utf8'))
  assert.equal(raw.schema, CONFIG_SCHEMA, `★ 顶层要有 schema=${CONFIG_SCHEMA}`)
})

test('★★ #22：更高版本的配置文件拒绝读 + 不覆盖（防静默毁配置）', () => {
  const home = mkdtempSync(join(tmpdir(), 'cfg-future-'))
  const path = join(home, 'fish-world-config.json')
  // 造一个「未来版本」的配置
  const future = JSON.stringify({
    schema: 99,
    enabled: true,
    unknownFutureField: { superImportant: '别删我' },
    logLimit: 77,
  })
  writeFileSync(path, future, 'utf8')

  const store = createConfigStore({ home })
  assert.equal(store.isConfigReadOnly(), true, '★★ 认出「更高版本」，标记只读')

  // 用默认值（没有读到 77）
  assert.notEqual(store.getConfig().logLimit, 77, '★ 拒绝读 ⇒ 不该用未来文件里的值')

  // 试图保存 —— 必须被拒且原文件一字不动
  store.saveConfig({ logLimit: 60 })
  assert.equal(readFileSync(path, 'utf8'), future, '★★ 更高版本的文件一个字节都不许动')
  assert.match(store.getSaveError(), /更高版本|schema/, '★★ 失败要能读到原因（不许静默）')
})

test('★ #22：正常文件保存失败要留 getSaveError（不假成功）', () => {
  const { store } = newStore()
  store.saveConfig({ logLimit: 50 })
  assert.equal(store.getSaveError(), '', '★ 成功时错误为空')
})

test('★ #22：v2 及以下（无 schema）当 v1 读，正常可用', () => {
  const home = mkdtempSync(join(tmpdir(), 'cfg-v1-'))
  const path = join(home, 'fish-world-config.json')
  writeFileSync(path, JSON.stringify({ enabled: true, logLimit: 33 }), 'utf8')  // 无 schema
  const store = createConfigStore({ home })
  assert.equal(store.isConfigReadOnly(), false, '★ 老文件不是「更高版本」，不该只读')
  assert.equal(store.getConfig().logLimit, 33, '★ 老文件的值要读得到')
})
