// latency-stats.mjs —— 延迟分位数聚合（2026-12-02 工单：推理侧两条检查 之一）
//
// 手册结论：延迟是右偏分布，平均值会被长尾拉平；要盯 P50/P90/P99，别只看均值。
// 本模块**纯本地计算、零模型调用、不改任何投放**：只把一串毫秒样本聚成分位数。
//
// ★ 用「最近秩 nearest-rank」定义（离散样本最直观）：
//   第 p 百分位 = 升序数组里第 ceil(p/100 * n) 个（1-based，夹在 [1,n]）。
//   这样 49 条 100ms + 1 条 5000ms 时 P99 = 5000（长尾在 P99 现形），而 P50/P90 = 100、均值≈198（被拉平）。

/** 升序数组的第 p 百分位（nearest-rank）。空数组返回 0。 */
export function percentile(sortedAsc, p) {
  const n = Array.isArray(sortedAsc) ? sortedAsc.length : 0
  if (!n) return 0
  const pp = Math.min(100, Math.max(0, Number(p) || 0))
  const rank = Math.ceil((pp / 100) * n) // 1-based
  const idx = Math.min(n - 1, Math.max(0, rank - 1))
  return sortedAsc[idx]
}

/**
 * 一组毫秒样本 → {count, mean, p50, p90, p99}（可配 ps）。
 * 过滤非有限/负数；不改入参。
 */
export function summarize(samples, { ps = [50, 90, 99] } = {}) {
  const arr = (Array.isArray(samples) ? samples : [])
    .map((x) => Number(x))
    .filter((x) => Number.isFinite(x) && x >= 0)
    .sort((a, b) => a - b)
  const out = { count: arr.length, mean: 0 }
  for (const p of ps) out['p' + p] = 0
  if (!arr.length) return out
  out.mean = Math.round(arr.reduce((a, b) => a + b, 0) / arr.length)
  for (const p of ps) out['p' + p] = percentile(arr, p)
  return out
}

/**
 * 按「平台+动作」分组聚合最近 n 条。records: [{platform, action, ms}]。
 * @returns {Object<string, {count,mean,p50,p90,p99}>}
 */
export function aggregate(records, { keyOf, n = 50, ps = [50, 90, 99] } = {}) {
  const groups = new Map()
  for (const r of Array.isArray(records) ? records : []) {
    const ms = Number(r && r.ms)
    if (!Number.isFinite(ms) || ms < 0) continue
    const key = typeof keyOf === 'function'
      ? String(keyOf(r))
      : `${String((r && r.platform) || '')}/${String((r && r.action) || '')}`
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(ms)
  }
  const out = {}
  for (const [key, list] of groups) out[key] = summarize(list.slice(-Math.max(1, Number(n) || 50)), { ps })
  return out
}

/** 一行看板文案：`聊天/suggest P50/P90/P99 = 100/100/5000 ms（n=50，均值 198ms）`。 */
export function formatLine(key, s) {
  const x = s || {}
  return `${key} P50/P90/P99 = ${x.p50 || 0}/${x.p90 || 0}/${x.p99 || 0} ms（n=${x.count || 0}，均值 ${x.mean || 0}ms）`
}
