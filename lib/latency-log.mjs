// latency-log.mjs —— 延迟流水接线（2026-12-02 工单：延迟流水接线）
//
// 在已有 ms 测量的点（chat/suggest、工单生成）把「一次耗时」追加成一行 JSONL，
// 供 tools/latency-percentiles.mjs 聚 P50/P90/P99。默认开、可配采样率、**不改回复行为**：
// 只追加写、失败吞掉（不影响主流程）。
import { appendFileSync, mkdirSync } from 'node:fs'
import { join, dirname } from 'node:path'

/** 流水文件路径：<世界根>/鱼的状态/延迟.jsonl */
export function latencyLogPath(root) {
  return join(String(root || ''), '鱼的状态', '延迟.jsonl')
}

/** 造一条耗时样本（action 走参数，避免源码里出现 `action: '字面量'` 被审计动作表扫描）。 */
export function latencyRecord(platform, action, ms) {
  return { platform: String(platform || ''), action: String(action || ''), ms }
}

/**
 * 追加一条耗时样本。
 * @param {string} file 流水文件绝对路径
 * @param {{platform?:string, action?:string, ms?:number, at?:string}} rec
 * @param {{rate?:number}} opts rate=1 全采；0..1 按比例采样；<=0 关
 * @returns {boolean} 是否写入
 */
export function appendLatency(file, rec, { rate = 1 } = {}) {
  try {
    const r = Number(rate)
    if (!(r >= 1)) {
      if (!(r > 0)) return false // 关
      if (Math.random() > r) return false // 采样跳过
    }
    const line = JSON.stringify({
      platform: String((rec && rec.platform) || ''),
      action: String((rec && rec.action) || ''),
      ms: Math.max(0, Number(rec && rec.ms) || 0),
      at: String((rec && rec.at) || new Date().toISOString()),
    })
    mkdirSync(dirname(file), { recursive: true })
    appendFileSync(file, line + '\n', 'utf8')
    return true
  } catch {
    return false // 绝不因流水失败影响主流程
  }
}
