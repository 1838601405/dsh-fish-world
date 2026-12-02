// chat-allow.mjs —— 会话白名单的唯一判据（2026-12-02 安全工单 A/E/H）
//
// 以前白名单散在几处各写一份（轮询 filter、事件订阅 set、ingest find），容易漂。
// 这里收成**一个函数**：入站/出站/收消息入口都调它。
//
// 白名单真源 = 鱼的关系表（world.chatTargets()）里 enabled 的目标
//   ＋ 主人私聊（private:<ownerQQ>，哪怕关系表没写也永远允许）。
// ★ 没有「默认全量」兜底：拿不到关系表 ⇒ 只允许主人私聊，绝不放行全部。
export function allowedChatKeys({ targets = [], ownerQQ = '' } = {}) {
  const keys = new Set()
  const oq = String(ownerQQ || '').trim()
  if (oq) keys.add('private:' + oq)
  for (const t of Array.isArray(targets) ? targets : []) {
    if (!t || t.enabled === false) continue
    const k = String(t.chatKey || '').trim()
    if (k) keys.add(k)
  }
  return keys
}

/**
 * 这个 chatKey 允许吗。
 * @param {string} chatKey 'private:123' / 'group:456'
 * @param {{targets?:Array, ownerQQ?:string}} ctx 白名单真源
 */
export function isAllowedChat(chatKey, ctx = {}) {
  const k = String(chatKey || '').trim()
  if (!k) return false
  return allowedChatKeys(ctx).has(k)
}
