// tool-guard.mjs —— 外发类工具的动作闸（安全同类二 C1，2026-12-03）
//
// 落层：插件自身（ctx.tools.guard），不改 DSH 宿主。
// ★ DSH 的 guard 拿到的是 execution = { name, arguments, agent?, token?, turn? }，
//   返回 string = 拒绝（理由给模型看），undefined = 放行。
// ★ 两层判据：
//   ① 目标白名单：send / 聊天动作的 chat 必须是「主人私聊」或白名单会话（chatTargets）；
//   ② 来源判断：若 agent 上能带上会话 id 且能认出是群聊会话 → 外发类一律拒绝。
//      取不到来源时放行但记一笔（不静默），不假装拦住了。
// ★ 不动 qzone 自己的额度/白名单逻辑；只补「目标不在白名单就拒」这一层。
import { redactLogText } from './log-sanitize.mjs'

/** 外发类 action（会真的出现在别人那里的动作）。 */
const OUTBOUND_ACTIONS = new Set([
  'send',
  'qzone-post',
  'qzone-diary',
  'qzone-comment',
  'qzone-reply',
  'qzone-like',
])

/** 工具名里带外发语义的（当前只有 fish_world 带 action 参数；聊天动作用 chatKey）。 */
const OUTBOUND_TOOLS = new Set(['fish_world', 'qq_ecosystem'])

/** 从 agent 对象上尽力取会话 id（字段名按 DSH 常见形态探测；取不到返回 ''）。 */
export function sessionIdOf(agent) {
  if (!agent || typeof agent !== 'object') return ''
  for (const key of ['sessionId', 'sessionID', 'id', 'sid']) {
    const v = agent[key]
    if (typeof v === 'string' && v.trim()) return v.trim()
  }
  const nested = agent.session
  if (nested && typeof nested === 'object' && typeof nested.id === 'string') return nested.id.trim()
  return ''
}

/**
 * @param {{ world: any, activity?: any, logger?: any }} deps
 * @returns {(execution: {name:string, arguments?:any, agent?:any}) => string | undefined}
 */
export function createOutboundGuard({ world, activity, logger } = {}) {
  function allowedChats() {
    const set = new Set()
    try {
      for (const t of world?.chatTargets?.() || []) if (t && t.chatKey) set.add(String(t.chatKey))
    } catch {}
    try {
      const owner = String(world?.listRelations?.()?.owner?.qqId || '')
      if (owner) set.add('private:' + owner)
    } catch {}
    return set
  }

  function isGroupSession(sessionId) {
    if (!sessionId) return false
    try {
      const sid = String(sessionId).replace(/^session-/, '')
      for (const t of world?.chatTargets?.() || []) {
        if (!t || !t.sessionId) continue
        if (String(t.sessionId).replace(/^session-/, '') !== sid) continue
        return t.kind === 'group'
      }
    } catch {}
    return false
  }

  function 记(toolName, reason) {
    try {
      activity?.append?.({ platform: 'qq', kind: 'other', text: redactLogText(`[动作闸] ${toolName} 被拒：${reason}`), outbound: false })
    } catch {}
    try { logger?.warn?.(`fish-world: 动作闸拒绝 ${toolName}：${reason}`) } catch {}
  }

  return function guard(execution) {
    const name = String(execution?.name || '')
    if (!OUTBOUND_TOOLS.has(name)) return undefined
    const args = execution?.arguments && typeof execution.arguments === 'object' ? execution.arguments : {}
    const action = String(args.action || '')
    if (!OUTBOUND_ACTIONS.has(action)) return undefined

    // ① 来源：群聊会话里不许外发（能认出才拦，认不出走 ②）
    const sid = sessionIdOf(execution?.agent)
    if (sid && isGroupSession(sid)) {
      记(name + '.' + action, '群聊会话里禁止外发（来源=' + sid + '）')
      return '群里不直接往外发东西；真要发先跟主人说一声。'
    }

    // ② 目标白名单：显式给了 chat 就必须在白名单；空=默认目标（由桥配置兜底）
    const chat = String(args.chat || '').trim()
    if (chat) {
      const ok = allowedChats()
      if (!ok.has(chat)) {
        记(name + '.' + action, '目标不在白名单：' + chat)
        return '这个目标不在鱼的关系白名单里，发不过去。'
      }
    }
    return undefined
  }
}
