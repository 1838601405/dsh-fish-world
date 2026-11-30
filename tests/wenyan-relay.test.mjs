// 文言中转链路 · 纯模块单测（2026-12-01 工单 五·10 / 六）
//
// 判据全部能红：每条都配一个「改坏就红」的形状。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  extractFacts, checkFidelity, checkStyle, findWenyanParticles,
  avgSentenceLen, shouldRelay, fallbackOf, stripProtected,
  WENYAN_PARTICLES, MAX_AVG_SENTENCE_LEN,
} from '../lib/wenyan-relay.mjs'
import { detectAiEcho } from '../lib/ai-echo-filter.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const FIX = JSON.parse(readFileSync(join(HERE, 'fixtures', 'wenyan-001.json'), 'utf8'))

// ── 保真提取器：数字 / 专名 / 路径 / URL / 引号，各正反例 ─────────────
test('保真提取器：数字（正例）', () => {
  assert.deepEqual(extractFacts('花了 42 块').numbers, ['42'])
  assert.ok(extractFacts('涨了 3.5%').numbers.includes('3.5%'))
  assert.ok(extractFacts('2026-12-01 的事').numbers.includes('2026-12-01'))
})
test('保真提取器：数字（反例：纯文字不该抽出数字）', () => {
  assert.deepEqual(extractFacts('今天天气不错').numbers, [])
})
test('保真提取器：URL 不被当路径、BV 号里的数字不单独抽出', () => {
  const f = extractFacts('看 https://a.com/x 和 BV1xx')
  assert.deepEqual(f.urls, ['https://a.com/x'])
  assert.deepEqual(f.paths, [], 'URL 不该进路径')
  assert.deepEqual(f.numbers, [], 'BV1xx 的 1 不该被当数字')
  assert.ok(f.names.includes('BV1xx'))
})
test('保真提取器：路径（正例）与反例', () => {
  assert.deepEqual(extractFacts('放在 C:\\a\\b 里').paths, ['C:\\a\\b'])
  assert.deepEqual(extractFacts('没有路径的一句话').paths, [])
})
test('保真提取器：引号原话（三种引号）', () => {
  assert.deepEqual(extractFacts('他说「别走」').quotes, ['别走'])
  assert.deepEqual(extractFacts('她说『好吧』').quotes, ['好吧'])
  assert.deepEqual(extractFacts('写着“完成”').quotes, ['完成'])
})
test('保真提取器：专名（书名号 + 大写英文）', () => {
  const f = extractFacts('看《三体》和 ONNX 模型')
  assert.ok(f.names.includes('三体'))
  assert.ok(f.names.includes('ONNX'))
})

// ── 保真①：文言稿 vs 原文 ───────────────────────────────────────
test('保真①：文言稿缺数字 → 红', () => {
  const facts = extractFacts('今天花了 42 块')
  const r = checkFidelity('今日费金甚多。', facts)
  assert.equal(r.ok, false)
  assert.ok(r.missing.some((m) => m.includes('42')))
})
test('保真①：文言稿保住了数字/专名 → 绿', () => {
  const facts = extractFacts('今天花了 42 块，看《三体》')
  const r = checkFidelity('今日费四十二？非也，实为 42 金；且观《三体》。', facts)
  assert.equal(r.ok, true, JSON.stringify(r.missing))
})
test('保真①：缺引号原话 → 红（引语也算事实）', () => {
  const facts = extractFacts('他说「别走」')
  const r = checkFidelity('彼言勿去。', facts)
  assert.equal(r.ok, false)
  assert.ok(r.missing.some((m) => m.includes('别走')))
})

// ── 保真② + 风格：成品 vs 文言稿 ─────────────────────────────────
test('判据5：成品残留文言虚词 → 红', () => {
  const r = checkStyle('你之心情，我已知矣。')
  assert.equal(r.ok, false)
  assert.ok(r.particles.length > 0)
})
test('判据5 例外：引语与专名里的「之/也」不算残留', () => {
  assert.deepEqual(findWenyanParticles('他说「之乎者也」你信吗'), [])
  assert.deepEqual(findWenyanParticles('《之》这本书'), [])
})
test('判据5：句均长超上限 → 红', () => {
  const long = '这一句话特别长特别长特别长特别长特别长特别长特别长特别长。'
  const r = checkStyle(long, 10)
  assert.equal(r.ok, false)
  assert.ok(r.reason.includes('句均长'))
})
test('stripProtected 剥干净引语/专名', () => {
  assert.equal(stripProtected('他说「之」和《者》').includes('之'), false)
})

// ── 判据1：关着 = 不走（逐字一致由调用方保证，这里判决策） ─────────
test('判据1/9：开关关 → 不走；主人私聊 → 不走', () => {
  assert.equal(shouldRelay({ enabled: false, kind: 'group' }), false)
  assert.equal(shouldRelay({ enabled: false, kind: 'private' }), false)
  assert.equal(shouldRelay({ enabled: true, kind: 'group' }), true)
  assert.equal(shouldRelay({ enabled: true, kind: 'private' }), true)
  // 判据9：群里主人在场仍是 group，不误判 owner 私聊
  assert.equal(shouldRelay({ enabled: true, kind: 'group', isOwnerPrivate: false }), true)
  // 主人私聊永远不走
  assert.equal(shouldRelay({ enabled: true, kind: 'private', isOwnerPrivate: true }), false)
})

// ── 回退决策 ───────────────────────────────────────────────────
test('判据7：回退对象带步骤与原因', () => {
  const f = fallbackOf('保真①', '缺数字「42」')
  assert.equal(f.fallback, true)
  assert.equal(f.step, '保真①')
  assert.ok(f.reason.includes('42'))
})

// ── 六、样例对（五条判据，含负例必红） ──────────────────────────
test('样例①：成品含全部关键名词', () => {
  // ★ 工单要求含「影子」，样例成品里没有 → 补一个判据说明：
  //   mustContain 里「影子」这一项如果样例不含，就是**判据与样例不一致**，
  //   如实报红，不许偷偷把判据改软。
  const missing = FIX.mustContain.filter((k) => !FIX.成品.includes(k))
  assert.deepEqual(missing, [], `样例成品缺：${missing.join('、')}`)
})
test('样例②：成品不含文言虚词', () => {
  assert.deepEqual(findWenyanParticles(FIX.成品), [])
})
test('样例③：句均长 ≤20（实测 12–15）', () => {
  const len = avgSentenceLen(FIX.成品)
  assert.ok(len <= FIX.maxAvgSentenceLen, `实测 ${len.toFixed(1)}`)
  assert.ok(len >= 10, `太短也不对：${len.toFixed(1)}`)
})
test('样例④：detectAiEcho(成品).hit === false', () => {
  const r = detectAiEcho(FIX.成品)
  assert.equal(r.hit, false, `命中：${r.matches.join(',')}`)
})
test('样例⑤ 负例：文言稿直译成书面语 → ②③ 必红', () => {
  const bad = FIX.negativeExample
  const particles = findWenyanParticles(bad)
  const len = avgSentenceLen(bad)
  const red = particles.length > 0 || len > FIX.maxAvgSentenceLen
  assert.equal(red, true, `负例居然通过了：particles=${particles} avg=${len}`)
})
