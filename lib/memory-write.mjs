// 记忆写入端（内置）——把「值得长期记住的事」写进会话记忆库。
//
// ── 为什么要有这个文件（2026-11-24 主人拍板）──
// 心情、记忆两个上游插件在同一天被卸掉（重复的第二套）。心情已经内置进 lib/mood.mjs；
// 记忆只卸掉了**写入端** —— 读取端一直在：
//   · lib/memory-hub.mjs 的 recall()（提示词里那段「你记得的事」）
//   · lib/memory-digest.mjs（每日摘要）
//   · 面板「鱼的记忆」（lib/memory-hub.mjs 的账本）
// 于是卸完以后**读得到、写不进去**：新对话不再产生记忆。这一层补的就是写入。
//
// ── 怎么记 ──
// 鱼自己在聊天里调 fish_world(action=remember)，不额外调模型、不多花钱。
// （上游也是这个机制：系统提示里告诉她「该记的直接记」，不需要等谁提醒。）
//
// ── 边界 ──
//  · 落在与旧库完全相同的格式（session-<会话id>.json），读取端一行不用改；
//  · 同一个「事实键」只留最新那条，旧条标「已被取代」不删；
//  · 同一句话不重复记；一份库最多 2000 条，超了丢最旧；
//  · 会话库读不出来时**不覆盖**（那是把已经记下的东西一次抹掉），如实报错；
//  · 写完回读确认，不假成功。
//
// 没有抄上游代码（见 docs/inlined.md：只按它的数据格式对齐，行为口径参考）。
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { DSH_HOME } from './paths.mjs'

/** 会话库目录（与上游同路径；DSH_HOME 下那个名字常是指向「鱼的记忆」的联接）。 */
export const MEMORY_STORE_FOLDER = 'fish-memory'
/** 一份会话库最多多少条，超了从最旧开始丢（每次写入都执行）。 */
export const MEMORY_MAX_ITEMS = 2000
/** 只认上游那种文件名；别的一律不碰。 */
const SESSION_FILE = /^session-[A-Za-z0-9_-]+\.json$/

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
  } catch {
    return null
  }
}

/** 同目录暂存再改名：写到一半失败不会把正在用的库写坏。 */
function writeJsonAtomic(file, data) {
  const staged = `${file}.${randomUUID()}.tmp`
  writeFileSync(staged, JSON.stringify(data, null, 2), 'utf8')
  renameSync(staged, file)
}

function safeSessionId(value) {
  return String(value == null ? '' : value).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 80)
}

/** 最新的会话库文件：按记忆条目的时间挑，而不是按文件 mtime（备份/迁移会碰 mtime）。 */
export function latestStoreFile({ home = DSH_HOME } = {}) {
  const dir = join(home, MEMORY_STORE_FOLDER)
  if (!existsSync(dir)) return ''
  let best = null
  for (const name of readdirSync(dir)) {
    if (!SESSION_FILE.test(name)) continue
    const data = readJson(join(dir, name))
    const list = Array.isArray(data?.memories) ? data.memories : []
    const score = list.reduce((max, item) => Math.max(max, Date.parse(item?.at || item?.createdAt || 0) || 0), 0)
    if (!best || score > best.score) best = { file: join(dir, name), score }
  }
  return best ? best.file : ''
}

/**
 * 记一条。
 *
 * @param {object} opts
 * @param {string} opts.text        记忆内容（必填）
 * @param {string} [opts.sessionId] 当前会话 id —— 决定写进哪份库
 * @param {string} [opts.chatKey]   当前聊天（group:xxx / private:xxx）：写一条 trace，
 *                                  让读取端能认出这份库属于哪个房间（重启后也认得）
 * @param {string[]} [opts.tags]
 * @param {string} [opts.key]       事实键：同一件事用同一个键，新条会取代旧条
 * @param {number} [opts.importance] 0~1
 * @param {string} [opts.category]  event / stable_profile …
 * @returns {{ok:boolean, file?:string, id?:string, replaced?:string, duplicate?:boolean, error?:string}}
 */
