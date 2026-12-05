// 动作闸（C1）· 单测：群聊来源拒外发 + 目标白名单
import test from 'node:test'
import assert from 'node:assert/strict'
import { createOutboundGuard, sessionIdOf } from '../lib/tool-guard.mjs'

function makeWorld() {
  return {
    chatTargets: () => [
      { chatKey: 'group:100', kind: 'group', sessionId: 'session-group100', enabled: true },
      { chatKey: 'private:9', kind: 'private', sessionId: 'session-private9', enabled: true },
    ],
    listRelations: () => ({ owner: { qqId: '9' } }),
  }
}

const guard = (world = makeWorld()) => createOutboundGuard({ world, activity: { append: () => {} }, logger: { warn: () => {} } })

test('放行：外发到主人私聊 / 白名单群 / 空目标（默认目标）', () => {
  const g = guard()
  assert.equal(g({ name: 'fish_world', arguments: { action: 'send', chat: 'private:9', text: 'hi' } }), undefined)
  assert.equal(g({ name: 'fish_world', arguments: { action: 'send', chat: 'group:100', text: 'hi' } }), undefined)
  assert.equal(g({ name: 'fish_world', arguments: { action: 'send', text: 'hi' } }), undefined)
})

test('拒绝：外发目标不在白名单', () => {
  const g = guard()
  const why = g({ name: 'fish_world', arguments: { action: 'send', chat: 'group:999', text: 'hi' } })
  assert.equal(typeof why, 'string')
  assert.match(why, /白名单/)
})

test('拒绝：群聊会话来源里做外发（来源认得出时）', () => {
  const g = guard()
  const why = g({ name: 'fish_world', arguments: { action: 'send', chat: 'private:9', text: 'hi' }, agent: { sessionId: 'session-group100' } })
  assert.equal(typeof why, 'string')
  // ★ A11：群绑定会话只能发回本群，发到别人的私聊一样要拒。
  assert.match(why, /本群|群里/)
})

test('放行：主人私聊会话来源正常外发', () => {
  const g = guard()
  assert.equal(g({ name: 'fish_world', arguments: { action: 'send', chat: 'private:9', text: 'hi' }, agent: { sessionId: 'session-private9' } }), undefined)
})

test('非外发 action / 非外发工具 / 没有 guard 依赖时都不拦', () => {
  const g = guard()
  assert.equal(g({ name: 'fish_world', arguments: { action: 'status' } }), undefined)
  assert.equal(g({ name: 'read', arguments: { file_path: 'x' } }), undefined)
  assert.equal(g({ name: 'fish_world', arguments: { action: 'send', chat: 'group:999' }, agent: null }), '这个目标不在鱼的关系白名单里，发不过去。')
  assert.equal(g(undefined), undefined)
})

test('sessionIdOf：常见字段名探测', () => {
  assert.equal(sessionIdOf({ sessionId: 's1' }), 's1')
  assert.equal(sessionIdOf({ session: { id: 's2' } }), 's2')
  assert.equal(sessionIdOf({}), '')
  assert.equal(sessionIdOf(null), '')
})
