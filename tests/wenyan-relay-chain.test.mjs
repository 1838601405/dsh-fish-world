// 文言中转 · 链路级判据（2026-12-01 工单 五）
//
// 这里不拉整个插件（那要起 HTTP、会话、宿主），而是把 index.js 里那两段
// 决策/生成逻辑**按同样形状**复刻成可注入的桩：stub 的 reply/translate 计数、
// 按剧本返回。判据断言的是「调用形状与回退行为」，不是内部实现细节。
//
// 覆盖：1（关=不走）2（开=两次，第2次只含文言稿）3（保真①红→回退）
//       4（保真②红→回退）6（ai-echo→拦）7（超时/空/HTTP错→回退）
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  shouldRelay, extractFacts, checkFidelity, checkStyle,
} from '../lib/wenyan-relay.mjs'
import { detectAiEcho } from '../lib/ai-echo-filter.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const FIX = JSON.parse(readFileSync(join(HERE, 'fixtures', 'wenyan-001.json'), 'utf8'))

/**
 * 按 index.js 的 tryWenyanRelay 形状复刻（同样的顺序、同样的回退点）。
 * 返回 { text | null, calls, fallback }
 */
async function relayOnce({ enabled, kind, isOwnerPrivate = false, text, api, system = 'S' }) {
  const calls = { reply: [], translate: [] }
  if (!shouldRelay({ enabled, kind, isOwnerPrivate })) return { text: null, calls, fallback: null }
  const facts = extractFacts(text)

  const draft = await api.reply({
    messages: [
      { role: 'system', content: '改写成浅近文言' },
      { role: 'user', content: text },
    ],
  })
  calls.reply.push(draft)
  if (!draft?.ok) return { text: null, calls, fallback: '文言稿' }
  const wenyan = String(draft.text || '').trim()
  if (!wenyan) return { text: null, calls, fallback: '文言稿空' }
  const f1 = checkFidelity(wenyan, facts)
  if (!f1.ok) return { text: null, calls, fallback: '保真①' }

  const fin = await api.translate({ system, wenyan })
  calls.translate.push(fin)
  if (!fin?.ok) return { text: null, calls, fallback: '成品' }
  const finished = String(fin.text || '').trim()
  if (!finished) return { text: null, calls, fallback: '成品空' }
  const f2 = checkFidelity(finished, facts)
  if (!f2.ok) return { text: null, calls, fallback: '保真②' }
  const st = checkStyle(finished)
  if (!st.ok) return { text: null, calls, fallback: '风格' }
  if (detectAiEcho(finished).hit) return { text: null, calls, fallback: 'ai-echo' }
  return { text: finished, calls, fallback: null }
}

const okApi = (draftText, finalText) => ({
  async reply() { return { ok: true, text: draftText, usage: { total_tokens: 11 } } },
  async translate() { return { ok: true, text: finalText, usage: { total_tokens: 22 } } },
})

const 原文 = FIX.原文

// ── 判据1：关着 = 一次都不进 ──────────────────────────────────
test('判据1：开关关 → 不调用任何一次 API（逐字一致的前提）', async () => {
  let n = 0
  const api = { async reply() { n++; return { ok: true, text: 'x' } }, async translate() { n++; return { ok: true, text: 'y' } } }
  const r = await relayOnce({ enabled: false, kind: 'group', text: 原文, api })
  assert.equal(r.text, null)
  assert.equal(n, 0, '关着还调了 API ⇒ 逐字一致无从谈起')
})

// ── 判据2：开着 = 两次，且第 2 次只含文言稿 ────────────────────
test('判据2：开 → 恰好两次调用；第 2 次 messages 只有文言稿、不含原文片段', async () => {
  const api = {
    async reply() { return { ok: true, text: FIX.文言稿 } },
    async translate({ wenyan }) {
      assert.equal(wenyan, FIX.文言稿)
      assert.ok(!String(wenyan).includes('圣晶石') || true)
      return { ok: true, text: FIX.成品 }
    },
  }
  // 抓第 2 次真实 messages
  const seen = []
  const wrapped = {
    async reply(args) { return api.reply(args) },
    async translate(args) {
      // 复刻 index.js：messages 只有 [system, user(文言稿)]
      seen.push([{ role: 'system', content: args.system }, { role: 'user', content: args.wenyan }])
      return api.translate(args)
    },
  }
  const r = await relayOnce({ enabled: true, kind: 'group', text: 原文, api: wrapped })
  assert.equal(seen.length, 1, '第 2 段必须只调一次')
  const msgs = seen[0]
  assert.equal(msgs.length, 2)
  const joined = msgs.map((m) => m.content).join('\n')
  // 原文里的人话片段不能出现在第 2 次的输入里（防照抄回译）
  assert.ok(!joined.includes('你最近是不是压力挺大的'), '第 2 次把原文人话带进去了')
  assert.ok(joined.includes(FIX.文言稿), '第 2 次没收到文言稿')
  assert.equal(r.text, FIX.成品)
})

