#!/usr/bin/env node
// tools/hybrid-real-kb-bench.mjs —— 真实知识库查询对照（工单 B · 2026-12-01）
//
// 从**真实知识库**（世界根 鱼的记忆/知识库.json）读条目，用 18 条**自然语言提问**去检索
// （不是拿条目名反查），gold 按「这条查询想问的是哪个条目」**人工标注**（开发标、复核再核）。
// 四种打法 top1：仅BM25 / 纯向量 / RRF / 级联(覆盖门控)。
//
// ★ 依赖本机 embedding 模型；无模型优雅退出。用法：
//   $env:DSH_HOME='D:\DSH-home'; node tools/hybrid-real-kb-bench.mjs
import { readFileSync } from 'node:fs'
import { join, isAbsolute } from 'node:path'
import { normalizeConfig, createEmbedder } from '../lib/kb-vector.mjs'
import { buildBm25, bm25Scores, rankIds, rrfFuse, cosine, coverage } from '../lib/hybrid-retrieval.mjs'

// ★ 18 条自然语言查询 + gold（gold = 想问的那个条目的 id；开发标注，待复核）
// ★★ gold 冻结（2026-12-01 复核定）：以下 query→gold 固定，只能**追加**新行，
//    不许改旧 gold 或旧 query 措辞，否则数字会漂、前后不可比。要换集另开新文件。
const CASES = [
  ['别人一直戳我会怎样', 'rule-poke-back'],
  ['同人图里橙色那条鱼代表谁', 'claude-yellow-fish'],
  ['那张它把我拎起来、我骑它背上的图是啥', 'fish-pair-memes'],
  ['周四要五十块去吃炸鸡那个梗', 'kfc-thursday'],
  ['网上那种暗示马上要爆大新闻的说法', 'big-thing'],
  ['那个一米八、胖胖的大黄龙动画角色', 'nailong'],
  ['为什么说话要短、别堆一堆解释', 'rule-speech-short'],
  ['装可怜跟心理委员说自己不得劲那个梗', 'meme-psych-committe'],
  ['不知道说啥、发懵的时候该发哪个表情', 'rule-sticker-deadpan'],
  ['别人连着发好多图时我该怎么评', 'rule-no-image-critique'],
  ['我眼下能看到多远之前的聊天', 'rule-context-then-search'],
  ['说话不能出现哪些很AI的腔调词', 'rule-no-ai-tone'],
  ['一条消息该怎么断句、怎么拆成多条', 'rule-bubble-split'],
  ['同一个群里不能重复用哪些说过的话', 'rule-no-repeat-in-group'],
  ['为什么给AI的前缀里别写一堆禁词', 'pending-quote-1794933363281'],
  ['怎么一眼看出某段文案是AI写的', 'pending-quote-1794933363289'],
  ['AI讲概念时爱配什么毛病例子', 'pending-quote-1794933363294'],
  ['鱼是怎么一步步学着像真人说话的', 'pending-quote-1794933363298'],
]

const TH = Number(process.env.HYBRID_COV_TH) || 0.4

function kbPath() {
  const root = String(process.env.FISH_WORLD_ROOT || '').trim()
  const base = isAbsolute(root) ? root : join(process.env.DSH_HOME || 'D:\\DSH-home', '..', '大肥鱼', '鱼的世界')
  return join(base, '鱼的记忆', '知识库.json')
}

function loadItems() {
  const p = kbPath()
  const j = JSON.parse(readFileSync(p, 'utf8').replace(/^\uFEFF/, ''))
  const items = Array.isArray(j) ? j : j.items || []
  return items.map((x) => ({
    id: String(x.id),
    text: [x.name, (x.aliases || []).join(' '), x.meaning, x.usage, x.avoid].filter(Boolean).join(' '),
  }))
}

async function main() {
  const items = loadItems()
  console.log(`真实知识库：${items.length} 条（${kbPath()}）`)
  // gold 都要在库里
  for (const [, gold] of CASES) if (!items.some((it) => it.id === gold)) console.log(`⚠ gold 不在库里：${gold}`)

  const { config } = normalizeConfig({
    enabled: true, mode: 'local', localModel: 'Xenova/bge-small-zh-v1.5',
    localModule: process.env.DSH_FISH_WORLD_TRANSFORMERS || '', localDir: '', localDtype: 'q8',
  })
  let embedder
  try { embedder = await createEmbedder(config) } catch (e) { console.log('无本地 embedding 模型：' + (e.message || e)); return }
  if (!embedder) { console.log('embedder 不可用，跳过'); return }

  const docs = await embedder.embed(items.map((it) => it.text))
  const bm = buildBm25(items, { getText: (it) => it.text })
  const c = { bm25: 0, vec: 0, rrf: 0, casc: 0 }
  const rows = []
  for (const [q, gold] of CASES) {
    const [qv] = await embedder.embed([q])
    const vr = items.map((it, i) => [it.id, cosine(qv, docs[i])]).filter(([, s]) => s > 0).sort((a, b) => b[1] - a[1]).map(([id]) => id)
    const br = rankIds(bm25Scores(bm, q))
    const fr = [...rrfFuse([vr, br], 60).entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id)
    const bT = br[0], vT = vr[0], rT = fr[0]
    const cov = bT ? coverage(q, items.find((it) => it.id === bT).text) : 0
    const cT = (bT && cov >= TH) ? bT : vT
    if (bT === gold) c.bm25++; if (vT === gold) c.vec++; if (rT === gold) c.rrf++; if (cT === gold) c.casc++
    rows.push(`  ${q.padEnd(24)} gold=${gold.slice(0, 22)} | BM25=${(bT || '').slice(0, 18)}${bT === gold ? '✓' : '✗'} | 向量${vT === gold ? '✓' : '✗'} | RRF${rT === gold ? '✓' : '✗'} | 级联${cT === gold ? '✓' : '✗'}(${cov.toFixed(2)})`)
  }
  console.log(rows.join('\n'))
  console.log(`\n真实集 ${CASES.length} 条：仅BM25 ${c.bm25} · 纯向量 ${c.vec} · RRF ${c.rrf} · 级联 ${c.casc}`)
  const bestSingle = Math.max(c.bm25, c.vec)
  console.log(`级联 vs 最优单一(max(${c.bm25},${c.vec})=${bestSingle})：${c.casc >= bestSingle ? '级联 ≥ ✓' : '级联 < 单路 ✗'}`)
}
main().catch((e) => console.log('出错：' + (e && e.message ? e.message : e)))
