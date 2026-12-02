// log-sanitize.mjs —— 日志/留存落盘前的敏感信息脱敏（安全同类二 A2，2026-12-03）
//
// 只做一件事：把**要写进本机日志/留存文件**的文本里的敏感号码打码。
// ★ 不碰给模型看的上下文（那是 privacy-redact.mjs 的活），也不改业务数据；
// ★ 宁可漏打（裸数字易误伤），也不误伤正常数字：只在有明确上下文（QQ号/手机/邮箱/证件/卡号形态）时替换。
//
// 命中形态：
//   · 手机号 1[3-9] 开头 11 位
//   · 邮箱 xxx@yyy.zz（含 QQ 邮箱）
//   · QQ 号：`QQ号:123456` / `QQ 123456` / `qq=123456` 这类带标签的 5–12 位数字
//   · 身份证 17 位数字 + 数字/X
//   · 银行卡 16–19 位连续数字（空格/横线分隔也认）
// 替换成固定标签：`[手机号]` / `[邮箱]` / `[QQ号]` / `[身份证]` / `[卡号]`。

const RULES = [
  // 邮箱（先跑，避免邮箱里的数字被后面规则拆坏）
  { re: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, tag: '[邮箱]' },
  // 手机号（中国大陆）
  { re: /(?<!\d)1[3-9]\d{9}(?!\d)/g, tag: '[手机号]' },
  // 身份证（17 位数字 + 数字/X）
  { re: /(?<!\d)\d{17}[\dXx](?!\d)/g, tag: '[身份证]' },
  // 银行卡（16–19 位，允许空格/横线分隔）
  { re: /(?<!\d)(?:\d[ -]?){15,19}\d(?!\d)/g, tag: '[卡号]' },
  // QQ 号：必须带标签才替换（裸 5-12 位数字会误伤计数/时间戳）
  { re: /(?:QQ\s*号?|qq\s*号?|QQ号)\s*[:：=]?\s*\d{5,12}/gi, tag: '[QQ号]' },
]

/**
 * 把一段落盘文本里的敏感号码打码。
 * @param {string} text
 * @returns {string}
 */
export function redactLogText(text) {
  let out = String(text == null ? '' : text)
  if (!out) return out
  for (const rule of RULES) out = out.replace(rule.re, rule.tag)
  return out
}

/**
 * 对一条日志记录对象里的字符串字段脱敏（不改原对象，返回新对象）。
 * 默认只处理 text/url/ref/note 四个常见字段；其它字段原样。
 * @param {object} record
 * @param {string[]} [fields]
 */
export function redactLogEntry(record, fields = ['text', 'url', 'ref', 'note']) {
  if (!record || typeof record !== 'object') return record
  const out = { ...record }
  for (const f of fields) {
    if (typeof out[f] === 'string' && out[f]) out[f] = redactLogText(out[f])
  }
  return out
}

/** 结构化打码结果（给工具/面板展示「哪类命中了多少」用）。 */
export function redactSummary(text) {
  const src = String(text == null ? '' : text)
  const hits = {}
  for (const rule of RULES) {
    const m = src.match(rule.re)
    if (m && m.length) hits[rule.tag] = (hits[rule.tag] || 0) + m.length
  }
  return { text: redactLogText(src), hits }
}
