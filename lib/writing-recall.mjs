// 写作入口召回（2026-12-03 · 工单「DeepSeek替代本地小模型」P1 第三条）。
//
// ── 缺口 ──
// 知识库有 15 条 craft-* 写作技巧（非线性叙事/短句节奏/别升华…），但只有**收消息**那条链路
// 走 recall；她写日记 / 发动态 / 编故事时，这些写作条目一条都不进上下文 ⇒ 写了等于没学。
// 这个模块把「写作前按主题检索知识库、只挑写作类、排成一小段」做成可测的一步。
//
// ── 边界 ──
// · 只取 category=knowledge（知识库公开条目），受预算（默认 ≤3 条，每条截断）；
// · 只挑写作相关（id 以 craft- 开头，或名字/含义命中写作词）—— 不把角色/外观条目塞进写作 prompt；
// · 关开关 / 检索失败 / 没命中 → 返回空串，写作 prompt 逐字不变。
import { isCloudSafeDoc } from './rerank.mjs'

/** 写作主题的默认检索词（写作入口没有用户消息，用这些当 query 的兜底）。 */
export const WRITING_QUERY_FALLBACK = '怎么写 具体 节奏 结构 结尾 叙事'

/** 判断一条知识是不是「写作类」。 */
const WRITING_WORDS = /叙事|节奏|结尾|升华|结构|场景|对话|描写|写作|伏笔|视角|反转|铺垫|短句|开场|人设|故事/
export function isWritingItem(hit) {
  const id = String(hit?.id || hit?.item?.id || '')
  if (/^craft-/i.test(id) || /^kb:craft-/i.test(id)) return true
  const item = hit?.item || {}
  const text = [item.name, item.meaning, item.usage, hit?.name, hit?.text].filter(Boolean).join(' ')
  return WRITING_WORDS.test(text)
}

/**
 * 把知识库检索结果排成「写作参考」一小段。
 *
 * @param {object[]} hits  knowledge.search() 的 hits
 * @param {object} opts
 * @param {number} [opts.limit=3]     最多几条
 * @param {number} [opts.maxChars=90] 每条正文截多少字
 * @returns {string}  空串 = 没有可用条目（prompt 不加东西）
 */
export function formatWritingRecall(hits = [], { limit = 3, maxChars = 90 } = {}) {
  const list = Array.isArray(hits) ? hits : []
  const rows = []
  for (const hit of list) {
    if (!hit) continue
    // 隐私：只放可发云的公开知识类（和精排同一把尺）
    const item = hit.item || {}
    const probe = { ...item, category: item.category || 'knowledge' }
    if (!isCloudSafeDoc(probe)) continue
    if (!isWritingItem(hit)) continue
    const name = String(hit.name || item.name || '').trim()
    // ★ 优先用 item.meaning/usage：hit.text 是 knowledge.brief() 拼的（含「；是什么：」「[事实]」等
    //   标记，还会把 name 重复一遍）。没有 item 时退回 hit.text。
    const rawBody = [item.meaning, item.usage].filter(Boolean).join('；') || String(hit.text || '')
    const body = rawBody.replace(/\s+/g, ' ').replace(/\[[^\]]{1,6}\]/g, '').trim()
    if (!name && !body) continue
    const line = (name ? name + '：' : '') + body.slice(0, maxChars)
    if (rows.includes(line)) continue
    rows.push(line)
    if (rows.length >= Math.max(1, Number(limit) || 3)) break
  }
  if (!rows.length) return ''
  return '【写作参考】（来自知识库，写作时照这个来，别硬套）\n' + rows.map((r) => '· ' + r).join('\n')
}

/**
 * 造一个「写作前现查知识库」的取数器。取不到/没开就返回空串。
 *
 * @param {object} deps
 * @param {(q:string, o:object)=>Promise<{ok:boolean,hits?:object[]}>} deps.search  knowledge.search
 * @param {() => boolean} [deps.enabled]  开关（默认开；关掉返回空串）
 */
export function createWritingRecall({ search, enabled = () => true } = {}) {
  return async function writingRecall(topic = '', { limit = 3 } = {}) {
    try {
      if (!enabled() || typeof search !== 'function') return ''
      const q = String(topic || '').trim() || WRITING_QUERY_FALLBACK
      const got = await search(q, { limit: 8 })
      if (!got || got.ok === false) return ''
      return formatWritingRecall(got.hits || [], { limit })
    } catch {
      return ''
    }
  }
}
