// 鱼八股 / 霸总腔过滤器 · 独立验收（2026-11-24 主人施工单第七节）
//
// 跑法：node tools/verify-ai-echo.mjs
// 输出：命中 N / 误杀 M —— M 必须为 0（误杀一条，她就少说一句）。
//
// 两关：
//   第一关 施工单里列的全部例句必须命中；
//   第二关 抽 30 条正常回复跑一遍，一句都不许拦（含主人点名的六句必测）。
//
// 这是**纯代码层**验收：只读 lib/ai-echo-filter.mjs，不进任何人设 / 提示词。
import { detectAiEcho } from '../lib/ai-echo-filter.mjs'

// ─────────────── 第一关：该拦的（施工单原句） ───────────────

const MUST_BLOCK = [
  // 第七节对照表右边（最后一行「服务器繁忙」是梗，不拦 —— 第六节）
  '睡吧，我守着。',
  '这话我记下了。',
  '这话我心里有数。',
  '你这话是在问别人，还是在问自己？',
  '行，这话我认。',
  '这话，你自己信吗？',
  '这笔账，我记着。',
  '我听着，你往下讲。',

  // 第五节 ① 的锚定样例（单独成句才拦）
  '稳。',
  '很平。',
  '我跟。',
  '不催。',
  '回去睡。',
  '我认。',

  // 第五节 ②
  '行，我认。',
  '行，我记着。',
  '行，收下。',
  '行，懂了。',

  // 第四节 ③ 判决式
  '这句话明显是冲我来的',
  '没接你那句',
  '不接这句',
  '你掂量',
  '我心里有数',
  '你自己信吗',
  '是在问别人，还是在问自己',
  '这话是她告诉你的，还是你自己想明白的',

  // 第四节 ④ 自述旁白
  '这话我留着',
  '这笔账，我记着',
  '我听着，你往下讲',
  '收不回去。',
  '就是认了。',

  // 2026-12-01 主人复报：宾语前置「我认」+「最实在」
  '这句我认',
  '这话我认。',
  '这条我认',
  '这句话最实在',
  '这话最实在'
]

// ─────────────── 第二关：不许误杀的（30 条正常回复） ───────────────

const MUST_PASS = [
  // 主人点名的六句必测
  '稳定',
  '我跟你说',
  '我不催你了好吧',
  '我回去睡觉了',
  '我认识',
  '很平淡哇',

  // 真实鱼话：短反应 / 日常
  '6',
  '？',
  '草',
  '睡吧',
  '白饭',
  '不知道',
  '我认错',
  '好',
  '嗯',
  '难绷',
  '刚才那个图呢',
  '我记性不好',
  '你先睡',
  '我不饿',
  '我在想一件事',
  '这名字难绷',
  '哈哈哈哈',

  // 真实鱼话：带「行 / 我跟 / 不催 / 回去睡 / 信」的常见句式
  '行，那我去',
  '行，我这就去',
  '行，你继续',
  '我跟着你',
  '我不催你了',
  '我回去睡了',
  '你信吗今天真热',

  // 防新词条写宽：「认+宾语」「店/菜最实在」都正常，不许误杀
  '我认得你',
  '我认真听了',
  '这家店最实在',
  '这话实在难听',
  '这句我懂了'
]

// ─────────────── 跑 ───────────────

const missed = MUST_BLOCK.filter((t) => !detectAiEcho(t).hit)
const wrongKilled = MUST_PASS.filter((t) => detectAiEcho(t).hit)

const hit = MUST_BLOCK.length - missed.length
const kill = wrongKilled.length

console.log('AI 味过滤器验收（2026-11-24 鱼八股施工单）')
console.log('')
console.log('[第一关] 施工单例句 ' + MUST_BLOCK.length + ' 条')
console.log('  命中 ' + hit + ' / ' + MUST_BLOCK.length)
if (missed.length) {
  console.log('  漏：')
  for (const t of missed) console.log('    ' + JSON.stringify(t))
}
console.log('')
console.log('[第二关] 正常回复 ' + MUST_PASS.length + ' 条（含六句必测）')
console.log('  误杀 ' + kill + ' / ' + MUST_PASS.length)
if (kill) {
  console.log('  误杀：')
  for (const t of wrongKilled) console.log('    ' + JSON.stringify(t))
}
console.log('')
console.log('命中 ' + hit + ' / 误杀 ' + kill)
console.log(kill === 0 && missed.length === 0 ? '结果：PASS' : '结果：FAIL（误杀必须为 0）')

process.exitCode = kill === 0 && missed.length === 0 ? 0 : 1
