// 文言开关 · 全链路端到端（2026-12-01）
//
// 这条把「用户点一下开关」到「三处状态都变」整条路串起来验，不只验某一段。
// 走的是**真实代码**：createConfigStore（临时 home）+ normalizePlatform + PLATFORM_QQ_FIELDS。
//
// 链路：面板点 → platforms POST（normalizePlatform 存镜像键）
//       → 同步写 qq.outbound（http.mjs 那段）
//       → 快照组装读 PLATFORM_QQ_FIELDS + platforms.qq 出 fields
//       → Flutter 渲染（label/kind/value）
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createConfigStore } from '../lib/config.mjs'
import { normalizePlatform } from '../lib/platforms.mjs'
import { PLATFORM_QQ_FIELDS } from '../lib/fish-snapshot.mjs'

/** 复刻 http.mjs 的 platforms POST 保存逻辑。 */
function 点开关(store, on) {
  const cur = store.getConfig()
  const merged = normalizePlatform('qq', { ...(cur.platforms?.qq || {}), wenyanRelay: on })
  store.saveConfig({ platforms: { ...cur.platforms, qq: merged } })
  store.saveConfig({ qq: { outbound: { wenyanRelay: on } } })
}

/** 复刻 qqPlatformFields 的快照组装。 */
function 快照里那一项(store) {
  const qq = store.getConfig().platforms?.qq || {}
  return PLATFORM_QQ_FIELDS
    .map((f) => ({ key: f.key, label: f.label, kind: f.kind, value: qq[f.key] }))
    .find((f) => f.key === 'wenyanRelay')
}

test('全链路：点一下 → 面板值 / 后端真值 / 磁盘 三处都变', () => {
  const home = mkdtempSync(join(tmpdir(), 'fw-wy-chain-'))
  const store = createConfigStore({ home })

  const before = 快照里那一项(store)
  assert.ok(before, '快照字段里没有 wenyanRelay ⇒ 面板不会出现这个开关')
  assert.equal(before.value, false, '默认必须是关')

  点开关(store, true)
  const after = 快照里那一项(store)
  assert.equal(after.value, true, '面板值没变 ⇒ 用户点了看不到反馈')
  assert.equal(store.getConfig().qq.outbound.wenyanRelay, true, '后端真值没变 ⇒ 功能不会生效')

  const disk = JSON.parse(readFileSync(join(home, 'fish-world-config.json'), 'utf8'))
  assert.equal(disk.qq?.outbound?.wenyanRelay, true, '磁盘没写 ⇒ 重启就丢')
  assert.equal(disk.platforms?.qq?.wenyanRelay, true, '镜像键没落盘 ⇒ 面板回读会显示旧值')

  点开关(store, false)
  assert.equal(快照里那一项(store).value, false, '关不回去')
  assert.equal(store.getConfig().qq.outbound.wenyanRelay, false)
})

test('快照字段带 label 和 kind（Flutter 靠它画开关，不是裸 key）', () => {
  const home = mkdtempSync(join(tmpdir(), 'fw-wy-chain2-'))
  const store = createConfigStore({ home })
  const f = 快照里那一项(store)
  assert.equal(f.kind, 'bool')
  assert.ok(f.label.includes('文言'), `label 不对：${f.label}`)
})
