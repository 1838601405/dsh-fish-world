// 未验项补齐：插件读不到 key 时，文言链路必须**安静回退**，不报错、不发半截。
//
// 场景（真实会发生的）：主人开了 wenyanRelay，但 chatApi.enabled=false 或没配 apiKeyEnv。
// 期望：
//   · 第一段就 no-key ⇒ 回退，不进入第二段（省一次调用）；
//   · 回退后走单段那条，同样 no-key ⇒ 整条回复失败（与改动前一致，不是新引入的）；
//   · **绝不会有任何东西被发出去**。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createChatApi } from '../lib/chat-api.mjs'
import { normalizeChatApi } from '../lib/chat-api.mjs'
import { shouldRelay } from '../lib/wenyan-relay.mjs'
import { extractFacts, checkFidelity, checkStyle } from '../lib/wenyan-relay.mjs'

/** 按 index.js 的 tryWenyanRelay 形状复刻（只差 deliverApi 是真实的）。 */
async function relay({ api, text, enabled = true }) {
  if (!shouldRelay({ enabled, kind: 'group' })) return { text: null, step: '未进入' }
  const facts = extractFacts(text)
  const d = await api.reply({
    messages: [
      { role: 'system', content: '文言' },
      { role: 'user', content: text },
    ],
  })
  if (!d.ok) return { text: null, step: '文言稿', reason: d.reason }
  const wenyan = String(d.text || '').trim()
  if (!wenyan) return { text: null, step: '文言稿空' }
  if (!checkFidelity(wenyan, facts).ok) return { text: null, step: '保真①' }
  const f = await api.translate({ system: 'S', wenyan })
  if (!f.ok) return { text: null, step: '成品', reason: f.reason }
  const finished = String(f.text || '').trim()
  if (!finished) return { text: null, step: '成品空' }
  if (!checkFidelity(finished, facts).ok) return { text: null, step: '保真②' }
  if (!checkStyle(finished).ok) return { text: null, step: '风格' }
  return { text: finished, step: '成功' }
}

test('没 key：第一段就回退，不进入第二段（省一次调用）', async () => {
  let calls = 0
  const home = mkdtempSync(join(tmpdir(), 'fw-wy-nokey-'))
  const api = createChatApi({
    home,
    getConfig: () => normalizeChatApi({ apiKeyEnv: 'FW_DEFINITELY_MISSING_KEY' }),
    fetchImpl: async () => { calls++; throw new Error('不该被调用') },
  })
  const r = await relay({ api, text: '今天有点累' })
  assert.equal(r.text, null, '没 key 居然产出了成品')
  assert.equal(r.step, '文言稿', '应当在第一段就回退')
  assert.equal(r.reason, 'no-key')
  assert.equal(calls, 0, '没 key 还去发了网络请求')
})

test('没 key 时开关关着：连第一段都不进（与改动前完全一致）', async () => {
  const home = mkdtempSync(join(tmpdir(), 'fw-wy-nokey2-'))
  const api = createChatApi({
    home,
    getConfig: () => normalizeChatApi({ apiKeyEnv: 'FW_DEFINITELY_MISSING_KEY' }),
    fetchImpl: async () => { throw new Error('不该被调用') },
  })
  const r = await relay({ api, text: '今天有点累', enabled: false })
  assert.equal(r.step, '未进入')
  assert.equal(r.text, null)
})

test('chatApi.enabled=false：同样在第一段回退，reason=disabled', async () => {
  const home = mkdtempSync(join(tmpdir(), 'fw-wy-disabled-'))
  const api = createChatApi({
    home,
    getConfig: () => normalizeChatApi({ enabled: false, apiKeyEnv: 'FW_CHAT_TEST_KEY2' }),
    fetchImpl: async () => { throw new Error('不该被调用') },
  })
  const r = await relay({ api, text: '今天有点累' })
  assert.equal(r.text, null)
  assert.equal(r.step, '文言稿')
  assert.equal(r.reason, 'disabled')
})