export function addMemory({
  home = DSH_HOME,
  sessionId = '',
  chatKey = '',
  text = '',
  tags = [],
  key = '',
  importance = 0.6,
  category = '',
  source = '她自己记的',
  now = () => new Date(),
} = {}) {
  const body = String(text == null ? '' : text).trim()
  if (!body) return { ok: false, error: '记忆内容不能为空' }

  const dir = join(home, MEMORY_STORE_FOLDER)
  const sid = safeSessionId(sessionId)
  const file = sid
    ? join(dir, `session-${sid}.json`)
    : (latestStoreFile({ home }) || join(dir, 'session-unknown.json'))

  let store = null
  if (existsSync(file)) {
    store = readJson(file)
    // ★ 坏文件不许覆盖：那等于把已经记下的东西一次抹掉。
    if (!store || typeof store !== 'object' || !Array.isArray(store.memories)) {
      return { ok: false, file, error: '会话库读不出来，不覆盖它（先备份再修）' }
    }
  } else {
    store = { version: 2, memories: [], traces: [] }
  }

  // 同一句话不重复塞（与上游一致：同一条一天最多记一次）。
  const same = store.memories.find((item) => String(item?.text || '').trim() === body)
  if (same) return { ok: false, duplicate: true, file, id: String(same.id || ''), error: '这条已经记过了' }

  const nowDate = now()
  const at = nowDate.toISOString()
  const id = 'fw' + nowDate.getTime().toString(36) + Math.random().toString(36).slice(2, 7)
  const imp = Number.isFinite(Number(importance)) ? Math.min(1, Math.max(0, Number(importance))) : 0.6
  const factKey = String(key || '').trim()

  // 同一个键 = 同一件事：旧的那条标「已被取代」，写进去的是新的那条（不删）。
  let replaced = ''
  if (factKey) {
    for (const item of store.memories) {
      if (item && item['事实键'] === factKey && !item['已被取代']) {
        item['已被取代'] = { 被谁: 'pending', 为什么: '新写下的记忆取代了它', 作废于: at }
        replaced = String(item.id || '')
      }
    }
  }

  const entry = {
    id,
    // ★ 与 fish-memory-bridge 同一个口径：字段先留着，但**只写不读**（读取端按会话推 scope）。
    scope: 'home',
    text: body,
    at,
    createdAt: at,
    category: String(category || (imp >= 1 ? 'stable_profile' : 'event')),
    importance: imp,
    emotion: null,
    tags: Array.isArray(tags) ? tags.map(String).map((s) => s.trim()).filter(Boolean).slice(0, 8) : [],
    source: String(source || '她自己记的'),
    reinforcedAt: null,
    lastReinforcedDay: null,
    related: [],
    activation0: 1,
    ...(factKey ? { 事实键: factKey } : {}),
  }

  if (replaced) {
    for (const item of store.memories) {
      if (item && item['事实键'] === factKey && item['已被取代'] && item['已被取代'].被谁 === 'pending') {
        item['已被取代'].被谁 = id
      }
    }
  }

  store.memories = [...store.memories, entry].slice(-MEMORY_MAX_ITEMS)
  store.version = Number(store.version) || 2

  // 房间线索：读取端（memory-hub 的 roomOfSession）从 traces 的 query 里认房间。
  // 只写最近这些，不无限攒。
  if (chatKey) {
    store.traces = Array.isArray(store.traces) ? store.traces : []
    store.traces.push({ at, query: String(chatKey), kind: 'write', by: 'fish-world' })
    store.traces = store.traces.slice(-200)
  }
  // 被「忘记」的条目：读取端按这个列表跳过，写入时保留不丢。
  if (!Array.isArray(store.deleted)) store.deleted = []

  mkdirSync(dir, { recursive: true })
  writeJsonAtomic(file, store)

  // 回读确认：写进去再读回来，真有条才算成功（不假成功）。
  const after = readJson(file)
  const landed = Array.isArray(after?.memories) && after.memories.some((item) => item && item.id === id)
  if (!landed) return { ok: false, file, error: '写进会话库后又读回来对不上' }
  return { ok: true, file, id, replaced, count: after.memories.length }
}
