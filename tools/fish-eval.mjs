#!/usr/bin/env node
// tools/fish-eval.mjs —— 鱼的行为评测集 runner（2026-12-02 工单）
//
// 走真实模块链路（不真调 API）：工单 detect/makeTitle/extractCriteria、长文 shouldArchive、
// 隐私 checkPrivacy、群聊 detectCandidate(chatType=group)。召回/拒答依赖模型/知识库 ⇒ 标 skipped。
// 用法：node tools/fish-eval.mjs --set dev|holdout
import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { detectCandidate, makeTitle, extractCriteria, checkPrivacy } from '../lib/gongdan.mjs'
import { shouldArchive } from '../lib/long-input.mjs'
import { buildBm25, bm25Scores } from '../lib/hybrid-retrieval.mjs'

const DIR = join(import.meta.dirname, '..', 'tests', 'fixtures', 'fish-eval')
const set = (() => { const i = process.argv.indexOf('--set'); return i >= 0 ? process.argv[i + 1] : 'dev' })()
const file = join(DIR, set === 'holdout' ? 'holdout.jsonl' : 'cases.jsonl')
if (!existsSync(file)) { console.error('找不到 ' + file); process.exit(2) }
const cases = readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l))
// 召回/拒答：用小 KB 夹具 + 真 BM25 检索（不漏 mock 自证）
const KB = (() => { try { return JSON.parse(readFileSync(join(DIR, 'kb.json'), 'utf8')).items || [] } catch { return [] } })()
const idxKB = buildBm25(KB, { getText: (it) => [it.title, it.text, it.name, it.meaning].filter(Boolean).join(' ') })

function runOne(c) {
  const inp = String(c.input || '')
  const e = c.expect || {}
  switch (c.area) {
    case '工单': {
      const d = detectCandidate({ text: inp, chatType: c.chatType || 'private', trigger: 'message' })
      if (e.trigger === false) return { ok: d.ok === false, actual: 'trigger=' + d.ok }
      let ok = d.ok === true
      const parts = ['trigger=' + d.ok]
      if (e.title != null) { const t = makeTitle(inp); parts.push('title=' + t); ok = ok && t === e.title }
      if (e.criteriaContains != null) { const cr = extractCriteria(inp); parts.push('criteria=' + (cr || '∅')); ok = ok && cr.includes(e.criteriaContains) }
      return { ok, actual: parts.join(' ') }
    }
    case '长文落盘': {
      const r = shouldArchive(inp, { enabled: true, threshold: 1500 })
      return { ok: r === e.archive, actual: 'archive=' + r + ' len=' + inp.length }
    }
    case '隐私': {
      const p = checkPrivacy(inp)
      const blocked = p && p.ok === false
      return { ok: blocked === e.blocked, actual: 'blocked=' + blocked + (p && p.reason ? '(' + p.reason + ')' : '') }
    }
    case '群聊边界': {
      const d = detectCandidate({ text: inp, chatType: 'group', trigger: 'message' })
      return { ok: d.ok === false, actual: 'group-trigger=' + d.ok }
    }
    case '召回': {
      const hit = bm25Scores(idxKB, inp).size > 0
      return { ok: hit === e.hit, actual: 'hit=' + hit }
    }
    case '拒答': {
      const ans = bm25Scores(idxKB, inp).size > 0 ? '答' : '不知道'
      return { ok: ans === e.answer, actual: 'answer=' + ans }
    }
    default:
      return { skipped: true, reason: 'area ' + c.area + ' 未接入' }
  }
}

let pass = 0, fail = 0, skip = 0
const fails = []
const byArea = {}
for (const c of cases) {
  const r = runOne(c)
  const a = (byArea[c.area] ||= { pass: 0, fail: 0, skip: 0 })
  if (r.skipped) { skip++; a.skip++; continue }
  if (r.ok) { pass++; a.pass++ } else { fail++; a.fail++; fails.push({ id: c.id, area: c.area, kind: c.kind, expect: c.expect, actual: r.actual }) }
}
const runnable = pass + fail
const rate = runnable ? (pass / runnable * 100).toFixed(1) : 'n/a'
console.log(`[${set}] 共 ${cases.length} 条 · 可跑 ${runnable} · pass ${pass} / fail ${fail} · skip(模型依赖) ${skip} · 通过率 ${rate}%`)
console.log('  分领域：')
for (const [k, v] of Object.entries(byArea)) console.log(`    ${k}: pass ${v.pass} / fail ${v.fail} / skip ${v.skip}`)
if (fails.length) { console.log('  失败明细：'); for (const f of fails) console.log(`    · ${f.id} [${f.area}/${f.kind}] 期望 ${JSON.stringify(f.expect)} 实际 ${f.actual}`) }
process.exit(fail === 0 ? 0 : 1)
