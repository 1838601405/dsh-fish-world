// B 站官方字幕 → 与画面帧对齐的「台词时间轴」。
//
// ── 为什么要有这个 ──
// 只看画面能知道「在演什么」，不知道「说了什么」。而 B 站投稿大多有 AI 字幕
// （`x/player/wbi/v2` 的 `subtitle.subtitles`，需要登录态；匿名拿 0 条）。
// 字幕是**文字**，比多抽几帧便宜一个量级，信息密度却高得多。
//
// ── 为什么不把台词画进宫格 ──
// filmstrip 的每格标签栏只有 18px 高、一行字（`fitLabel` 会按格宽截断），
// 中文台词一句 10–20 字，塞进去只会被截成半句。改成「一句一行」会把图撑到没法看。
// 所以：**图管画面，文本管台词**，两边都带时间戳，模型自己对得上。
// ★ 这条是刻意的取舍，不是没做完 —— 想要「画面里带字幕」得改上游 read-animation
//   的标签契约（MIT 代码），改动面远大于收益。
//
// ── 怎么拿字幕（复用，不重写）──
// WBI 签名那套（mixin 表 + auth_key 分钟级有效期 + 两个端点兜底）在
// `dsh-bili-whale/tools/commands/subtitles.mjs` 里已经写得很细，抄一份必然漂移。
// 这里**只读它落盘的产物**：`<DSH_HOME>/shots/subs/<BV>-<lan>.json`。
// 鱼世界不代持 cookie、不重算签名 —— 需要字幕时让 bili-whale 去取（见 asr 说明）。
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

/** 字幕最长保留多久（bili-whale 的缓存可能被清，太老的就当没有）。 */
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000

/** 一条台词最多多长；超了截断并标出来，不静默丢。 */
const MAX_LINE_CHARS = 120

/** 整个时间轴预算（字符）。够了就停，并说明后面还有多少 —— 同项目里其他预算的口径。 */
const DEFAULT_MAX_CHARS = 4000

/**
 * 字幕 JSON 的清洗：只认 `body[]` 里带 `from`/`to`/`content` 的条目。
 * 不是这个形状就当没有，并说明原因（不猜、不硬解别的格式）。
 *
 * @param {any} raw
 * @returns {{ok:true, lines:Array<{from:number,to:number,text:string}>, lang:string}
 *   | {ok:false, error:string}}
 */
export function normalizeSubtitle(raw) {
  if (!raw || typeof raw !== 'object') return { ok: false, error: '字幕文件不是对象' }
  const body = Array.isArray(raw.body) ? raw.body : null
  if (!body) return { ok: false, error: '字幕文件里没有 body（不是 B 站字幕的格式）' }

  const lines = []
  for (const item of body) {
    if (!item || typeof item !== 'object') continue
    const from = Number(item.from)
    const to = Number(item.to)
    const text = String(item.content ?? '').replace(/\s+/g, ' ').trim()
    // ★ 没 from 或没正文就不算一句 —— 空台词混进时间轴只会让模型以为
    //   「这两秒没人说话」其实是「数据缺字段」。
    //   ★★ 这里必须显式判 null/undefined：`Number(null)` 是 **0**（不是 NaN），
    //   只写 isFinite 会让 `from: null` 从第 0 秒混进时间轴 —— 实测踩到过。
    if (item.from === null || item.from === undefined || item.from === '') continue
    if (!Number.isFinite(from) || !text) continue
    lines.push({
      from,
      to: Number.isFinite(to) && to >= from ? to : from,
      text: text.length > MAX_LINE_CHARS ? text.slice(0, MAX_LINE_CHARS) + '…' : text,
    })
  }
  if (!lines.length) return { ok: false, error: '字幕里没有可用台词（全空或格式不认识）' }
  lines.sort((a, b) => a.from - b.from)
  return { ok: true, lines, lang: String(raw.lang || '') }
}

/** 秒 → `mm:ss`。台词时间轴用短格式，贴到帧标签上不占地方。 */
export function clockOf(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0))
  const m = Math.floor(total / 60)
  const s = total % 60
  return String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0')
}

/**
 * 把字幕切成「每帧那一段说了什么」。
 *
 * 规则：一帧代表它到下一帧之间这段时间；落在窗口里的台词全算这一帧的。
 * ★ 最后一段一直取到片尾 —— 否则最后几十秒的台词全丢。
 *
 * @param {Array<{from:number,to:number,text:string}>} lines
 * @param {number[]} times   画面帧的时间点（秒，递增）
 * @param {number} durationSec
 * @returns {Array<{time:number, text:string}>}
 */
