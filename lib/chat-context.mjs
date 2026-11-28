// 每个 QQ 会话的短上下文：群聊/好友私聊走 API 时，只带最近几条。
//
// 为什么单独存：这些会话不再进 DSH，历史不能靠 DSH 的会话；但又不能无限长
// （群聊很快就能刷到几十万 token）。这里按会话存一个小数组，条数和总字符都有上限。
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { readJson, writeJson } from './util.mjs'

function safeKey(chatKey) {
  const raw = String(chatKey || 'unknown')
  const tag = createHash('sha1').update(raw).digest('hex').slice(0, 8)
  const readable = raw.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 60)
  return `${readable || 'chat'}-${tag}`
}

/** 把一条超长内容截到 limit 以内（保留头 + 尾，中间给省略标记）。
 *  B5（2026-11-27）：原来只靠「丢条数」压字符，最后一条本身超长时循环停在第 1 条，
 *  maxChars 被绕过、整条长文照样进 prompt。这里改成直接截内容本身。 */
export function truncateContent(text, limit) {
  const s = String(text ?? '')
  const n = Math.max(0, Math.round(Number(limit) || 0))
  if (s.length <= n) return s
  const marker = '…（中间省略）…'
  if (n <= marker.length + 2) return s.slice(0, n)
  const room = n - marker.length
  const head = Math.ceil(room * 0.7)
  const tail = room - head
  return s.slice(0, head) + marker + (tail > 0 ? s.slice(s.length - tail) : '')
}

/** 只保留最近 limit 条、且总字符不超过 maxChars。
 *
 * ★ 第 7 段 #23（2026-11-27）：从「按条丢」改成「按轮丢」。
 *   旧实现的三个病：
 *    ① `slice(-max)` 按条切，limit 是奇数时会从 assistant 起 —— 把一问一答拆开；
 *    ② 之后 `while (kept[0].role !== 'user') kept.shift()` 会把「只剩一条 assistant」
 *       的情况**整个清空**（实测 6 条压到 1200 字，返回空数组，模型什么都看不到）；
 *    ③ 最新一条超长时，靠 shift 压不下 —— 最新那一轮可能整轮被丢。
 *   新做法：先按轮分组（user + 其后的 assistant 算一轮），从**最旧的一轮**开始丢；
 *   最新一轮永不丢（超长就截内容本身，见 truncateContent）。
 */
export function trimHistory(list, { limit = 20, maxChars = 8000 } = {}) {
  const rows = (Array.isArray(list) ? list : [])
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim())
    .map((m) => ({ role: m.role, content: String(m.content) }))
  if (!rows.length) return []

  const max = Math.max(0, Math.round(Number(limit) || 0))
  const chars = Math.max(1000, Math.round(Number(maxChars) || 0))
  if (max <= 0) return []

  // ① 按「轮」分组：user 开一轮，紧随其后的 assistant 归该轮。
  //    开头的孤立 assistant（旧数据可能这样）单独成一轮，后面会被一起丢掉。
  const turns = []
  for (const m of rows) {
    const cur = turns[turns.length - 1]
    if (m.role === 'user' || !cur || cur.closed) {
      turns.push({ msgs: [m], closed: m.role === 'assistant' })
    } else {
      cur.msgs.push(m)
      cur.closed = true
    }
  }

  const sizeOf = (t) => t.msgs.reduce((s, m) => s + m.content.length, 0)
  const totalOf = (ts) => ts.reduce((s, t) => s + sizeOf(t), 0)

  // ② 从最旧的一轮开始丢 —— 但**最新一轮永不丢**。
  let kept = turns.slice()
  while (kept.length > 1) {
    const tooMany = kept.reduce((s, t) => s + t.msgs.length, 0) > max
    const tooLong = totalOf(kept) > chars
    if (!tooMany && !tooLong) break
    kept.shift()
  }

  // ③ 最新一轮自己就超上限 ⇒ 截它的内容（不整轮丢）。
  //    只截最长的那条，保住问答对的结构。
  if (kept.length === 1 && totalOf(kept) > chars) {
    const turn = kept[0]
    let over = totalOf(kept) - chars
    // 从最长的开始截，轮内保持 role 顺序
    const order = turn.msgs.map((m, i) => ({ i, len: m.content.length })).sort((a, b) => b.len - a.len)
    for (const o of order) {
      if (over <= 0) break
      const target = Math.max(120, turn.msgs[o.i].content.length - over)
      const before = turn.msgs[o.i].content.length
      turn.msgs[o.i] = { role: turn.msgs[o.i].role, content: truncateContent(turn.msgs[o.i].content, target) }
      over -= before - turn.msgs[o.i].content.length
    }
  }

  // ④ 摊平；开头的孤立 assistant（没有配对的 user）不许留 —— 模型会当成「我刚说过」。
  let out = kept.flatMap((t) => t.msgs)
  while (out.length && out[0].role !== 'user') out.shift()
  return out
}

