#!/usr/bin/env node
// tools/hybrid-real-bench.mjs —— 真 embedding 对照（工单 B · 2026-12-01）
//
// 用本机现成的 Xenova/bge-small-zh-v1.5（23MB，零下载）+ @huggingface/transformers。
// 两个测试集、四种打法 top1：
//   专名/代号集（字面强、语义弱）  与  语义/口语集（字面弱、语义强）
//   打法：仅BM25 / 纯向量 / RRF融合 / 级联(覆盖门控·BM25优先+向量补召回)
//
// ★ 无模型时优雅退出（非 CI 必跑件）。
// 用法：$env:DSH_HOME='D:\DSH-home'; node tools/hybrid-real-bench.mjs
import { normalizeConfig, createEmbedder } from '../lib/kb-vector.mjs'
import { buildBm25, bm25Scores, rankIds, rrfFuse, cosine, coverage } from '../lib/hybrid-retrieval.mjs'

const NAMED = {
  entries: [
    { id: 'a1', text: 'BV1xx411c7mD 讲三体' }, { id: 'a2', text: 'BV1aa222d8nE 讲量子力学' }, { id: 'a3', text: 'BV1zz333e9pQ 讲做饭' },
    { id: 'a5', text: '型号 XJ-7734 那个设备' }, { id: 'a6', text: '型号 KP-2291 那个零件' }, { id: 'a7', text: '订单 ZT-88213 号' },
    { id: 'a8', text: '订单 QW-45677 号' }, { id: 'a9', text: 'L26 清理发布目录' }, { id: 'a11', text: 'Qwen2.5-0.5B 本地模型结论' }, { id: 'a12', text: '至暗时刻那首歌' },
  ],
  cases: [
    ['BV1xx411c7mD', 'a1'], ['BV1aa222d8nE', 'a2'], ['BV1zz333e9pQ', 'a3'], ['XJ-7734', 'a5'], ['KP-2291', 'a6'],
    ['ZT-88213', 'a7'], ['QW-45677', 'a8'], ['L26 清理', 'a9'], ['Qwen2.5-0.5B', 'a11'], ['至暗时刻', 'a12'],
  ],
}
const SEM = {
  entries: [
    { id: 'e1', text: '至暗时刻是一部讲丘吉尔的传记电影，很好看' }, { id: 'e2', text: 'SenseVoice 在本机把语音转成文字，离线可用' },
    { id: 'e3', text: 'B站有个视频专门讲大模型降智和AI味' }, { id: 'e4', text: '鱼的工单是她的待办记事本' },
    { id: 'e5', text: 'bge-reranker 用来给搜索结果重新打分排名' }, { id: 'e6', text: 'gate 闸门一键跑全部检查项' },
    { id: 'e7', text: '世界根目录放她的数据，在 D 盘大肥鱼下面' }, { id: 'e8', text: '主人不喜欢那种命令口吻的霸道文案' },
    { id: 'e9', text: '文言中转先把话改成古文再翻回口语' }, { id: 'e10', text: 'QQ 消息靠第三方桥接插件转发' },
  ],
  cases: [
    ['那个演英国战时领袖的电影', 'e1'], ['把录音自动整理成稿子的工具', 'e2'], ['吐槽人工智能装模作样的片子', 'e3'],
    ['她随手记下要做啥的小本本', 'e4'], ['让找到的东西按相关度再排一遍', 'e5'], ['一条命令把全部体检都过一遍', 'e6'],
    ['她的东西存哪个盘哪个文件夹', 'e7'], ['那种颐指气使的说话腔调', 'e8'], ['先改成之乎者也再翻回大白话', 'e9'], ['连聊天软件的那个中间层', 'e10'],
  ],
}
const TH = Number(process.env.HYBRID_COV_TH) || 0.4

async function runSet(embedder, set, label) {
  const E = set.entries
  const docs = await embedder.embed(E.map((e) => e.text))
  const bm = buildBm25(E, { getText: (e) => e.text })
  const c = { bm25: 0, vec: 0, rrf: 0, casc: 0 }
  const rows = []
  for (const [q, gold] of set.cases) {
    const [qv] = await embedder.embed([q])
    const vr = E.map((e, i) => [e.id, cosine(qv, docs[i])]).filter(([, s]) => s > 0).sort((a, b) => b[1] - a[1]).map(([id]) => id)
    const br = rankIds(bm25Scores(bm, q))
    const fr = [...rrfFuse([vr, br], 60).entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id)
    const bT = br[0], vT = vr[0], rT = fr[0]
    const cov = bT ? coverage(q, E.find((e) => e.id === bT).text) : 0
    const cT = (bT && cov >= TH) ? bT : vT
    if (bT === gold) c.bm25++; if (vT === gold) c.vec++; if (rT === gold) c.rrf++; if (cT === gold) c.casc++
    rows.push(`  ${q.padEnd(20)} gold=${gold} | BM25=${bT || '(空)'}${bT === gold ? '✓' : '✗'} | 向量=${vT || '(空)'}${vT === gold ? '✓' : '✗'} | RRF=${rT || '(空)'}${rT === gold ? '✓' : '✗'} | 级联=${cT || '(空)'}${cT === gold ? '✓' : '✗'}`)
  }
  console.log(`\n【${label}】仅BM25 ${c.bm25}/10 · 纯向量 ${c.vec}/10 · RRF ${c.rrf}/10 · 级联 ${c.casc}/10`)
  console.log(rows.join('\n'))
  return c
}

async function main() {
  const { config } = normalizeConfig({
    enabled: true, mode: 'local', localModel: 'Xenova/bge-small-zh-v1.5',
    localModule: process.env.DSH_FISH_WORLD_TRANSFORMERS || '', localDir: '', localDtype: 'q8',
  })
  let embedder
  try { embedder = await createEmbedder(config) } catch (e) { console.log('本机没有可用本地 embedding 模型：' + (e.message || e)); console.log('（依赖本机模型，非 CI 必跑件）'); return }
  if (!embedder) { console.log('embedder 不可用。跳过。'); return }
  const n = await runSet(embedder, NAMED, '专名/代号集')
  const s = await runSet(embedder, SEM, '语义/口收集')
  console.log(`\n阈值 ${TH}　判据「级联 ≥ 纯向量」：专名 ${n.casc >= n.vec ? '成立' : '不成立'} · 语义 ${s.casc >= s.vec ? '成立' : '不成立'}`)
  console.log('级联 vs 最优单一：专名 ' + n.casc + ' vs max(' + n.bm25 + ',' + n.vec + ') · 语义 ' + s.casc + ' vs max(' + s.bm25 + ',' + s.vec + ')')
}
main().catch((e) => { console.log('bench 出错：' + (e && e.message ? e.message : e)) })
