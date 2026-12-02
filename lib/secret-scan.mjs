// secret-scan.mjs —— 提交前秘密/隐私扫描的纯逻辑（2026-12-02 安全同类问题二 A4）
export const SECRET_PATTERNS = [
  { name: '私钥块', re: /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/ },
  { name: 'OpenAI/DeepSeek 类 key', re: /\bsk-[A-Za-z0-9]{20,}\b/ },
  { name: 'API key 赋值', re: /(?:api[_-]?key|apikey|secret|token)\s*[:=]\s*['"][A-Za-z0-9_\-]{16,}['"]/i },
  { name: '长十六进制(疑似密钥)', re: /\b[A-Fa-f0-9]{40,}\b/ },
  { name: '手机号', re: /(?<!\d)1[3-9]\d{9}(?!\d)/ },
  { name: '密码赋值', re: /(?:password|passwd|pwd)\s*[:=]\s*['"][^'"]{6,}['"]/i },
]
// 允许例外（占位/示例/文档假值）
export const SECRET_ALLOW = [/example|示例|placeholder|your[_-]?key|xxxx|\[.*\]|sk-test/i]

/** 扫一段文本，返回命中 [{line, kind, snippet}]。 */
export function scanText(text) {
  const hits = []
  String(text == null ? '' : text).split(/\r?\n/).forEach((line, i) => {
    if (SECRET_ALLOW.some((a) => a.test(line))) return
    for (const p of SECRET_PATTERNS) if (p.re.test(line)) hits.push({ line: i + 1, kind: p.name, snippet: line.trim().slice(0, 60) })
  })
  return hits
}
