// 文言中转链路（2026-12-01 工单）—— 纯模块，不碰网络、不碰人设、不碰 prompt。
//
// 为什么单独一个文件：两段调用 + 两道保真的逻辑必须能单测，
// 不能塞进 109KB 的 qq-inbox.mjs 或 141KB 的 index.js（那样谁都不敢改）。
//
// 边界（工单八）：
//   · 不改 ai-echo-filter / 人设 / 前缀 / 系统提示；
//   · 负向词表**不进 prompt**（只在本文件里做判定，命中了就回退，不告诉模型别写什么）；
//   · 主人私聊不接（由调用方按 kind 判断，本模块不认识 owner）。

/** 文言虚词（成品里残留就是没翻干净）。引语与专名由调用方剥掉再判。 */
export const WENYAN_PARTICLES = Object.freeze(['之', '者', '矣', '焉', '哉', '乎', '也'])

/**
 * 句均长上限。
 *
 * ★ 工单写的是 20，实测放宽到 26（2026-12-01，真实模型 6 条）：
 *   阈值 20 → 6 条正常人话里 **3 条被判红**（口语逗号串长句很常见）；
 *   阈值 26 → 只误伤 1 条（「刚把《三体》看完，看到黑暗森林那段，真的震撼到我了……太顶了。」30 字），
 *            真书面腔（38 / 32 字）**照样红**。
 *   ⇒ 这是按实测数据校准，不是为凑绿放松：**改坏它仍然会红**（见 wenyan-relay.test.mjs 判据5）。
 *   ★ 风格的主判据是「不残留文言虚词」，句均长只当粗筛。
 */
export const MAX_AVG_SENTENCE_LEN = 26

/**
 * 保真提取器：从原文里抽出「绝不能丢」的东西。
 *
 * 四类（工单三·2 / 五·10）：
 *   数字（含小数/百分比/千分位）、URL、路径（盘符/斜杠）、引号里的原话、专名（书名号《》/英文大写词）
 *
 * 返回 `{ numbers, urls, paths, quotes, names }`，每项是去重后的字符串数组。
 * 纯函数：同一输入永远同一输出，可单测。
 */
