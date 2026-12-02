// task-guard.mjs —— 自动任务限权（2026-12-02 安全同类二 C3）
//
// 定时任务/提醒被触发后，只允许「本会话发消息」这类动作；
// 外发类（发到别的会话/空间/评论/抓取）必须主人单次授权（authorizedBy='owner'）。
// 纯函数，接线方在任务执行前调用。
export const LOCAL_ACTIONS = ['reply-session', 'send-session', 'notify-owner', 'write-diary', 'record']
export const OUTBOUND_ACTIONS = ['send-other-chat', 'qzone-post', 'qzone-comment', 'bili-comment', 'browse', 'fetch-url']

/**
 * @param {{action:string, authorizedBy?:string}} p
 * @returns {{ok:boolean, needAuth?:boolean, error?:string}}
 */
export function checkTaskAction({ action, authorizedBy } = {}) {
  const a = String(action || '').trim()
  if (!a) return { ok: false, error: '缺动作名' }
  if (LOCAL_ACTIONS.includes(a)) return { ok: true }
  if (OUTBOUND_ACTIONS.includes(a)) {
    if (String(authorizedBy || '') === 'owner') return { ok: true }
    return { ok: false, needAuth: true, error: '外发动作需要主人单次授权：' + a }
  }
  // 未登记的动作：一律按外发处理（保守）
  if (String(authorizedBy || '') === 'owner') return { ok: true }
  return { ok: false, needAuth: true, error: '未登记的动作按外发处理，需要主人授权：' + a }
}

export const isLocalAction = (a) => LOCAL_ACTIONS.includes(String(a || ''))
export const isOutboundAction = (a) => OUTBOUND_ACTIONS.includes(String(a || ''))