export function linesPerFrame(lines, times, durationSec) {
  const marks = Array.isArray(times) ? times.filter((t) => Number.isFinite(t)) : []
  if (!marks.length) return []
  const total = Number(durationSec) > 0 ? Number(durationSec) : marks[marks.length - 1] + 1

  return marks.map((time, index) => {
    const next = index + 1 < marks.length ? marks[index + 1] : total + 1
    const picked = lines.filter((line) => line.to > time && line.from < next)
    return { time, text: picked.map((line) => line.text).join(' / ') }
  })
}

/**
 * 拼成给模型看的台词时间轴。
 *
 * @param {object} options
 * @param {Array<{from:number,to:number,text:string}>} options.lines
 * @param {string} [options.title]
 * @param {number} [options.durationSec]
 * @param {number} [options.maxChars]
 * @returns {{text:string, used:number, total:number, truncated:boolean}}
 */
export function buildTranscript({ lines, title = '', durationSec = 0, maxChars = DEFAULT_MAX_CHARS } = {}) {
  const list = Array.isArray(lines) ? lines : []
  const head = [
    '【台词】' + (title ? title : ''),
    durationSec > 0 ? '共 ' + list.length + ' 句 · 片长 ' + clockOf(durationSec) : '共 ' + list.length + ' 句',
  ].filter(Boolean).join(' · ')

  const rows = []
  let used = head.length
  let truncated = false
  for (const line of list) {
    const row = '[' + clockOf(line.from) + '] ' + line.text
    if (used + row.length + 1 > maxChars && rows.length) {
      truncated = true
      break
    }
    rows.push(row)
    used += row.length + 1
  }
  const tail = truncated ? '\n（后面还有 ' + (list.length - rows.length) + ' 句，按预算截断了）' : ''
  return { text: head + '\n' + rows.join('\n') + tail, used, total: list.length, truncated }
}

/**
 * 在 bili-whale 的字幕缓存里找一条。
 *
 * ★ **只读，不写、不代取**：这份缓存归 bili-whale，鱼世界不代管它的 cookie 与签名。
 *   找不到就是「还没有字幕」，如实告诉调用方，由它决定要不要请 bili-whale 去取。
 *
 * @param {object} options
 * @param {string} options.home     DSH home
 * @param {string} options.bvid
 * @param {string} [options.prefer] 优先语种，默认 ai-zh → zh-CN → zh
 * @param {number} [options.maxAgeMs]
 * @returns {{ok:true, lines:Array, lang:string, path:string, at:number}
 *   | {ok:false, error:string, dir:string}}
 */
export function findCachedSubtitle({ home, bvid, prefer, maxAgeMs = MAX_AGE_MS } = {}) {
  const dir = join(String(home || ''), 'shots', 'subs')
  const id = String(bvid || '').trim()
  if (!id) return { ok: false, error: '没给 BV 号', dir }
  if (!existsSync(dir)) {
    return { ok: false, error: '还没有字幕缓存目录（bili-whale 没拉过字幕）', dir }
  }

  const wanted = Array.isArray(prefer) && prefer.length ? prefer : ['ai-zh', 'zh-CN', 'zh', 'ai-en', 'en']
  const seen = []
  for (const lang of wanted) {
    const file = join(dir, id + '-' + lang + '.json')
    if (!existsSync(file)) continue
    try {
      const at = statSync(file).mtimeMs
      if (maxAgeMs > 0 && Date.now() - at > maxAgeMs) { seen.push(lang + '(过期)'); continue }
      const normalized = normalizeSubtitle(JSON.parse(readFileSync(file, 'utf8')))
      if (!normalized.ok) { seen.push(lang + '(' + normalized.error + ')'); continue }
      return { ok: true, lines: normalized.lines, lang, path: file, at }
    } catch (error) {
      seen.push(lang + '(读不动：' + String(error?.message || error) + ')')
    }
  }

  // 没命中首选语种时，退而求其次：这个 BV 有别的语种就报给它，免得调用方以为一个字都没有。
  let others = []
  try {
    others = readdirSync(dir).filter((name) => name.startsWith(id + '-') && name.endsWith('.json'))
  } catch {}
  const note = others.length
    ? '有这个 BV 的字幕文件但不是首选语种：' + others.join('、')
    : '这个 BV 还没有字幕缓存'
  return {
    ok: false,
    error: note + (seen.length ? '（试过：' + seen.join('；') + '）' : ''),
    dir,
  }
}

export const __test = { MAX_AGE_MS, MAX_LINE_CHARS, DEFAULT_MAX_CHARS }
