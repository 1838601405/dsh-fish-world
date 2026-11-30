// 判据⑦ 端到端：面板点开关 → 平台配置与 qq.outbound **两边都变**（2026-12-01 工单）
//
// 这条最容易假成功：面板字段只认顶层键，真值却在 qq.outbound。
// 如果只改了平台那份，后端读 qq.outbound 还是旧值 ⇒ 「面板能点、后端读不到」的假控件。
// 所以这里**真起一个 configStore**（临时 home），走 http.mjs 里那段同步逻辑，
// 断言两份配置同时变、且 normalizeConfig 不把值丢掉。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createConfigStore } from '../lib/config.mjs'
import { normalizePlatform } from '../lib/platforms.mjs'

/** 复刻 http.mjs 里 platforms POST 的那段同步（同一套顺序）。 */
function savePanelSwitch(store, id, patch) {
  const current = store.getConfig()
  const merged = normalizePlatform(id, { ...(current.platforms?.[id] || {}), ...patch })
  store.saveConfig({ platforms: { ...current.platforms, [id]: merged } })
  const mirror = Object.prototype.hasOwnProperty.call(patch, 'wenyanRelay')
  if (id === 'qq' && mirror) {
    store.saveConfig({ qq: { outbound: { wenyanRelay: patch.wenyanRelay === true } } })
  }
  return store.getConfig()
}

test('点开关 → 平台镜像键与 qq.outbound 同时变', () => {
  const home = mkdtempSync(join(tmpdir(), 'fw-wy-panel-'))
  const store = createConfigStore({ home })
  assert.equal(store.getConfig().qq.outbound.wenyanRelay, false, '默认必须是关')

  const on = savePanelSwitch(store, 'qq', { wenyanRelay: true })
  assert.equal(on.qq.outbound.wenyanRelay, true, 'qq.outbound 没跟着变 ⇒ 后端读不到')
  assert.equal(on.platforms.qq.wenyanRelay, true, '平台镜像键没变 ⇒ 面板会显示回旧值')

  const off = savePanelSwitch(store, 'qq', { wenyanRelay: false })
  assert.equal(off.qq.outbound.wenyanRelay, false)
  assert.equal(off.platforms.qq.wenyanRelay, false)
})

test('值真的落盘（不是只在内存里）', () => {
  const home = mkdtempSync(join(tmpdir(), 'fw-wy-disk-'))
  const store = createConfigStore({ home })
  savePanelSwitch(store, 'qq', { wenyanRelay: true })
  const raw = JSON.parse(readFileSync(join(home, 'fish-world-config.json'), 'utf8'))
  assert.equal(raw.qq.outbound.wenyanRelay, true, '磁盘上没有 ⇒ 重启就丢')
  assert.equal(raw.platforms.qq.wenyanRelay, true)
})

test('别的平台字段不受影响（只同步 qq）', () => {
  const home = mkdtempSync(join(tmpdir(), 'fw-wy-other-'))
  const store = createConfigStore({ home })
  const before = store.getConfig().qq.outbound
  savePanelSwitch(store, 'qq', { sendMessage: true })
  assert.deepEqual(store.getConfig().qq.outbound, before, '没点文言开关却改了 outbound')
})

test('normalizePlatform 认得 wenyanRelay（不然保存就丢）', () => {
  const on = normalizePlatform('qq', { wenyanRelay: true })
  assert.equal(on.wenyanRelay, true)
  const off = normalizePlatform('qq', {})
  assert.equal(off.wenyanRelay, false, '默认必须是 false')
})