/**
 * @param {{ home: string }} options
 */
export function createChatContext({ home, onWriteError } = {}) {
  const dir = join(home, 'plugin-ecosystem', '.storage', 'fish-world', 'chat-context')

  // ★ 第 3 段 #13（2026-11-27）：按 chatKey 串行化的 Promise 链。
  //
  // 病根：append / bumpRound / patchState 都是「read → 改 → write」，中间隔着文件 I/O。
  //   两条并发消息同时进来时，后写的会用**旧快照**覆盖先写的结果 ——
  //   表现是历史丢一条、轮号少加一，而且不报错（最坏的那种坏法）。
  //
  // 做法：每个 chatKey 一条 Promise 链，同一 key 的读改写排队执行；不同 key 互不阻塞。
  //   对外只暴露**操作**（append / bumpRound / patchState / clear），
  //   不暴露「读全量 + 写全量」（save 保留给内部与既有调用方，但加了锁）。
  const chains = new Map()

  /** 把一个读改写操作排进该 chatKey 的队列；返回它的结果。 */
  function serialize(chatKey, fn) {
    const key = String(chatKey || 'unknown')
    const prev = chains.get(key) || Promise.resolve()
    // 前一个失败不能卡死队列：catch 掉再串下一个。
    const next = prev.catch(() => {}).then(() => fn())
    chains.set(key, next)
    // 队列跑完就清掉，避免 Map 无限长（长跑进程里 chatKey 会累积）。
    next.catch(() => {}).finally(() => {
      if (chains.get(key) === next) chains.delete(key)
    })
    return next
  }

  function fileFor(chatKey) {
    return join(dir, `${safeKey(chatKey)}.json`)
  }

  // ── 文件格式（2026-11-23 升级，**向后兼容**）──
  //   旧：纯数组 `[msg, …]`
  //   新：`{ messages: [msg, …], round: N, cooldowns: {节标识: 轮号} }`
  // ★ 升级理由（施工单 §5 判据 #5/#7）：条件档的 `cooldown` 与惦记的「20 轮内重提 ≤1 次」
  //   都需要**每会话的轮号与冷却状态**，而它们天然跟会话走 —— 和历史存一起最省事
  //   （主人 2026-11-23 选 A：`chatContext` 加 round 字段）。
  // ★ 旧数组文件照读（`read` 里包一层），**历史一条都不能丢**。
  //
  // ★ 第 7 段 #22（2026-11-27）：文件顶层带 schema 版本，读规则同 util.readJsonVersioned：
  //   更高版本 → 拒绝读（当空，不覆盖）；更低版本 → 迁移后立即写回；坏结构 → 当空不覆盖。
  //   历史文件的三种形态都要认：
  //     v1 = 纯数组 `[msg, …]`（最早的格式）
  //     v2 = `{ messages, round, cooldowns }`（2026-11-23 加状态）
  //     v3 = 当前：再加 lastAt / lastHits + 顶层 schema
  const SCHEMA = 3

  function emptyState() {
    return { schema: SCHEMA, messages: [], round: 0, cooldowns: {}, lastAt: 0, lastHits: {} }
  }

  function read(chatKey) {
    const file = fileFor(chatKey)
    if (!existsSync(file)) return emptyState()
    let raw
    try {
      raw = readJson(file, undefined)
    } catch { return emptyState() }
    if (raw === undefined) return emptyState()   // 解析失败：当空，不覆盖

    // v1：纯数组
    if (Array.isArray(raw)) {
      return { ...emptyState(), messages: raw, _migrated: true }
    }
    if (!raw || typeof raw !== 'object') return emptyState()

    const v = Number.isFinite(Number(raw.schema)) ? Math.round(Number(raw.schema)) : 2
    // 更高版本：拒绝读（当空，且**不覆盖原文件** —— 那是别的版本写的）
    if (v > SCHEMA) return { ...emptyState(), _rejected: `schema=${v} 比当前 ${SCHEMA} 新，拒绝读取` }

    return {
      schema: SCHEMA,
      messages: Array.isArray(raw.messages) ? raw.messages : [],
      round: Math.max(0, Math.round(Number(raw.round) || 0)),
      cooldowns: raw.cooldowns && typeof raw.cooldowns === 'object' ? raw.cooldowns : {},
      // §3.1 时间感：**上一轮**的时间戳（当前轮据此算「距上次对话过去了 <X>」）
      lastAt: Math.max(0, Number(raw.lastAt) || 0),
      // 酒馆做法二「上次触发」：`{ 条件档标题: 时间戳 }`（坏值当空，不吞别的字段）
      lastHits: raw.lastHits && typeof raw.lastHits === 'object' ? raw.lastHits : {},
      _migrated: v < SCHEMA,
    }
  }

  function write(chatKey, next) {
    try {
      writeJson(fileFor(chatKey), {
        schema: SCHEMA,
        messages: Array.isArray(next.messages) ? next.messages : [],
        round: Math.max(0, Math.round(Number(next.round) || 0)),
        cooldowns: next.cooldowns && typeof next.cooldowns === 'object' ? next.cooldowns : {},
        lastAt: Math.max(0, Number(next.lastAt) || 0),
        lastHits: next.lastHits && typeof next.lastHits === 'object' ? next.lastHits : {},
      })
      remember(chatKey)
      return true
    } catch (error) {
      // B6（2026-11-27）：原来这里 catch 完直接 return false，调用方没人看返回值 ⇒
      //   磁盘满 / 权限错 / 序列化失败全部静默，历史没存进去她照常回话（违反 M20 不许假成功）。
      //   现在交给上层留痕（index.js 接到 logger / activity）。
      try { onWriteError?.({ chatKey, error }) } catch {}
      return false
    }
  }

  function load(chatKey) {
    // ★ 对外仍返回**消息数组**（现有调用方全按数组用，签名不变）
    const s = read(chatKey)
    // ★ 第 7 段 #22 读规则②：更低版本迁移后**立即写回**（下次读就不用再迁）。
    //   写成 v1 数组 / v2 对象的老文件，被读到时就地升级成 v3。
    if (s._migrated) {
      try { write(chatKey, s) } catch {}
    }
    return s.messages
  }

  // ★ 2026-11-28：原 `save(chatKey, list)` 改成**私有**，并改名 `_writeMessages`。
  //   原因（架构约束 3 + 主人 2026-11-28 拍板「收」）：
  //   它接收任意 list 当「整个 messages」写 —— 读到写之间 cooldowns / lastAt 若被改，
  //   这一写会把那些改动冲掉。外面虽有 serialize 串行锁（并发安全），**语义错还在**。
  //   而且 `save` 这名字太通用，留着就是个后门，以后总有人图方便直接调它。
  //   现在：对外只暴露操作（append / patchState / replaceHistory），整文件写只留内部。
  function _writeMessages(chatKey, list) {
    // 只换 messages，**保留 round / cooldowns / lastAt / lastHits**（否则每次存历史都把状态清了）
    return serialize(chatKey, () => write(chatKey, { ...read(chatKey), messages: Array.isArray(list) ? list : [] }))
  }

  /**
   * 压缩历史：把整个 messages 换成压缩后的那份 —— **唯一合法的「整批替换」用途**。
   *
   * ★ 为什么它还在（而不是连它一起删）：idle-compact 压缩完必须整批换掉历史，
   *   没有别的等价做法（clear + 循环 append 会中途半截、还更慢）。
   *   所以保留一个口子，但把名字收到「只干压缩这一件事」，不再是通用的 `save`。
   *   仍然只换 messages 字段，round / cooldowns / lastAt / lastHits 原样保留。
   */
  function replaceHistory(chatKey, entries) {
    return _writeMessages(chatKey, entries)
  }

  /** 每会话状态（施工单 §5 + §3.1 + 酒馆做法二）：轮号、冷却、上一轮时间、命中时间 —— 只读副本，改走 patchState。 */
  function state(chatKey) {
    const s = read(chatKey)
    return {
      round: s.round,
      cooldowns: { ...s.cooldowns },
      lastAt: s.lastAt,
      lastHits: { ...(s.lastHits || {}) },
    }
  }

  /** 轮号 +1，返回新值（每条用户消息调一次）。★ 走该 key 的串行队列。 */
  function bumpRound(chatKey) {
    return serialize(chatKey, () => {
      const s = read(chatKey)
      s.round += 1
      write(chatKey, s)
      return s.round
    })
  }

  /** 合并写入状态（cooldowns 浅合并；round / lastAt 显式给才覆盖）。★ 走串行队列。 */
  function patchState(chatKey, patch = {}) {
    return serialize(chatKey, () => {
      const s = read(chatKey)
      if (patch.cooldowns && typeof patch.cooldowns === 'object') s.cooldowns = { ...s.cooldowns, ...patch.cooldowns }
      const r = Number(patch.round)
      if (Number.isFinite(r)) s.round = Math.max(0, Math.round(r))
      const t = Number(patch.lastAt)
      if (Number.isFinite(t)) s.lastAt = Math.max(0, Math.round(t))
      // 酒馆做法二「上次触发」：浅合并（只加/更新命中过的，旧的不冲掉）
      if (patch.lastHits && typeof patch.lastHits === 'object') {
        s.lastHits = { ...(s.lastHits || {}), ...patch.lastHits }
      }
      write(chatKey, s)
      return state(chatKey)
    })
  }

  // safeKey 是哈希后的文件名；压缩器要按「聊天」而不是文件名枚举，这里记一份映射。
  function indexPath() {
    return join(dir, 'index.json')
  }

  function remember(chatKey) {
    try {
      const map = readJson(indexPath(), {})
      const key = safeKey(chatKey)
      if (!map || map[key] !== chatKey) {
        const next = map && typeof map === 'object' ? { ...map } : {}
        next[key] = chatKey
        writeJson(indexPath(), next)
      }
    } catch {}
  }

  function chats() {
    try {
      const map = readJson(indexPath(), {})
      return Object.values(map || {}).filter((value) => typeof value === 'string')
    } catch {
      return []
    }
  }

  /** 追加一条消息。★ 走串行队列（并发 append 不会互相覆盖）。 */
  function append(chatKey, message, options = {}) {
    return serialize(chatKey, () => {
      const next = trimHistory([...load(chatKey), message], options)
      // ★ 不能再调 _writeMessages()：它自己也要抢同一把锁 ⇒ 自己等自己（死锁）。
      //   这里已在锁内，直接调内部 write。
      write(chatKey, { ...read(chatKey), messages: next })
      return next
    })
  }

  function clear(chatKey) {
    // ★ 清历史 = 重置会话 ⇒ round / cooldowns / lastAt / lastHits 一起归零
    //   （lastAt 不清的话，新会话第一条会算出「距上次对话过去了很久」——那是假的）
    return serialize(chatKey, () => write(chatKey, { messages: [], round: 0, cooldowns: {}, lastAt: 0, lastHits: {} }))
  }

  // ★ 2026-11-28：不再对外暴露 `save`（理由见 _writeMessages 的注释）。
  //   整批替换的唯一口子是语义明确的 replaceHistory（只给压缩用）。
  return { dir: () => dir, fileFor, load, append, trim: trimHistory, clear, chats, state, bumpRound, patchState, replaceHistory }
}
