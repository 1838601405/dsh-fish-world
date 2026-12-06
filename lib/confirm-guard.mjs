// confirm-guard.mjs —— 高危动作二次确认（2026-12-02 安全同类二 B1）
//
// 主人 = 一个 QQ 号，号被盗就全开。这里给「高危写动作」加一道单次确认：
//   · 默认集合：改主人绑定 / 改配置 / 删数据 / 发空间 / 评论；
//   · 调用方（面板/脚本）要带 confirm: '<动作名>'（或 confirm: true）才算确认过；
//   · 没带 ⇒ 返回 needConfirm，不执行 —— 前端据此弹一次确认再重发。
// 不动 DSH 宿主，纯插件侧。
export const DEFAULT_CONFIRM_ACTIONS = ['fish-profile', 'config-write', 'data-delete', 'data-write', 'qzone-post', 'qzone-comment', 'qzone-diary']

/** 该动作要不要二次确认（security.confirmActions：false=全关；数组=白名单；其它=默认集合）。 */
export function needsConfirm(action, confirmActions) {
  if (confirmActions === false) return false
  const set = Array.isArray(confirmActions) && confirmActions.length ? confirmActions : DEFAULT_CONFIRM_ACTIONS
  return set.includes(String(action || ''))
}

/**
 * 校验一次高危调用。
 * @param {{action:string, confirm:any, confirmActions:any}} p
 * @returns {{ok:boolean, needConfirm?:boolean, error?:string}}
 */
export function checkConfirm({ action, confirm, confirmActions } = {}) {
  if (!needsConfirm(action, confirmActions)) return { ok: true }
  const c = confirm
  if (c === true) return { ok: true }
  if (String(c || '').trim() === String(action || '').trim()) return { ok: true }
  return { ok: false, needConfirm: true, error: '这是高危操作，需要一次确认（带 confirm: "' + action + '" 重发）' }
}
