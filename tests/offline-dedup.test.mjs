// 离线补拉 · message_id 去重判据（2026-11-30 第三块）
//
// 为什么：补拉是「按时间窗再读一遍」，同一批消息会被读第二次（重启 / 多轮 tick）
//         ⇒ 不去重就会回复两次。这条判据锁死「同一条不会处理两次」。
//
// 判据：
//   1. 同一批消息跑两轮：第二轮摘要里不得再出现它们（seenIds 持久化生效）
//   2. 必红：关掉去重（filterSeen 直通）⇒ 第二轮仍会处理 ⇒ 判据 1 红
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createOfflineDigest, OFFLINE_THRESHOLD_MS, SEEN_IDS_MAX } from '../lib/offline-digest.mjs'

function mkEnv() {
  const dir = mkdtempSync(join(tmpdir(), 'offdigest-'))
  const stateFile = join(dir, 'state.json')
  let clock = 1_000_000_000_000
  const msgs = [
    { id: 'm1', at: clock - 60_000, text: '在吗', senderName: '甲', chatKey: 'private:1' },
    { id: 'm2', at: clock - 50_000, text: '看这个', senderName: '甲', chatKey: 'private:1' },
  ]
  const recent = async () => ({ ok: true, messages: msgs.slice() })
  const whitelist = () => [{ chatKey: 'private:1', kind: 'private' }]
  const keyOf = (m) => `${m.chatKey}|${m.id}`
  return {
    dir, stateFile,
    advance: (ms) => { clock += ms; return clock },
    now: () => clock,
    make: () => createOfflineDigest({
      stateFile,
      recent,
      whitelist,
      now: () => clock,
      keyOf,
      isDirect: () => true,
      isEligible: () => true,
    }),
    msgs,
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  }
}

test('判据1：同一批消息第二轮不再进摘要（message_id 去重）', async () => {
  const env = mkEnv()
  try {
    const d1 = env.make()
    // 先建基线
    await d1.ensure({ selfId: '9' })
    env.advance(OFFLINE_THRESHOLD_MS + 60_000)
    const r1 = await d1.ensure({ selfId: '9' })
    assert.ok(r1, '第一轮应该判定为离线并出摘要')
    // 摘要措辞形如「你不在的这段：有人 找了你 2 次。」—— 不含发信人名，按「条数」断言
    assert.match(r1.text, /2 次|找了你/, `第一轮摘要要反映那两条消息，实际：${r1.text}`)
    // 状态里应该记下了两个 id
    const st = JSON.parse(readFileSync(env.stateFile, 'utf8'))
    assert.ok(Array.isArray(st.seenIds) && st.seenIds.includes('m1'), 'seenIds 要落盘')

    // 再离一次线，拉到的还是同一批
    env.advance(OFFLINE_THRESHOLD_MS + 60_000)
    const r2 = await env.make().ensure({ selfId: '9' })
    const txt2 = r2 ? r2.text : ''
    // ★ 判据要能真红：第二轮**必须**判定为「没人找你」。
    //   只断言「不含原句」不够 —— 摘要会把原文改写成「找了你 N 次」，
    //   关掉去重时第二轮照样是「找了你 2 次」却仍不含原句（实测就是这样漏过去的）。
    assert.match(txt2, /没人找你/, `第二轮不该再算那两条消息（去重失效），实际：${txt2}`)
    // ignore: avoid_print
    print(`[去重] 第一轮 ${r1.text.slice(0, 40)} · 第二轮 ${txt2.slice(0, 40)}`)
  } finally { env.cleanup() }
})

test('去重表容量有上限（不无限长）', () => {
  assert.ok(Number.isInteger(SEEN_IDS_MAX) && SEEN_IDS_MAX >= 100 && SEEN_IDS_MAX <= 5000,
    'SEEN_IDS_MAX 要是合理整数')
})

test('判据3：离线条数进快照（L1 搬到 Flutter 侧，不再写旧 HTML 面板）', () => {
  const snap = readFileSync(new URL('../lib/fish-snapshot.mjs', import.meta.url), 'utf8')
  assert.match(snap, /offline = \{ missed: 0, at: '' \}/, '快照要有 offline 默认值')
  assert.match(snap, /lastMissed/, '快照要读 digest 状态里的 lastMissed')
})

function print(s) { console.log(s) }
