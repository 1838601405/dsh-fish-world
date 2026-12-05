// A11 群绑定会话 · 工具白名单闸（2026-12-05）
//
// 判据（能红）：
//   ① 群绑定会话里：pwsh / write / edit 这类工具一律拒（群友不能间接跑命令/改文件）；
//   ② fish_world 只放 make-image / sticker-pick / sticker-send / web-research；
//      send-file / video / persona / diary 等一律拒；
//   ③ send 只允许发回本群（发别的 chat 拒）；
//   ④ 非群会话（主人私聊）不受这套白名单影响（原行为不变）。
import assert from 'node:assert/strict'
import test from 'node:test'

import { createOutboundGuard } from '../lib/tool-guard.mjs'

const WORLD = {
  chatTargets: () => [
    { chatKey: 'group:111', kind: 'group', enabled: true, sessionId: 'session-g1' },
    { chatKey: 'private:222', kind: 'private', enabled: true, sessionId: 'session-o' },
  ],
  listRelations: () => ({ owner: { qqId: '222' } }),
}

function guardFor(world = WORLD) {
  return createOutboundGuard({ world, activity: null, logger: null })
}
const gAgent = { sessionId: 'session-g1' }
const call = (name, args, agent = gAgent) => ({ name, arguments: args, agent })

test('判据①：群会话里 pwsh / write / edit 一律拒', () => {
  const g = guardFor()
  for (const name of ['pwsh', 'write', 'edit', 'subagent']) {
    assert.ok(g(call(name, {})), `群会话不该放行工具：${name}`)
  }
})

test('判据②：fish_world 只放 做图/表情/检索，send-file/video/persona 全拒', () => {
  const g = guardFor()
  for (const action of ['make-image', 'sticker-pick', 'sticker-send', 'web-research']) {
    assert.equal(g(call('fish_world', { action })), undefined, `应放行：${action}`)
  }
  for (const action of ['send-file', 'video', 'persona', 'diary', 'qzone-post', 'remember', 'pwsh']) {
    assert.ok(g(call('fish_world', { action })), `应该拒：${action}`)
  }
})

test('判据③：send 只能发回本群', () => {
  const g = guardFor()
  assert.equal(g(call('fish_world', { action: 'send', text: 'hi' })), undefined, '不发 chat=默认本群，放行')
  assert.equal(g(call('fish_world', { action: 'send', chat: 'group:111', text: 'hi' })), undefined, '本群放行')
  assert.ok(g(call('fish_world', { action: 'send', chat: 'group:999', text: 'hi' })), '发别的群要拒')
  assert.ok(g(call('fish_world', { action: 'send', chat: 'private:333', text: 'hi' })), '发别人私聊要拒')
})

test('read_image 这类只读工具放行', () => {
  const g = guardFor()
  assert.equal(g(call('read_image', { path: 'x.png' })), undefined)
})

test('判据④：非群会话不受影响（pwsh 放行；send 仍走原有白名单逻辑）', () => {
  const g = guardFor()
  const o = { sessionId: 'session-o' }
  assert.equal(g(call('pwsh', { cmd: 'ls' }, o)), undefined, '主人会话里的 pwsh 不该被群白名单拦')
  // 原有外发闸：非白名单目标仍拒
  assert.ok(g(call('fish_world', { action: 'send', chat: 'group:999', text: 'x' }, o)), '非白名单目标仍拒')
  // 白名单内目标放行
  assert.equal(g(call('fish_world', { action: 'send', chat: 'group:111', text: 'x' }, o)), undefined)
})
