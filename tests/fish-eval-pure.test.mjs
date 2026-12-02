// 行为评测集 · 纯函数层进 run-tests（2026-12-02 工单 判据5）
// 只跑 工单/长文落盘/隐私/群聊边界 四个能走真模块的领域；召回/拒答依赖模型，跳过。
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { detectCandidate, makeTitle, extractCriteria, checkPrivacy } from '../lib/gongdan.mjs'
import { shouldArchive } from '../lib/long-input.mjs'
import { buildBm25, bm25Scores } from '../lib/hybrid-retrieval.mjs'

const DIR = join(import.meta.dirname, 'fixtures', 'fish-eval')
const load = (f) => readFileSync(join(DIR, f), 'utf8').split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l))
const KB = (() => { try { return JSON.parse(readFileSync(join(DIR, 'kb.json'), 'utf8')).items || [] } catch { return [] } })()
const idxKB = buildBm25(KB, { getText: (it) => [it.title, it.text, it.name, it.meaning].filter(Boolean).join(' ') })

function pureOk(c) {
  const inp = String(c.input || '')
  const e = c.expect || {}
  if (c.area === '工单') {
    const d = detectCandidate({ text: inp, chatType: c.chatType || 'private', trigger: 'message' })
    if (e.trigger === false) return d.ok === false
    let ok = d.ok === true
    if (e.title != null) ok = ok && makeTitle(inp) === e.title
    if (e.criteriaContains != null) ok = ok && extractCriteria(inp).includes(e.criteriaContains)
    return ok
  }
  if (c.area === '长文落盘') return shouldArchive(inp, { enabled: true, threshold: 1500 }) === e.archive
  if (c.area === '隐私') return ((checkPrivacy(inp) && checkPrivacy(inp).ok === false)) === e.blocked
  if (c.area === '群聊边界') return detectCandidate({ text: inp, chatType: 'group', trigger: 'message' }).ok === false
  if (c.area === '召回') return (bm25Scores(idxKB, inp).size > 0) === e.hit
  if (c.area === '拒答') return (bm25Scores(idxKB, inp).size > 0 ? '答' : '不知道') === e.answer
  return null // 未知领域：跳过
}

for (const [name, file] of [['开发集', 'cases.jsonl'], ['留出集', 'holdout.jsonl']]) {
  test(`行为评测 · ${name}纯函数层全过（召回/拒答跳过）`, () => {
    const cases = load(file)
    const fails = []
    for (const c of cases) {
      const r = pureOk(c)
      if (r === null) continue
      if (!r) fails.push(c.id + '[' + c.area + ']')
    }
    assert.deepEqual(fails, [], '失败：' + fails.join(', '))
  })
}