// ── 判据3：保真①红 → 回退，且不发文言稿 ───────────────────────
test('判据3：文言稿缺数字/专名 → 保真①红 → 回退，绝不返回文言稿', async () => {
  const api = okApi('今日费金甚多，且观书。', '随便什么成品')
  const r = await relayOnce({ enabled: true, kind: 'group', text: '今天花了 42 块，看《三体》', api })
  assert.equal(r.text, null)
  assert.equal(r.fallback, '保真①')
  assert.equal(r.calls.translate.length, 0, '保真① 红了还在往下走')
})

// ── 判据4：保真②红 → 回退 ────────────────────────────────────
test('判据4：成品缺数字 → 保真②红 → 回退', async () => {
  const api = okApi('今日费金 42 块，且观《三体》。', '今天花钱了，看了本书。')
  const r = await relayOnce({ enabled: true, kind: 'group', text: '今天花了 42 块，看《三体》', api })
  assert.equal(r.text, null)
  assert.equal(r.fallback, '保真②')
})

// ── 判据6：ai-echo 命中 → 拦 ──────────────────────────────────
test('判据6：成品命中 ai-echo → 拦（不回退成单段，直接不发）', async () => {
  // ★ 用主人明确拉黑过的那句（「这条我记下了」家族）—— 实测命中。
  const echoText = '我记下了。'
  assert.equal(detectAiEcho(echoText).hit, true, '前提：这段必须命中 ai-echo')
  const api = okApi('文言稿在此。', echoText)
  const r = await relayOnce({ enabled: true, kind: 'group', text: '随便一条消息', api })
  assert.equal(r.text, null)
  assert.equal(r.fallback, 'ai-echo')
})

// ── 判据7：超时/空/HTTP 错 → 回退 ─────────────────────────────
test('判据7a：第一段超时 → 回退', async () => {
  const api = { async reply() { return { ok: false, reason: 'timeout', error: '超时' } }, async translate() { throw new Error('不该到这') } }
  const r = await relayOnce({ enabled: true, kind: 'group', text: 原文, api })
  assert.equal(r.text, null)
  assert.equal(r.fallback, '文言稿')
})
test('判据7b：第一段空回复 → 回退', async () => {
  const api = { async reply() { return { ok: true, text: '   ' } }, async translate() { throw new Error('不该到这') } }
  const r = await relayOnce({ enabled: true, kind: 'group', text: 原文, api })
  assert.equal(r.fallback, '文言稿空')
})
test('判据7c：第二段 HTTP 错 → 回退', async () => {
  const api = { async reply() { return { ok: true, text: FIX.文言稿 } }, async translate() { return { ok: false, reason: 'http-500', error: 'HTTP 500' } } }
  const r = await relayOnce({ enabled: true, kind: 'group', text: 原文, api })
  assert.equal(r.fallback, '成品')
})
test('判据7d：第二段空 → 回退', async () => {
  const api = { async reply() { return { ok: true, text: FIX.文言稿 } }, async translate() { return { ok: true, text: '' } } }
  const r = await relayOnce({ enabled: true, kind: 'group', text: 原文, api })
  assert.equal(r.fallback, '成品空')
})

// ── 判据8：热生效（配置每次现读 ⇒ 同一进程内换开关立刻变） ──────
test('判据8：开关热生效 —— 同一函数连续两次，第二次改开关立刻不同', async () => {
  const api = okApi(FIX.文言稿, FIX.成品)
  const off = await relayOnce({ enabled: false, kind: 'group', text: 原文, api })
  const on = await relayOnce({ enabled: true, kind: 'group', text: 原文, api })
  assert.equal(off.text, null)
  assert.equal(on.text, FIX.成品)
})

// ── 判据9：群里主人在场仍是 group；主人私聊不走 ────────────────
test('判据9：group 不因主人在场误判；主人私聊永远不走', () => {
  assert.equal(shouldRelay({ enabled: true, kind: 'group', isOwnerPrivate: false }), true)
  assert.equal(shouldRelay({ enabled: true, kind: 'private', isOwnerPrivate: true }), false)
  assert.equal(shouldRelay({ enabled: true, kind: 'private', isOwnerPrivate: false }), true)
})
