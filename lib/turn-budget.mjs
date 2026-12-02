// turn-budget.mjs —— 单轮工具调用上限（AGENT_DEV_GUIDE §7.1「限流」中间件缺口）
//
// 纯逻辑：一次对话轮内允许的「工具调用次数」预算。中间件/agent 循环在每次真正调用工具前
// tryConsume()，超了返回 false（调用方据此拦下/收尾）。不碰 DSH 宿主、不猜接线点。
export function createTurnBudget(max = 8) {
  const n = Number(max)
  const limit = Math.max(1, Math.round(Number.isFinite(n) ? n : 8))
  let used = 0
  return {
    get limit() { return limit },
    get used() { return used },
    get remaining() { return Math.max(0, limit - used) },
    /** 尝试占用 n 次工具调用预算；够则占并返回 true，不够返回 false（不占）。 */
    tryConsume(n = 1) {
      const k = Math.max(1, Math.round(Number(n) || 1))
      if (used + k > limit) return false
      used += k
      return true
    },
    reset() { used = 0 },
  }
}
