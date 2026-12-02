// B1 高危动作二次确认（2026-12-02 安全同类二，判据能红）
import assert from 'node:assert/strict'
import test from 'node:test'
import { checkConfirm, needsConfirm, DEFAULT_CONFIRM_ACTIONS } from '../lib/confirm-guard.mjs'

test('B1：高危动作不带 confirm → needConfirm（能红：去掉校验就变 ok）', () => {
  const r = checkConfirm({ action: 'fish-profile' })
  assert.equal(r.ok, false)
  assert.equal(r.needConfirm, true)
  assert.match(r.error, /确认/)
})

test('B1：带 confirm=<动作名> 或 true → 放行', () => {
  assert.equal(checkConfirm({ action: 'fish-profile', confirm: 'fish-profile' }).ok, true)
  assert.equal(checkConfirm({ action: 'config-write', confirm: true }).ok, true)
  assert.equal(checkConfirm({ action: 'fish-profile', confirm: 'wrong-action' }).ok, false, 'confirm 值不对不算确认')
})

test('B1：非高危动作不需要确认；confirmActions=false 全关；数组=自定义集合', () => {
  assert.equal(checkConfirm({ action: 'read-status' }).ok, true, '普通动作不该要确认')
  assert.equal(checkConfirm({ action: 'fish-profile', confirmActions: false }).ok, true, '关掉确认')
  assert.equal(needsConfirm('qzone-post', ['qzone-post']), true)
  assert.equal(needsConfirm('fish-profile', ['qzone-post']), false, '不在自定义集合里就不要确认')
})

test('B1：默认集合覆盖改绑定/改配置/删数据/发空间/评论', () => {
  for (const a of ['fish-profile', 'config-write', 'data-delete', 'qzone-post', 'qzone-comment']) {
    assert.ok(DEFAULT_CONFIRM_ACTIONS.includes(a), a + ' 应在默认确认集合里')
    assert.equal(checkConfirm({ action: a }).needConfirm, true)
  }
})
