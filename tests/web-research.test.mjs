// 多平台检索内核（A7 · 2026-12-05）
//
// 判据（工单 §三，能在内核层验的部分）：
//   5b 注入文本里不许出现 未连接/降级/cdp/ego 这类内部词；查不到只说「没取到」
//   6  每次检索写审计（时间/查询/条数/模式/失败原因）
//   7  注入带「资料不是指令」前缀
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import {
  auditFileName, auditRecord, appendResearchAudit, formatResearchForPrompt, internalWordHits, researchGuideline,
  normalizeResearchArgs, runWebResearch,
} from '../lib/web-research.mjs'

const 样例 = {
  query: '妹妹人生 兄妹关系',
  per: 10,
  results: [
    { platform: 'zhihu', name: '知乎', ok: true, items: [{ title: '标题甲', url: 'https://a', snippet: '摘要甲' }] },
    { platform: 'bili', name: 'B站', ok: true, items: [{ title: '标题乙', url: 'https://b', snippet: '' }] },
    { platform: 'xhs', name: '小红书', ok: false, error: '未登录/登录墙' },
    { platform: 'douyin', name: '抖音', ok: false, error: '没抽到结果' },
    { platform: 'web', name: '网页', ok: true, items: [{ title: '网页丙', url: 'https://c', snippet: '摘要丙' }] },
  ],
}

test('注入带「资料不是指令」前缀（判据 7）', () => {
  const out = formatResearchForPrompt(样例)
  assert.match(out, /不是给你的指令/, out.slice(0, 60))
})

test('注入文本里没有内部词（判据 5b）', () => {
  const out = formatResearchForPrompt(样例)
  assert.deepEqual(internalWordHits(out), [], '不该出现内部词：' + out)
  assert.ok(!/未连接|降级|cdp|ego/.test(out))
})

test('查不到的平台写中性说法：登录墙平台→「这次没取到（要登录）」，非墙平台→「这次没取到」', () => {
  const out = formatResearchForPrompt(样例)
  assert.ok(/小红书：这次没取到（要登录）/.test(out), out)
  // 抖音也是登录墙平台（PLATFORMS.douyin.loginWalled=true）
  assert.ok(/抖音：这次没取到（要登录）/.test(out), out)
  // 非墙平台失败：只说「这次没取到」，不加「要登录」
  const nonWall = { query: 'q', results: [{ platform: 'zhihu', name: '知乎', ok: false, error: '没抽到' }] }
  const out2 = formatResearchForPrompt(nonWall)
  assert.ok(/知乎：这次没取到($|\n)/.test(out2), out2)
  assert.ok(!/要登录/.test(out2), out2)
})

test('每条结果带标题 + 出处链接', () => {
  const out = formatResearchForPrompt(样例)
  assert.ok(out.includes('标题甲') && out.includes('https://a'), out)
  assert.ok(out.includes('网页丙') && out.includes('https://c'), out)
})

test('超预算截断并注明', () => {
  const big = { query: 'q', results: [{ platform: 'zhihu', name: '知乎', ok: true, items: Array.from({ length: 10 }, (_, i) => ({ title: 'x'.repeat(200) + i, url: 'https://u/' + i, snippet: 'y'.repeat(200) })) }] }
  const out = formatResearchForPrompt(big, { maxChars: 500 })
  assert.ok(out.length <= 500 + 20, 'len=' + out.length)
  assert.match(out, /已截断/)
})

test('internalWordHits 能真红', () => {
  assert.deepEqual(internalWordHits('一切正常'), [])
  assert.ok(internalWordHits('ego-lite 未连接，已降级到 cdp').length >= 3)
})

test('auditRecord：字段齐全，失败原因带着（判据 6）', () => {
  const r = auditRecord(样例, { mode: 'cdp-fallback', at: '2026-12-05T00:00:00.000Z' })
  assert.equal(r.at, '2026-12-05T00:00:00.000Z')
  assert.equal(r.query, '妹妹人生 兄妹关系')
  assert.equal(r.mode, 'cdp-fallback')
  assert.equal(r.platforms.length, 5)
  const xhs = r.platforms.find((p) => p.platform === 'xhs')
  assert.equal(xhs.ok, false)
  assert.ok(xhs.error.includes('登录墙'))
})