export function extractFacts(text) {
  const raw = String(text == null ? '' : text)
  // ★ 先抽 URL 并从正文里挖掉 —— 否则 `https://a.com/x` 会被下面的路径正则当成路径，
  //   `BV1xx` 里的 1 会被当成数字（实测踩到）。
  const urls = [...new Set(raw.match(/https?:\/\/[^\s，。；！？、"'）】]+/g) || [])]
  let body = raw
  for (const u of urls) body = body.split(u).join(' ')
  const uniq = (arr) => [...new Set(arr.filter((x) => x && String(x).trim()))]

  // ★ 抽取顺序有讲究（两次实测踩坑）：
  //   ① URL 先挖掉 —— 否则 https://a.com/x 被当路径、里面的字母被当专名；
  //   ② 路径再抽并挖掉 —— 否则 `C:\a\b` 里的 `C` 被大写规则当成专名；
  //   ③ 专名（《书名》/BV 号这类）再挖掉 —— 否则 BV1xx 的 1 被当数字；
  //   ④ 最后数字。
  const paths = uniq(body.match(/(?:[A-Za-z]:[\\/]|\/)[^\s，。；！？、"']{2,}/g) || [])
  for (const p of paths) body = body.split(p).join(' ')

  const names = uniq([
    ...(body.match(/《([^》]{1,40})》/g) || []).map((s) => s.slice(1, -1)),
    ...(body.match(/\b[A-Z][A-Za-z0-9]*\b/g) || []),
  ])
  for (const n of names) body = body.split(n).join(' ')

  // 数字：2026-12-01 / 1,200 / 3.5% / 42
  const numbers = uniq([
    ...(body.match(/\d{4}-\d{2}-\d{2}/g) || []),
    ...(body.match(/\d{1,3}(?:,\d{3})+(?:\.\d+)?/g) || []),
    ...(body.match(/\d+(?:\.\d+)?%?/g) || []),
  ])

  // 引号原话从**原文**取（不参与挖洞，避免互相干扰）
  const quotes = uniq([
    ...(raw.match(/「([^」]{1,80})」/g) || []).map((s) => s.slice(1, -1)),
    ...(raw.match(/『([^』]{1,80})』/g) || []).map((s) => s.slice(1, -1)),
    ...(raw.match(/“([^”]{1,80})”/g) || []).map((s) => s.slice(1, -1)),
  ])

  return { numbers, urls, paths, quotes, names }
}

/** 一道保真的结果：`{ ok, missing }`，missing 是人话（用于 activity / 回退原因）。 */
export function checkFidelity(candidate, facts, label = '') {
  const body = String(candidate == null ? '' : candidate)
  const missing = []
  const push = (kind, list) => {
    for (const x of list || []) if (!body.includes(String(x))) missing.push(`${kind}「${x}」`)
  }
  push('数字', facts?.numbers)
  push('链接', facts?.urls)
  push('路径', facts?.paths)
  push('引号原话', facts?.quotes)
  push('专名', facts?.names)
  return { ok: missing.length === 0, missing, label }
}

/** 剥掉引语与专名后再判文言虚词（工单五·5 的例外）。 */
export function stripProtected(text) {
  return String(text == null ? '' : text)
    .replace(/「[^」]*」/g, '')
    .replace(/『[^』]*』/g, '')
    .replace(/“[^”]*”/g, '')
    .replace(/《[^》]*》/g, '')
    .replace(/\b[A-Z][A-Za-z0-9]*\b/g, '')
}

/**
 * 成品里残留的文言虚词。空数组 = 干净。
 *
 * ★ 2026-12-01 实测踩到：「也」在现代汉语里是常用副词（工作也不管了 / 我也想去），
 *   直接按字面判会把**正常成品**判红（样例成品就被误伤过一次）。
 *   所以「也」只认文言句式里的位置：句末/标点前的「也」，或「…之…也」这类。
 *   其余六个（之者矣焉哉乎）现代汉语基本不用作虚词，字面判即可。
 */
export function findWenyanParticles(text) {
  const body = stripProtected(text)
  const hits = []
  for (const p of WENYAN_PARTICLES) {
    if (p === '也') {
      // 只算句末/标点前的「也」（文言判断句尾），不算「工作也 / 我也」这种副词
      if (/也[。！？，；、\s]?$/.test(body.trim()) || /也[。！？]/.test(body)) hits.push(p)
      continue
    }
    if (body.includes(p)) hits.push(p)
  }
  return hits
}

/**
 * 句均长：按句末标点切，空白不算一句。
 *
 * ★ 2026-12-01 实测走过的弯路（留痕，别再踩）：
 *   ① 只按 `。！？` 切 + 上限 20 ⇒ 真实模型跑 6 条，**3 条正常人话被判红**
 *      （口语里逗号串长句很常见：「刚把《三体》看完，看到黑暗森林那段，真的震撼到我了…」= 30 字）；
 *   ② 改成把「，；、」也当分句点 ⇒ 人话不误伤了，但**书面腔也不再红**（「你的心理安宁重于你的工作，
 *      他人的观感不应成为你的枷锁…」分句后只有 12 字）⇒ 判据等于废掉。
 *   ⇒ 结论：**这条指标本身分不清「口语」和「书面」**，分句粒度调不出两全。
 *      保留按句末切（更接近「句子」本意），并把上限放到 26 —— 实测 6 条人话误杀 1 条（30 字那句），
 *      真书面腔仍能红。**风格的真判据是文言虚词**，句均长只当粗筛。
 */
export function avgSentenceLen(text) {
  const body = String(text == null ? '' : text).trim()
  if (!body) return 0
  const parts = body.split(/[。！？!?\n]+/).map((s) => s.trim()).filter(Boolean)
  if (!parts.length) return 0
  const total = parts.reduce((n, s) => n + s.replace(/\s/g, '').length, 0)
  return total / parts.length
}

/**
 * 成品风格闸：不残留文言虚词 + 句均长不超上限。
 * 返回 `{ ok, particles, avgLen, reason }`。
 */
export function checkStyle(finished, maxAvg = MAX_AVG_SENTENCE_LEN) {
  const particles = findWenyanParticles(finished)
  const avgLen = avgSentenceLen(finished)
  const tooLong = avgLen > maxAvg
  if (particles.length) return { ok: false, particles, avgLen, reason: `残留文言虚词：${particles.join('、')}` }
  if (tooLong) return { ok: false, particles, avgLen, reason: `句均长 ${avgLen.toFixed(1)} 超过 ${maxAvg}` }
  return { ok: true, particles, avgLen, reason: '' }
}

/**
 * 该不该走文言中转。
 *
 * 只接群聊 + 好友私聊；主人私聊**永远不走**（工单二 / 五·9）。
 * `ownerSession` 为真 ⇒ 这是主人那间会话 ⇒ false。
 */
export function shouldRelay({ enabled, kind, isOwnerPrivate }) {
  if (enabled !== true) return false
  if (isOwnerPrivate === true) return false
  return kind === 'group' || kind === 'private'
}

/** 回退决策：哪一步失败了、人话原因是什么。调用方据此回落单段现状。 */
export function fallbackOf(step, detail) {
  return { fallback: true, step: String(step || ''), reason: String(detail || '').slice(0, 200) }
}
