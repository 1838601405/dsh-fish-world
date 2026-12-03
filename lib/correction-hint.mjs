// 纠正记录 → 提示词注入（2026-12-03 · 工单「语料与自我改进闭环」P0）。
//
// ── 为什么新建 ──
// `lib/corrections.mjs` 的机制是完整的（scene/sayInstead/count/3 次升级），
// 但**生产代码里一次都没实例化**：只有 tests/corrections.test.mjs 调过 createCorrectionStore。
// 也就是说：主人纠正了、记录写进 corrections.jsonl 了，回复装配时**一个字都不会读** ——
// 数据在，闭环没接上。这个文件就是那根线。
//
// ── 它做什么 ──
// 拿「这条消息 + 最近几条」去比每条纠正的匹配面，命中的那条排成一行：
//   〔上次纠正〕夸/评别人的梗时 → 该这么说：「比我会玩。」
// 只排一行（最多一条）：纠正行的作用是「提醒别犯同一个错」，堆多了会变成负面清单，
// 反而把注意力全吸到那些说法上（白熊效应）。
//
// ── 匹配面（三个通道，任一命中就算） ──
//   ① scene 整串 / 按「/」拆开的分片出现在消息里（人写的场景短语）
//   ② entry.trigger[]（可选；和槽的 trigger 同义，给了就是精确关键词）
//   ③ saidWrong 与消息的字符二元组 Dice 相似度 ≥ 阈值
//      —— 她**当时说的那句**是最可靠的回访锚点：同类错误再来一次，措辞往往很像。
//
// ── 它不做什么 ──
// · 不写记录（写是 corrections.record 的事，鱼自己调 correction-record）
// · 不进人设卡（主人定的边界：同一件事不写两处）
// · 不列禁词（只放「该这么说」，正向锚定）
import { join } from 'node:path'

/** 一次最多注入几条纠正（1 条就够：多了变负面清单）。 */
export const MAX_CORRECTION_HINTS = 1

/** 场景整串最短命中长度（太短会乱撞）。 */
const MIN_SCENE_HIT = 2

/**
 * 去掉结构词之后的「语义核心」允许 1 个字：
 * 「被夸的时候」→「夸」，这就是这个场景的全部语义，单字命中是准的。
 * 风险可控：core 来自人写的场景，不是从消息里捞的。
 */
const MIN_CORE_HIT = 1

/** saidWrong 相似度阈值（Dice）。0.4 实测：措辞相近能中，只共用一个「梗」字不会中。 */
export const SAID_WRONG_MIN_SIMILARITY = 0.4
/**
 * 兜底相似度（2026-12-03 实测补）：0.30 会误伤（「硬盘坏了」只共一个「硬」字），
 * 所以 0.30 ~ 0.4 这一档**必须再加「共享至少一个含内容字的二元组」**才认。
 * 例：「这梗绝了，比我玩得还溜」vs 原话「这梗玩得比我自己还顺」Dice=0.333，
 *     但共享「这梗」「玩得」「比我」三个内容二元组 ⇒ 认。
 *     反例「今天天气怎么样」与任何纠正原话共享 0 个 ⇒ 不认。
 */
export const SAID_WRONG_SOFT_SIMILARITY = 0.3

/** 场景里这些词是结构词，不参与「分片包含」判断。 */
const SCENE_STOP = /(的时候|时|别人|看到|听见|遇到|被|在|了|的|我|你|他|她|说|时候|当|之前|之后)/g

/**
 * 字符覆盖率：part 里有几成的字出现在 text 里（按字算，不要求连续）。
 *
 * 为什么需要它：场景是人写的短语（「夸/评别人的梗时」），消息是自然句子
 * （「我评一句：这梗不错」）——「评梗」这个词不会连续出现，但两个字都在。
 * 中文短短语按字覆盖判断是可行的；**只对 ≤4 字的短分片用**，长分片仍要求连续出现。
 */
function charCoverage(part, text) {
  const chars = [...new Set(String(part || '').replace(/[\s，。！？、；：,.!?;:~…—\-()（）「」【】]/g, ''))]
  if (!chars.length) return 0
  const tx = String(text || '')
  let hit = 0
  for (const ch of chars) if (tx.includes(ch)) hit += 1
  return hit / chars.length
}

/** 短分片按字覆盖算命中，长分片要求连续出现。 */
const SHORT_PART_MAX = 4
const PART_COVERAGE_MIN = 0.6

/** 字符二元组（去空白/标点，中文按字切）。 */
function bigrams(text) {
  const s = String(text || '').replace(/[\s，。！？、；：,.!?;:~…—\-()（）「」【】]/g, '')
  const out = new Set()
  for (let i = 0; i + 1 < s.length; i += 1) out.add(s.slice(i, i + 2))
  if (!out.size && s.length === 1) out.add(s)
  return out
}

/** Dice 系数：2|A∩B| / (|A|+|B|)。 */
export function diceSimilarity(a, b) {
  const A = bigrams(a)
  const B = bigrams(b)
  if (!A.size || !B.size) return 0
  let inter = 0
  for (const g of A) if (B.has(g)) inter += 1
  return (2 * inter) / (A.size + B.size)
}

/** 共享的二元组里，剔除纯虚词二元组后还剩几个（软匹配的门槛）。 */
const GRAM_STOP = new Set(['什么', '怎么', '这个', '那个', '就是', '不是', '可以', '我的', '你的', '一个', '真的', '其实', '的是', '了吗', '了呢', '是不'])
export function contentGramOverlap(a, b) {
  const A = bigrams(a)
  const B = bigrams(b)
  let n = 0
  for (const g of A) {
    if (!B.has(g)) continue
    if (GRAM_STOP.has(g)) continue
    n += 1
  }
  return n
}