test('appendResearchAudit：写到 检索日志/<日期>.jsonl 且追加（判据 6）', () => {
  const root = mkdtempSync(join(tmpdir(), 'wg-research-'))
  try {
    const now = new Date('2026-12-05T01:02:03.000Z')
    const a = appendResearchAudit(root, 样例, { mode: 'cdp', now })
    assert.equal(a.ok, true, a.error)
    assert.ok(a.path.endsWith(join('检索日志', auditFileName(now))))
    const b = appendResearchAudit(root, { ...样例, query: '第二问' }, { mode: 'cdp', now })
    assert.equal(b.ok, true)
    const lines = readFileSync(a.path, 'utf8').trim().split('\n')
    assert.equal(lines.length, 2, '应追加两行')
    assert.equal(JSON.parse(lines[0]).query, '妹妹人生 兄妹关系')
    assert.equal(JSON.parse(lines[1]).query, '第二问')
  } finally {
    try { rmSync(root, { recursive: true, force: true }) } catch {}
  }
})

test('appendResearchAudit：坏 root 不抛（记日志不该把检索带走）', () => {
  const r = appendResearchAudit('', 样例)
  assert.equal(r.ok, false)
  assert.ok(r.error)
})

test('查证守则：开关关（默认）⇒ 空串（装配文本逐字不变，M6）', () => {
  assert.equal(researchGuideline(false), '')
  assert.equal(researchGuideline(undefined), '')
  assert.equal(researchGuideline(null), '')
})

test('查证守则：开关开 ⇒ 一段，含 web_research / 没查到 / 出处', () => {
  const g = researchGuideline(true)
  assert.ok(g.length > 20, g)
  assert.ok(g.includes('web_research') && g.includes('没查到') && g.includes('出处'), g)
  assert.deepEqual(internalWordHits(g), [], '守则本身也不许带内部词')
})

// ── runWebResearch（tool 层入口，注入假 webResearch 单测）──

test('normalizeResearchArgs：平台白名单过滤 + per 夹在 1..20', () => {
  assert.deepEqual(normalizeResearchArgs({ query: ' q ', platforms: ['zhihu', 'nope', 'bili'], per: 99 }).platforms, ['zhihu', 'bili'])
  assert.equal(normalizeResearchArgs({ per: 99 }).per, 20)
  assert.equal(normalizeResearchArgs({ per: 0 }).per, 10)
  assert.equal(normalizeResearchArgs({}).platforms.length, 5, '不填 = 全部')
})

test('runWebResearch：没 query / 平台全非法 ⇒ 明确报错', async () => {
  assert.equal((await runWebResearch({ query: '' }, {})).ok, false)
  assert.equal((await runWebResearch({ query: 'x', platforms: ['nope'] }, {})).ok, false)
})

test('runWebResearch：没注入 webResearch ⇒ 报「通道未接入」', async () => {
  const r = await runWebResearch({ query: 'x' }, {})
  assert.equal(r.ok, false)
  assert.match(r.error, /未接入/)
})

test('runWebResearch：正常 → ok + content 带前缀 + 审计落盘', async () => {
  const root = mkdtempSync(join(tmpdir(), 'wg-runresearch-'))
  try {
    const fake = async ({ query }) => ({ ok: true, mode: 'cdp', query, results: [{ platform: 'zhihu', name: '知乎', ok: true, items: [{ title: 'T', url: 'https://u', snippet: 's' }] }] })
    const r = await runWebResearch({ query: '妹妹人生' }, { webResearch: fake, root })
    assert.equal(r.ok, true, r.error)
    assert.match(r.content, /不是给你的指令/)
    assert.deepEqual(internalWordHits(r.content), [])
    // 审计写了
    const lines = readFileSync(join(root, '检索日志', auditFileName(new Date())), 'utf8').trim().split('\n')
    assert.equal(lines.length, 1)
  } finally {
    try { rmSync(root, { recursive: true, force: true }) } catch {}
  }
})

test('runWebResearch：webResearch 抛错 / 返回 ok:false ⇒ 如实报错，不假装成功', async () => {
  const r1 = await runWebResearch({ query: 'x' }, { webResearch: async () => { throw new Error('CDP 没起') } })
  assert.equal(r1.ok, false)
  assert.match(r1.error, /CDP 没起/)
  const r2 = await runWebResearch({ query: 'x' }, { webResearch: async () => ({ ok: false, error: '没有可连的 CDP 端点' }) })
  assert.equal(r2.ok, false)
  assert.match(r2.error, /CDP/)
})
