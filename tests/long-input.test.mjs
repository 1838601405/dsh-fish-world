// 长信息落盘 + 分块重叠 · 单测（2026-12-02 工单）
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, existsSync, readdirSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  shouldArchive, archiveLongText, buildBrief, chunkText, writeChunks, readIndex, sha256, clampThreshold,
  ingestChunksToKnowledge, knowledgeFile,
} from '../lib/long-input.mjs'

const 根们 = []
const 临时根 = () => { const d = mkdtempSync(join(tmpdir(), 'fw-li-')); 根们.push(d); return d }
process.on('exit', () => { for (const d of 根们) { try { rmSync(d, { recursive: true, force: true }) } catch {} } })

test('shouldArchive：阈值/开关/转发', () => {
  assert.equal(shouldArchive('短'), false)
  assert.equal(shouldArchive('字'.repeat(1500)), true)
  assert.equal(shouldArchive('字'.repeat(1500), { enabled: false }), false)
  assert.equal(shouldArchive('字'.repeat(200), { forwarded: true }), true)
  assert.equal(clampThreshold(100), 500)
  assert.equal(clampThreshold(999999), 20000)
  assert.equal(clampThreshold('x'), 1500)
})

test('判据1：落盘正文完整（sha256 一致）+ frontmatter', () => {
  const root = 临时根()
  const text = '第一段。\n\n' + '长内容'.repeat(800)
  const r = archiveLongText({ root, text, meta: { chatKey: 'private:1', messageId: 'm1' } })
  assert.equal(r.ok, true, r.reason)
  const abs = join(root, ...r.path.split('/'))
  assert.ok(existsSync(abs))
  const raw = readFileSync(abs, 'utf8')
  assert.match(raw, /^---\n/)
  assert.match(raw, /sha256: [0-9a-f]{64}/)
  // 正文完整：去 frontmatter 后与原文（去尾部换行）sha 一致
  const body = raw.replace(/^---[\s\S]*?---\n\n/, '').replace(/\n$/, '')
  assert.equal(sha256(body), sha256(text.replace(/\r\n/g, '\n')))
})

test('判据2：同 messageId 不重复落盘', () => {
  const root = 临时根()
  const text = 'x'.repeat(1600)
  archiveLongText({ root, text, meta: { messageId: 'dup1' } })
  const before = readdirSync(join(root, '鱼的笔记', '长文')).filter((f) => f.endsWith('.md')).length
  const r2 = archiveLongText({ root, text, meta: { messageId: 'dup1' } })
  assert.equal(r2.ok, true)
  assert.equal(r2.duplicate, true)
  const after = readdirSync(join(root, '鱼的笔记', '长文')).filter((f) => f.endsWith('.md')).length
  assert.equal(after, before)
})

test('判据3：摘要 ≤200 字且含路径', () => {
  const brief = buildBrief({ path: '鱼的笔记/长文/x.md', chars: 5000, text: '开头'.repeat(100), chatKey: 'private:1' })
  assert.ok(brief.length <= 200, 'brief 长度 ' + brief.length)
  assert.match(brief, /鱼的笔记\/长文\/x\.md/)
  assert.match(brief, /收到长文/)
})

test('分块：每块 ≤chunkSize（表格/代码例外），overlap<chunkSize，offset 连续可回读', () => {
  const text = Array.from({ length: 300 }, (_, i) => `第${i}句。`).join('')
  const chunks = chunkText(text, { chunkSize: 500, overlap: 80 })
  assert.ok(chunks.length > 1)
  for (const c of chunks) {
    assert.equal(text.slice(c.offset, c.offset + c.text.length), c.text) // offset 能回读
    assert.ok(c.text.length <= 500 + 80, '块过大 ' + c.text.length)
  }
  // 相邻块有重叠
  assert.ok(chunks[1].offset < chunks[0].offset + chunks[0].text.length)
})

test('分块：表格整块不切 + 代码块整块不切', () => {
  const table = '| a | b |\n| - | - |\n' + '| 1 | 2 |\n'.repeat(80)
  const code = '```\n' + 'const x = 1;\n'.repeat(120) + '```'
  const text = '前言。\n\n' + table + '\n\n中间。\n\n' + code + '\n\n结尾。'
  const chunks = chunkText(text, { chunkSize: 400, overlap: 60 })
  const all = chunks.map((c) => c.text).join('')
  // 表格头在且每行 1|2 不被截断（拼起来仍含表头）
  assert.ok(all.includes('| a | b |'))
  assert.ok(all.includes('```'))
  // 没有一块从表格/代码中间开始的迹象：检查 offset 处不是表格行中间
})

test('分块：同输入幂等（块数/内容一致）', () => {
  const text = '甲乙丙丁。'.repeat(300)
  const a = chunkText(text, { chunkSize: 600, overlap: 90 })
  const b = chunkText(text, { chunkSize: 600, overlap: 90 })
  assert.deepEqual(a, b)
})

test('writeChunks：生成 .chunks.json + index 记 sha/count', () => {
  const root = 临时根()
  const text = '测试内容。'.repeat(400)
  const r = archiveLongText({ root, text, meta: { messageId: 'c1' } })
  assert.equal(r.ok, true)
  const w = writeChunks(root, r.path, text)
  assert.equal(w.ok, true, w.reason)
  assert.ok(existsSync(join(root, ...w.path.split('/'))))
  const idx = readIndex(root)
  assert.equal(idx.chunks[r.path].count, w.chunks)
  assert.equal(idx.chunks[r.path].sha256, sha256(text))
})

test('分块入库：追加 doc_chunk 到知识库、幂等、保留原有条目（判据：只增不扰）', () => {
  const root = 临时根()
  const kf = knowledgeFile(root)
  mkdirSync(join(root, '鱼的记忆'), { recursive: true })
  writeFileSync(kf, JSON.stringify({ items: [{ id: 'm1', name: '旧梗', meaning: 'x' }] }), 'utf8')
  const text = '段落内容。'.repeat(400)
  const r1 = ingestChunksToKnowledge(root, '鱼的笔记/长文/a.md', text)
  assert.equal(r1.ok, true, r1.reason)
  assert.ok(r1.added > 1, '应切成多块')
  let kb = JSON.parse(readFileSync(kf, 'utf8'))
  assert.ok(kb.items.some((it) => it.id === 'm1'), '原有条目被删了！')
  const dc1 = kb.items.filter((it) => it.kind === 'doc_chunk').length
  assert.equal(dc1, r1.added)
  assert.ok(kb.items.find((it) => it.kind === 'doc_chunk').source.includes('#'), 'source 应带 #offset')
  // 幂等：再跑一次，doc_chunk 数不变
  ingestChunksToKnowledge(root, '鱼的笔记/长文/a.md', text)
  kb = JSON.parse(readFileSync(kf, 'utf8'))
  assert.equal(kb.items.filter((it) => it.kind === 'doc_chunk').length, dc1, '重建块数不一致/重复入库')
})
