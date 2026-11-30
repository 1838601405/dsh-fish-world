// 主人私聊判断：QQ 必须从 world.listRelations 取，不能读 config.fish.ownerQQ（2026-12-01）
//
// ★ 这是一个实测抓到的真 bug：我第一版写 `configStore.getConfig()?.fish?.ownerQQ`，
//   但配置里**根本没有这个键**（normalizeConfig 也不产出）⇒ 永远 undefined
//   ⇒ 「主人私聊不走文言」这条判据整个失效。
//
// 这条测试读 index.js 源码，钉住「从哪取」这件事。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

import { normalizeConfig } from '../lib/config.mjs'
import { shouldRelay } from '../lib/wenyan-relay.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const SRC = readFileSync(join(HERE, '..', 'lib', 'index.js'), 'utf8')

/** 取 shouldRelayThis 函数体。 */
function 函数体() {
  const start = SRC.indexOf('function shouldRelayThis')
  const end = SRC.indexOf('async function tryWenyanRelay', start)
  assert.ok(start > 0 && end > start, '找不到 shouldRelayThis')
  return SRC.slice(start, end)
}

/**
 * 剥掉注释再判 —— ★ 这条是 2026-12-01 第二次踩同一个坑：
 * 我自己的修复注释里写了「真源不是 config.fish.ownerQQ」，结果断言被注释命中、假红。
 * 上一轮在 wenyan-panel-visible 里也踩过一次（includes 匹配到注释）。
 */
function 去注释(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')   // 块注释
    .replace(/^[ \t]*\/\/.*$/gm, '')    // 整行注释
    .replace(/([^:])\/\/.*$/gm, '$1')   // 行尾注释（避开 http://）
}

test('★ 不能读 config.fish.ownerQQ（这个键不存在）', () => {
  // 先证明前提：配置里真的没有 ownerQQ
  const cfg = normalizeConfig({ fish: { name: 'x' } })
  assert.equal(cfg.fish.ownerQQ, undefined, '前提变了？normalizeConfig 现在会产出 ownerQQ 了')

  const body = 去注释(函数体())
  assert.ok(
    !/fish\?\.ownerQQ|fish\.ownerQQ/.test(body),
    '又在读 config.fish.ownerQQ —— 那个键不存在，读了永远 undefined，主人私聊判断会失效',
  )
})

test('主人 QQ 从 world.listRelations().owner.qqId 取（与 1390 行判 owner 同源）', () => {
  const body = 函数体()
  assert.ok(
    /world\.listRelations\(\)\.owner\?\.qqId|world\.listRelations\?\.\(\)\?\.owner\?\.qqId/.test(body),
    '没有从 world.listRelations 取主人 QQ',
  )
})

test('取不到主人 QQ 时不会崩（try/catch 兜住）', () => {
  const body = 函数体()
  // 至少有一处 try 包着 listRelations
  assert.ok(/try \{[\s\S]*?listRelations[\s\S]*?\} catch/.test(body), 'listRelations 没有 try 保护')
})

test('决策语义不变：主人私聊不走，群/好友走', () => {
  assert.equal(shouldRelay({ enabled: true, kind: 'private', isOwnerPrivate: true }), false)
  assert.equal(shouldRelay({ enabled: true, kind: 'group', isOwnerPrivate: false }), true)
  assert.equal(shouldRelay({ enabled: true, kind: 'private', isOwnerPrivate: false }), true)
  assert.equal(shouldRelay({ enabled: false, kind: 'group' }), false)
})
