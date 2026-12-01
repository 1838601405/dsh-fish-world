#!/usr/bin/env node
// tools/hybrid-real-bench.mjs —— 真 embedding 对照（工单 B 正式验收 · 2026-12-01）
//
// 用**本机现成的** Xenova/bge-small-zh-v1.5（23MB，零下载）+ @huggingface/transformers。
// 跑 10 条专名/代号查询，出三列 top1：真向量 / 仅BM25 / 混合(真向量+BM25 RRF)。
//
// ★ 无模型时优雅退出（不报错）—— 这个工具依赖本机模型，不是 CI 必跑件。
//
// 用法：
//   $env:DSH_HOME='D:\DSH-home'; node tools/hybrid-real-bench.mjs
//   可选环境：DSH_FISH_WORLD_TRANSFORMERS 指到 transformers 包目录
import { normalizeConfig, createEmbedder } from '../lib/kb-vector.mjs'
import { buildBm25, bm25Scores, rankIds, rrfFuse, cosine } from '../lib/hybrid-retrieval.mjs'

const ENTRIES = [
  { id: 'a1', name: 'BV1xx411c7mD', aliases: 'BV1xx411c7mD 三体', meaning: '看完了 BV1xx411c7mD 这个讲三体的视频' },
  { id: 'a2', name: 'BV1aa222d8nE', aliases: 'BV1aa222d8nE 量子力学', meaning: 'BV1aa222d8nE 讲量子力学的视频' },
  { id: 'a3', name: 'BV1zz333e9pQ', aliases: 'BV1zz333e9pQ 做饭', meaning: 'BV1zz333e9pQ 讲做饭的视频' },
  { id: 'a5', name: 'XJ-7734', aliases: 'XJ-7734 设备', meaning: '那个型号 XJ-7734 的设备' },
  { id: 'a6', name: 'KP-2291', aliases: 'KP-2291 零件', meaning: '那个型号 KP-2291 的零件' },
  { id: 'a7', name: 'ZT-88213', aliases: 'ZT-88213 订单', meaning: '订单 ZT-88213 号' },
  { id: 'a8', name: 'QW-45677', aliases: 'QW-45677 订单', meaning: '订单 QW-45677 号' },
  { id: 'a9', name: 'L26 清理', aliases: 'L26 清理', meaning: 'L26 杂项清理要把发布目录移出仓库' },
  { id: 'a11', name: 'Qwen2.5-0.5B', aliases: 'Qwen2.5-0.5B 本地模型', meaning: 'Qwen2.5-0.5B 本地模型结论是 no-go' },
  { id: 'a12', name: '至暗时刻', aliases: '至暗时刻 歌', meaning: '至暗时刻那首歌挺好听' },
]
const CASES = [
  ['BV1xx411c7mD', 'a1'], ['BV1aa222d8nE', 'a2'], ['BV1zz333e9pQ', 'a3'], ['XJ-7734', 'a5'], ['KP-2291', 'a6'],
  ['ZT-88213', 'a7'], ['QW-45677', 'a8'], ['L26 清理', 'a9'], ['Qwen2.5-0.5B', 'a11'], ['至暗时刻', 'a12'],
]

async function main() {
  const { config } = normalizeConfig({
    enabled: true, mode: 'local', localModel: 'Xenova/bge-small-zh-v1.5',
    localModule: process.env.DSH_FISH_WORLD_TRANSFORMERS || '',
    localDir: '', localDtype: 'q8',
  })
  let embedder
  try { embedder = await createEmbedder(config) } catch (e) { console.log('本机没有可用的本地 embedding 模型：' + (e.message || e)); console.log('（这个工具依赖本机模型，不是 CI 必跑件）'); return }
  if (!embedder) { console.log('embedder 不可用（config mode/enabled）。跳过真向量对照。'); return }

  async function evalSet(label, getText) {
    const docVecs = await embedder.embed(ENTRIES.map(getText))
    const bmIndex = buildBm25(ENTRIES, { getText })
    let v = 0, b = 0, h = 0
    const rows = []
    for (const [q, gold] of CASES) {
      const [qv] = await embedder.embed([q])
      const vr = ENTRIES.map((e, i) => [e.id, cosine(qv, docVecs[i])]).filter(([, s]) => s > 0).sort((a, b2) => b2[1] - a[1]).map(([id]) => id)
      const br = rankIds(bm25Scores(bmIndex, q))
      const fr = [...rrfFuse([vr, br], 60).entries()].sort((a, b2) => b2[1] - a[1]).map(([id]) => id)
      const vT = vr[0], bT = br[0], hT = fr[0]
      if (vT === gold) v++; if (bT === gold) b++; if (hT === gold) h++
      rows.push(`  ${q.padEnd(14)} gold=${gold} | 真向量=${vT}${vT === gold ? '✓' : '✗'} | BM25=${bT}${bT === gold ? '✓' : '✗'} | 混合=${hT}${hT === gold ? '✓' : '✗'}`)
    }
    console.log(`\n【${label}】真向量 ${v}/10 · 仅BM25 ${b}/10 · 混合 ${h}/10`)
    console.log(rows.join('\n'))
    return { v, b, h }
  }
  const A = await evalSet('A 完整条目 name+aliases+meaning', (e) => `${e.name} ${e.aliases} ${e.meaning}`)
  const B = await evalSet('B 只有释义 meaning', (e) => e.meaning)
  console.log('\n判据「混合 ≥ 真向量」：A ' + (A.h >= A.v ? '成立' : '不成立') + ' · B ' + (B.h >= B.v ? '成立' : '不成立'))
  console.log('混合 vs 仅BM25：A ' + A.h + ' vs ' + A.b + ' · B ' + B.h + ' vs ' + B.b + '（专名/代号上 BM25 更强）')
}

main().catch((e) => { console.log('bench 出错：' + (e && e.message ? e.message : e)) })