/**
 * 场景是否命中这条消息（通道①②）。
 *
 * 场景是**人写的短语**（「夸/评别人的梗时」「看到别人嘴硬时」），不是机器标签 ——
 * 不能要求整串出现在消息里。做法：
 *   ① 场景整串出现在消息里 → 命中（最准）
 *   ② 去掉「时 / 的时候 / 别人 / 看到…」这些结构词后，剩下的内容分片
 *      （「夸/评别人的梗时」→「夸」「评梗」）任一被消息包含 → 命中
 * 两条都不中就是没命中 —— 宁可漏，不许硬套（套错了比不提醒更糟）。
 */
export function sceneHits(scene, text) {
  const sc = String(scene || '').trim()
  const tx = String(text || '').trim()
  if (!sc || !tx) return false
  if (tx.includes(sc)) return true
  const core = sc.replace(SCENE_STOP, '')
  if (core.length >= MIN_CORE_HIT && tx.includes(core)) return true
  const parts = core.split(/[/／、]/).map((s) => s.trim()).filter((s) => s.length >= MIN_CORE_HIT)
  for (const part of parts) {
    if (tx.includes(part)) return true
    // 短分片（「评梗」）允许按字覆盖：消息里不一定连续出现
    if (part.length <= SHORT_PART_MAX && charCoverage(part, tx) >= PART_COVERAGE_MIN) return true
  }
  return false
}

/**
 * 这条纠正该不该在「当前这句话」上提醒。
 * 三个通道任一命中即可（见文件头）。
 */
export function correctionMatches(entry, text) {
  const tx = String(text || '').trim()
  if (!entry || !tx) return false
  if (sceneHits(entry.scene, tx)) return true
  const triggers = Array.isArray(entry.trigger) ? entry.trigger : []
  for (const t of triggers) {
    const trig = String(t || '').trim()
    if (trig.length >= MIN_SCENE_HIT && tx.includes(trig)) return true
  }
  const wrong = String(entry.saidWrong || '').trim()
  if (wrong) {
    // 原话整串出现 = 又在说同一句（最强信号）
    if (tx.includes(wrong) || wrong.includes(tx)) return true
    const dice = diceSimilarity(wrong, tx)
    if (dice >= SAID_WRONG_MIN_SIMILARITY) return true
    // 软档：0.30~0.40 + 至少共享一个内容二元组（防「硬盘坏了」这种只共一个虚字的误伤）
    if (dice >= SAID_WRONG_SOFT_SIMILARITY && contentGramOverlap(wrong, tx) >= 1) return true
  }
  return false
}

/**
 * 排一行「上次纠正」。
 *
 * @param {object[]} entries  纠正记录（corrections.current() 的形状）
 * @param {object}   opts
 * @param {string}   [opts.text]        当前这条消息（+ 最近几条拼起来）
 * @param {number}   [opts.max]         最多几条，默认 MAX_CORRECTION_HINTS
 * @returns {{ text: string, picked: object[] }}  没命中时 text 为空串（提示词里不留空章节）
 */
export function formatCorrectionHint(entries = [], { text = '', max = MAX_CORRECTION_HINTS } = {}) {
  const list = Array.isArray(entries) ? entries : []
  if (!list.length) return { text: '', picked: [] }
  const hit = []
  for (const entry of list) {
    if (!entry || entry.status !== 'active') continue
    if (!entry.scene || !entry.sayInstead) continue
    if (!correctionMatches(entry, text)) continue
    hit.push(entry)
  }
  if (!hit.length) return { text: '', picked: [] }
  // 被纠正得越多次越该提醒（count 大的排前面），同次数按最近时间
  hit.sort((a, b) => {
    const ca = Number(a.count) || 1
    const cb = Number(b.count) || 1
    if (cb !== ca) return cb - ca
    return String(b.lastAt || b.at || '').localeCompare(String(a.lastAt || a.at || ''))
  })
  const picked = hit.slice(0, Math.max(1, Number(max) || MAX_CORRECTION_HINTS))
  const lines = picked.map((e) => `〔上次纠正〕${e.scene} → 该这么说：「${e.sayInstead}」`)
  return { text: lines.join('\n'), picked }
}

/**
 * 造一个「读纠正记录并排版」的取数器，供 index.js 装配时同步调用。
 *
 * ★ 同步：装配点（assemblePrompt 的调用方）是同步链路，不能 await。
 *   corrections 存的是本地 jsonl，读文件是同步的 —— 和 systemMemoryBrief 同一个理由。
 *
 * @param {object} deps
 * @param {() => object[]} deps.list  返回当前有效纠正记录（corrections.current）
 * @param {() => boolean}  [deps.enabled]  开关（默认开；关掉返回空串，行为逐字不变）
 */
export function createCorrectionHintReader({ list, enabled = () => true } = {}) {
  return function correctionHint(text = '', { max = MAX_CORRECTION_HINTS } = {}) {
    try {
      if (!enabled()) return { text: '', picked: [] }
      const entries = typeof list === 'function' ? list() : []
      return formatCorrectionHint(entries, { text, max })
    } catch {
      // 读不到就当没有 —— 纠正提醒失败不该影响这条回复
      return { text: '', picked: [] }
    }
  }
}

/** 纠正记录目录（面板/体检要能指出来）。 */
export function correctionDir(root = '') {
  return join(String(root || ''), '鱼的成长', '纠正记录')
}
