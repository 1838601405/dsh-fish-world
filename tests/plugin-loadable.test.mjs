// 插件可加载性（2026-12-01）
//
// 为什么有这条：文言中转改了 6 个 lib 模块。如果其中有语法错、循环依赖、
// 或者 export 名字对不上，**DSH 重启时插件会直接加载失败** —— 那比「功能没生效」严重得多
// （整个鱼的世界面板都不见了）。
//
// 这条只做「能不能 import 成功」的冒烟，不启宿主、不碰真实配置。
import { test } from 'node:test'
import assert from 'node:assert/strict'

const LIB = new URL('../lib/', import.meta.url).href

test('插件入口能加载，且导出 apply / name / inject', async () => {
  const m = await import(LIB + 'index.js')
  assert.equal(typeof m.apply, 'function', '没有 apply ⇒ DSH 加载不了这个插件')
  assert.equal(typeof m.name, 'string')
  assert.ok(Array.isArray(m.inject), 'inject 必须是数组')
  assert.ok(m.inject.length > 0, 'inject 为空？先确认这是不是预期')
})

test('文言中转涉及的 6 个模块都能单独 import', async () => {
  const files = ['wenyan-relay.mjs', 'config.mjs', 'chat-api.mjs', 'platforms.mjs', 'fish-snapshot.mjs', 'http.mjs']
  for (const f of files) {
    const mod = await import(LIB + f)
    assert.ok(mod && typeof mod === 'object', `${f} 加载不出来`)
    assert.ok(Object.keys(mod).length > 0, `${f} 没有任何导出`)
  }
})

test('wenyan-relay 的导出名字齐全（index.js 依赖这几个）', async () => {
  const m = await import(LIB + 'wenyan-relay.mjs')
  for (const name of ['shouldRelay', 'extractFacts', 'checkFidelity', 'checkStyle']) {
    assert.equal(typeof m[name], 'function', `缺少导出 ${name} —— index.js 会 import 失败`)
  }
  assert.ok(Array.isArray(m.WENYAN_PARTICLES), 'WENYAN_PARTICLES 应当是数组')
  assert.equal(typeof m.MAX_AVG_SENTENCE_LEN, 'number')
})

test('chat-api 有 translate（第二段靠它）', async () => {
  const m = await import(LIB + 'chat-api.mjs')
  assert.equal(typeof m.createChatApi, 'function')
  // translate 是实例方法，这里只能确认工厂在；实例行为由 wenyan-relay-chain 那组测
})
