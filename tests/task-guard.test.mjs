// C3 自动任务限权（2026-12-02 安全同类二，判据能红）
import assert from 'node:assert/strict'
import test from 'node:test'
import { checkTaskAction, isLocalAction, isOutboundAction } from '../lib/task-guard.mjs'

test('C3：本会话动作不需要授权', () => {
  for (const a of ['reply-session', 'send-session', 'notify-owner', 'write-diary']) {
    assert.equal(checkTaskAction({ action: a }).ok, true, a + ' 应放行')
    assert.equal(isLocalAction(a), true)
  }
})

test('C3：外发动作无主人授权 → 拒（能红：去掉判断就变 ok）', () => {
  for (const a of ['send-other-chat', 'qzone-post', 'qzone-comment', 'browse']) {
    const r = checkTaskAction({ action: a })
    assert.equal(r.ok, false, a + ' 应被拦')
    assert.equal(r.needAuth, true)
    assert.equal(isOutboundAction(a), true)
  }
})

test('C3：外发动作有主人单次授权 → 放行；未登记动作保守按外发处理', () => {
  assert.equal(checkTaskAction({ action: 'qzone-post', authorizedBy: 'owner' }).ok, true)
  assert.equal(checkTaskAction({ action: 'some-new-thing' }).ok, false, '未登记动作默认拦')
  assert.equal(checkTaskAction({ action: 'some-new-thing', authorizedBy: 'owner' }).ok, true)
  assert.equal(checkTaskAction({}).ok, false, '缺动作名应拒')
})
