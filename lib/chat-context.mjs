// 每个 QQ 会话的短上下文：群聊/好友私聊走 API 时，只带最近几条。
//
// 为什么单独存：这些会话不再进 DSH，历史不能靠 DSH 的会话；但又不能无限长
// （群聊很快就能刷到几十万 token）。这里按会话存一个小数组，条数和总字符都有上限。
import { createHash } from 'node:crypto'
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

/** 只保留最近 limit 条、且总字符不超过 maxChars（从最旧的开始丢）。 */
export function trimHistory(list, { limit = 20, maxChars = 8000 } = {}) {
  const rows = (Array.isArray(list) ? list : [])
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim())
    .map((m) => ({ role: m.role, content: String(m.content) }))
  const max = Math.max(0, Math.round(Number(limit) || 0))
  const chars = Math.max(1000, Math.round(Number(maxChars) || 0))
  let kept = max > 0 ? rows.slice(-max) : []
  // 从最旧的一条开始丢，直到总字符压到上限内。
  while (kept.length > 1 && kept.reduce((sum, m) => sum + m.content.length, 0) > chars) kept.shift()
  // B4（2026-11-27）：按条丢会把「一问一答」拆开，列表可能以 assistant 开头
  //   （模型当成“我刚说过”往下续，个别 provider 还会报错）。丢掉开头的孤立 assistant，
  //   让历史从 user 起。
  while (kept.length && kept[0].role !== 'user') kept.shift()
  // B5：丢到只剩一条还超上限 ⇒ 截这条内容本身（绝不让它整条绕过 maxChars）。
  if (kept.length === 1 && kept[0].content.length > chars) {
    kept = [{ role: kept[0].role, content: truncateContent(kept[0].content, chars) }]
  }
  return kept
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
  function read(chatKey) {
    try {
      const data = readJson(fileFor(chatKey), [])
      if (Array.isArray(data)) return { messages: data, round: 0, cooldowns: {}, lastAt: 0, lastHits: {} }
      return {
        messages: Array.isArray(data.messages) ? data.messages : [],
        round: Math.max(0, Math.round(Number(data.round) || 0)),
        cooldowns: data.cooldowns && typeof data.cooldowns === 'object' ? data.cooldowns : {},
        // §3.1 时间感：**上一轮**的时间戳（当前轮据此算「距上次对话过去了 <X>」）
        lastAt: Math.max(0, Number(data.lastAt) || 0),
        // 酒馆做法二「上次触发」：`{ 条件档标题: 时间戳 }`（坏值当空，不吞别的字段）
        lastHits: data.lastHits && typeof data.lastHits === 'object' ? data.lastHits : {},
      }
    } catch {
      return { messages: [], round: 0, cooldowns: {}, lastAt: 0, lastHits: {} }
    }
  }

  function write(chatKey, next) {
    try {
      writeJson(fileFor(chatKey), {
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
    return read(chatKey).messages
  }

  function save(chatKey, list) {
    // 只换 messages，**保留 round / cooldowns / lastAt / lastHits**（否则每次存历史都把状态清了）
    // ★ 走串行队列：save 是整文件写，与 append/patchState 并发会互相覆盖。
    return serialize(chatKey, () => write(chatKey, { ...read(chatKey), messages: Array.isArray(list) ? list : [] }))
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
      // ★ 不能再调 save()：save 自己也要抢同一把锁 ⇒ 自己等自己（死锁）。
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

  return { dir: () => dir, fileFor, load, save, append, trim: trimHistory, clear, chats, state, bumpRound, patchState }
}
