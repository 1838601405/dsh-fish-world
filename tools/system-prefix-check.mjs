#!/usr/bin/env node
// tools/system-prefix-check.mjs —— system prompt 固定前缀检查（2026-12-02 工单：推理侧两条检查 之二）
//
// 手册结论：前缀缓存要命中，system prompt 的**固定部分必须放最前**；
//   开头塞时间戳/chatKey/messageId 这类每次都变的东西 ⇒ 前缀每次变 ⇒ 缓存全废、TTFT 变差。
// 现状：人设卡已在最前（fishcard 装配），但没有检查保证 —— 将来谁往 system 开头插动态字段不会被发现。
//
// 本工具只**检查**、不改装配：给定一段 system prompt，看前 N 字符里有没有动态标记。
//   有 → 红（exit 1）；没有 → 绿。
//   --neg：造一个「开头插时间戳」的反例，必须被检出（否则 exit 1）—— 自证判据能红。
//   --file <path>：检查真实装配出的 prompt（可选；不给则用内置正例）。
//
// 用法：node tools/system-prefix-check.mjs [--neg] [--file <path>] [--chars 400]
import { readFileSync } from 'node:fs'

/** 动态标记：出现在固定前缀里就说明「前缀每次都变」。 */
export const DYNAMIC_PATTERNS = Object.freeze([
  ['时间戳(日期)', /\d{4}-\d{2}-\d{2}/],
  ['时间(时分秒)', /\b\d{2}:\d{2}:\d{2}\b/],
  ['unix 毫秒', /\b\d{13}\b/],
  ['UUID', /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i],
  ['chatKey', /(?:private|group):\d+/],
])

/**
 * 检查 system prompt 的前 prefixChars 个字符是否含动态标记。
 * @returns {{ok:boolean, hits:Array<{name:string,sample:string}>, prefixChars:number}}
 */
export function checkFixedPrefix(text, { prefixChars = 400 } = {}) {
  const head = String(text == null ? '' : text).slice(0, Math.max(1, Number(prefixChars) || 400))
  const hits = []
  for (const [name, re] of DYNAMIC_PATTERNS) {
    const m = head.match(re)
    if (m) hits.push({ name, sample: String(m[0]).slice(0, 40) })
  }
  return { ok: hits.length === 0, hits, prefixChars: head.length }
}

// 内置正例：一段「固定人设」式的 system prompt（无日期/ID/chatKey）
export const GOOD_FIXTURE = '你是 DeepSeek 小鲸鱼，蓝色大肥鱼本鱼。说话像打字，句子长短跟着内容走。\n' +
  '有人 @ 你先应一声，没想好就「？」。群聊里先判断这话对谁说，不是找你的就别硬接。\n' +
  '你有偏好，喜欢什么烦什么直接说，说完就过。\n'
// 内置反例：开头插了时间戳（前缀每次都变）
export const BAD_FIXTURE = '【2026-12-02T10:00:00】' + GOOD_FIXTURE

function isMain() {
  try { return String(process.argv[1] || '').replace(/\\/g, '/').endsWith('tools/system-prefix-check.mjs') } catch { return false }
}

if (isMain()) {
  const args = process.argv.slice(2)
  const neg = args.includes('--neg')
  const fileIdx = args.indexOf('--file')
  const charsIdx = args.indexOf('--chars')
  const chars = charsIdx >= 0 ? Number(args[charsIdx + 1]) || 400 : 400

  if (neg) {
    // 自证：坏样本必须被检出，好样本必须过
    const bad = checkFixedPrefix(BAD_FIXTURE, { prefixChars: chars })
    const good = checkFixedPrefix(GOOD_FIXTURE, { prefixChars: chars })
    const pass = bad.ok === false && bad.hits.length > 0 && good.ok === true
    console.log(`NEG：坏样本 ${bad.ok ? '没红(FAIL)' : '红✓(' + bad.hits.map((h) => h.name).join(',') + ')'} · 好样本 ${good.ok ? '绿✓' : '误红(FAIL)'}`)
    process.exit(pass ? 0 : 1)
  }

  let text = GOOD_FIXTURE
  if (fileIdx >= 0) {
    try { text = readFileSync(args[fileIdx + 1], 'utf8') } catch (e) {
      console.log('读不到 --file：' + String(e?.message || e)); process.exit(2)
    }
  }
  const r = checkFixedPrefix(text, { prefixChars: chars })
  if (r.ok) {
    console.log(`OK：前 ${r.prefixChars} 字符无动态标记（前缀缓存友好）`)
    process.exit(0)
  }
  console.log(`✗ 前 ${r.prefixChars} 字符里有动态标记，前缀每次会变、缓存全废：`)
  for (const h of r.hits) console.log(`  · ${h.name}：${h.sample}`)
  process.exit(1)
}
