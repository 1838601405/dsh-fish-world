// /world/wenyan 只读状态的判据（2026-12-01 工单七）
//
// 这里不拉整个 HTTP 栈，只按 handler 的形状复刻取数逻辑：
// 断言「开关值读的是 qq.outbound.wenyanRelay」「回退原因从 [文言] 记录里取」。
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { normalizeConfig } from '../lib/config.mjs'

/** 复刻 http.mjs 里 worldWenyan 的取数（同一套判断）。 */
function wenyanStatus({ config, items }) {
  const enabled = (() => {
    try { return config?.qq?.outbound?.wenyanRelay === true } catch { return false }
  })()
  const 文言 = (items || []).filter((x) => String(x?.text || '').includes('[文言]'))
  const 回退 = 文言.find((x) => String(x.text || '').includes('回退'))
  const 成功 = 文言.find((x) => String(x.text || '').includes('两段成功'))
  return {
    enabled,
    last: 文言[0] ? { text: String(文言[0].text || '') } : null,
    lastFallback: 回退 ? { text: String(回退.text || '') } : null,
    lastSuccess: 成功 ? { text: String(成功.text || '') } : null,
  }
}

test('开关值读的是 qq.outbound.wenyanRelay（不是平台镜像键）', () => {
  const on = normalizeConfig({ qq: { outbound: { wenyanRelay: true } } })
  const off = normalizeConfig({})
  assert.equal(wenyanStatus({ config: on, items: [] }).enabled, true)
  assert.equal(wenyanStatus({ config: off, items: [] }).enabled, false, '默认必须是关')
})

test('最近回退原因：从 [文言] 记录里取，取不到就是 null', () => {
  const items = [
    { text: '[文言] 回退（保真①）：缺数字「42」 ⇒ 走单段' },
    { text: '在 group:1 回：别的话' },
  ]
  const s = wenyanStatus({ config: normalizeConfig({}), items })
  assert.ok(s.lastFallback, '应该取到回退那条')
  assert.ok(s.lastFallback.text.includes('保真①'))
  assert.equal(s.lastSuccess, null, '没有成功记录就该是 null')
})

test('两段成功记录能被识别', () => {
  const items = [{ text: '[文言] 两段成功 · 文言稿 800ms / 成品 900ms · 总 1700ms' }]
  const s = wenyanStatus({ config: normalizeConfig({}), items })
  assert.ok(s.lastSuccess)
  assert.equal(s.lastFallback, null)
})

test('没有任何文言记录 → last / lastFallback / lastSuccess 全 null（面板显示「还没有文言记录」）', () => {
  const s = wenyanStatus({ config: normalizeConfig({}), items: [{ text: '普通记录' }] })
  assert.equal(s.last, null)
  assert.equal(s.lastFallback, null)
  assert.equal(s.lastSuccess, null)
})

test('非 [文言] 的记录不会被误当文言状态', () => {
  const items = [{ text: '[outbound] group:1 回退过一句' }]
  const s = wenyanStatus({ config: normalizeConfig({}), items })
  assert.equal(s.last, null, '没有 [文言] 前缀就不该被算进来')
})
