// privacy-redact.mjs —— 发云端前的隐私脱敏（2026-12-02 安全同类问题二 A1）
//
// 口径和 gongdan.checkPrivacy 一致：手机/邮箱/微信/QQ号/身份证/卡号 → 替换成占位标记，
// 其余正文不删（保留语境，只把「能定位到真人」的号码打掉）。纯函数，发模型前调用。
const RULES = [
  { re: /[\w.+-]+@[\w-]+\.[\w.-]{2,}/g, tag: '[邮箱]' },
  { re: /(?:微信|wechat|vx|v信)\s*[:：]?\s*[a-zA-Z][-_a-zA-Z0-9]{5,19}/gi, tag: '[微信号]' },
  { re: /(?:QQ|qq)\s*[:：]?\s*\d{5,11}/g, tag: '[QQ号]' },
  { re: /(?<!\d)1[3-9]\d{9}(?!\d)/g, tag: '[手机号]' },
  { re: /(?<!\d)\d{17}[\dXx](?!\d)/g, tag: '[身份证]' },
  { re: /(?<!\d)\d{16,19}(?!\d)/g, tag: '[卡号]' },
]

/** 把一段文本里的敏感号码打成占位标记（不删正文）。 */
export function redactForCloud(text) {
  let s = String(text == null ? '' : text)
  for (const r of RULES) s = s.replace(r.re, r.tag)
  return s
}

/** 这段文本里命中了哪些敏感类型（用于面板提示/记账，不改文本）。 */
export function privacyHits(text) {
  const s = String(text == null ? '' : text)
  return RULES.filter((r) => new RegExp(r.re.source, r.re.flags.replace('g', '')).test(s)).map((r) => r.tag)
}
