// 分块入库 · 端到端检索命中（2026-12-02 长信息落盘工单 §三判据①：检索能命中中间段）
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ingestChunksToKnowledge, knowledgeFile } from '../lib/long-input.mjs'
import { buildBm25, bm25Scores } from '../lib/hybrid-retrieval.mjs'

const 根们 = []
const 临时根 = () => { const d = mkdtempSync(join(tmpdir(), 'fw-lir-')); 根们.push(d); return d }
process.on('exit', () => { for (const d of 根们) { try { rmSync(d, { recursive: true, force: true }) } catch {} } })

const getText = (it) => [it.title, it.text, it.name, it.meaning].filter(Boolean).join(' ')

test('分块入库：中间段独特词能被 BM25 命中对应块（判据①）', () => {
  const root = 临时根()
  const fill = '这是一段普通填充内容用来把长文撑开好切块。'.repeat(18)
  const text = fill + '这里埋了独特词阿尔法。' + fill + '中间埋了独特词贝塔。' + fill + '末尾埋了独特词伽马。'
  const r = ingestChunksToKnowledge(root, '鱼的笔记/长文/mid.md', text)
  assert.equal(r.ok, true, r.reason)
  const kb = JSON.parse(readFileSync(knowledgeFile(root), 'utf8'))
  const items = kb.items.filter((it) => it.kind === 'doc_chunk')
  assert.ok(items.length > 1, '应切成多块，实际 ' + items.length)
  const idx = buildBm25(items, { getText })
  const scores = bm25Scores(idx, '贝塔')
  assert.ok(scores.size > 0, '「贝塔」没命中任何块')
  let topId = '', top = -1
  for (const [id, s] of scores) if (s > top) { top = s; topId = id }
  const topItem = items.find((it) => it.id === topId)
  assert.ok(topItem && topItem.text.includes('贝塔'), 'top1 不是含「贝塔」的中间段块')
  // 反证：含「阿尔法」的块不含贝塔（说明确实是按内容命中中间段，不是整篇糊在一起）
  const alphaHit = [...bm25Scores(idx, '阿尔法').keys()].map((id) => items.find((it) => it.id === id))
  assert.ok(alphaHit.length > 0 && alphaHit.every((it) => !it.text.includes('贝塔')), '阿尔法块不该含贝塔')
})
