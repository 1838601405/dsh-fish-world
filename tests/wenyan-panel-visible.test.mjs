// 判据⑦-面板：开关真的出现在**上线的那套 UI** 里（2026-12-01）
//
// ★ 为什么有这条：我第一版把开关加在 `ui/panel.js`，
//   但插件注释写着「管理界面只剩左侧栏 iframe 里的新版面板（ui/fishworld）；旧 settings 路由已下线」
//   ⇒ 那个开关**用户根本看不到**。这条测试就是防这种「改了但没上线」。
//
// 断言三条：
//   1. 后端 status() 的 fields 里有 wenyanRelay（Flutter 靠它渲染开关）；
//   2. Flutter 的 kQqCapGroups 里有 wenyanRelay（否则字段被过滤掉、不显示）；
//   3. 旧 panel.js 的开关**不算数** —— 上线的是 ui/fishworld。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

import { normalizePlatform, PLATFORMS } from '../lib/platforms.mjs'
import { PLATFORM_QQ_FIELDS } from '../lib/fish-snapshot.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const FLUTTER_QQ = join(HERE, '..', '..', 'WhaleGirl', 'flutter', 'lib', 'features', 'qq', 'fish_qq.dart')

test('★ 字段真源：PLATFORM_QQ_FIELDS 有 wenyanRelay（Flutter 面板靠它渲染 label/hint）', () => {
  // 这条是 2026-12-01 补的：只加 PLATFORMS.qq.defaults 只让后端存得下，
  // 面板照样没这一行 —— fish-snapshot 的这份数组才是 Flutter 的字段真源（实测踩到）。
  const f = PLATFORM_QQ_FIELDS.find((x) => x.key === 'wenyanRelay')
  assert.ok(f, 'PLATFORM_QQ_FIELDS 里没有 wenyanRelay ⇒ 面板不会出现这个开关')
  assert.equal(f.kind, 'bool', '必须是开关')
  assert.ok(f.label && f.label.length > 2, '必须有中文标签')
  assert.ok(f.hint && f.hint.length > 10, '必须有说明（用户要知道这是什么）')
  assert.notEqual(f.danger, true, '它不是外发动作，不该标危险')
})

test('后端：PLATFORMS.qq.defaults 有 wenyanRelay（fields 靠它生成）', () => {
  assert.ok(Object.prototype.hasOwnProperty.call(PLATFORMS.qq.defaults, 'wenyanRelay'), 'defaults 里没有 ⇒ fields 里不会有 ⇒ 面板没开关')
  const cfg = normalizePlatform('qq', {})
  assert.equal(cfg.wenyanRelay, false, '默认必须是关')
  assert.equal(normalizePlatform('qq', { wenyanRelay: true }).wenyanRelay, true)
})

test('Flutter：kQqCapGroups 里有 wenyanRelay（否则被分组过滤掉）', (t) => {
  if (!existsSync(FLUTTER_QQ)) {
    t.skip('本机没有 WhaleGirl/flutter 源码（跨仓测试跳过）')
    return
  }
  const src = readFileSync(FLUTTER_QQ, 'utf8')
  const m = src.match(/const List<List<String>> kQqCapGroups = \[([\s\S]*?)\n\];/)
  assert.ok(m, '找不到 kQqCapGroups')
  // ★ 只认**字符串字面量里**的 key —— 注释里提到 wenyanRelay 不算数。
  //   第一版直接 includes('wenyanRelay') 会匹配到注释，反例验不出来（实测踩到）。
  const 字面量 = [...m[1].matchAll(/'([a-zA-Z][a-zA-Z0-9,]*?)'/g)].map((x) => x[1]).join(',')
  const keys = 字面量.split(',').map((s) => s.trim()).filter(Boolean)
  assert.ok(keys.includes('wenyanRelay'), `分组字符串里没有 wenyanRelay ⇒ Flutter 不会渲染这个开关（现有 ${keys.length} 个 key）`)
})

test('上线的是 ui/fishworld（旧 panel.js 上的改动不算数）', () => {
  const idx = readFileSync(join(HERE, '..', 'lib', 'index.js'), 'utf8')
  // 插件自己写的注释就是事实依据：管理界面只剩 ui/fishworld
  assert.ok(/面板只剩 iframe 里的 Flutter 页/.test(idx), '注释变了？先确认上线的是哪套 UI 再改这条测试')
  assert.ok(/ui\/fishworld/.test(idx), '找不到 ui/fishworld 的引用')
})
