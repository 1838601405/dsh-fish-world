// bridge-config.mjs —— 主人会话与 QQ 桥投递同源（2026-12-02 工单：方案 1）
//
// 问题：UI 保存的 ownerSession 写的是鱼世界侧（world.setOwner），真正投递 QQ 的桥
//   （第三方 dsh-qq-link）读的是 D:\DSH-home\qq-bridge-config.json 的「私聊会话」⇒ 两套配置不同源，
//   改会话看起来没生效。
// 本模块：保存 ownerSession 时把值**同步写进桥配置**（单一真源 = 桥绑定）。
//   ★ 桥是第三方包：只读写它的**配置文件**，不 patch 代码（工单边界）。
//   写前备份（.bak-<时间戳>）→ 原子写（tmp+rename）→ 回读校验；坏 JSON / 结构不符 ⇒ 不写、明确报错。
import { readFileSync, writeFileSync, renameSync, copyFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'

export const BRIDGE_CONFIG_FILE = 'qq-bridge-config.json'

/** 桥配置文件绝对路径（DSH home 下）。 */
export function bridgeConfigPath(home) {
  return join(String(home || ''), BRIDGE_CONFIG_FILE)
}

function parse(raw) {
  return JSON.parse(String(raw || '').replace(/^\uFEFF/, ''))
}

/** 读桥配置里「私聊会话」当前值（用于 UI 反向初始化下拉，不读插件侧旧值）。 */
export function readOwnerSession(home) {
  const p = bridgeConfigPath(home)
  try {
    const raw = parse(readFileSync(p, 'utf8'))
    const s = String(raw?.['私聊会话'] ?? raw?.['目标会话'] ?? '').trim()
    return { ok: true, session: s, path: p }
  } catch (e) {
    return { ok: false, session: '', path: p, error: String(e?.message || e) }
  }
}

/** 读桥配置里的「令牌」共享密钥（F 项：from-bridge 鉴权用）。空串=没配（放行，向后兼容）。 */
export function readBridgeToken(home) {
  try {
    const raw = parse(readFileSync(bridgeConfigPath(home), 'utf8'))
    const t = raw?.['令牌'] ?? raw?.token ?? ''
    return String(t == null ? '' : t).trim()
  } catch {
    return ''
  }
}

/**
 * 把 ownerSession 同步写进桥配置（私聊会话 / 目标会话 / 绑定[私聊].会话）。
 * @returns {{ok:boolean, session?:string, path?:string, backup?:string, readback?:object, error?:string}}
 */
export function syncOwnerSession(home, sessionId, { nowMs = Date.now() } = {}) {
  const p = bridgeConfigPath(home)
  const sid = String(sessionId == null ? '' : sessionId).trim()
  // 没给 home（如单测 buildRoutes 未传）⇒ 无桥配置可同步，跳过而非报错
  if (!home) return { ok: true, skipped: true, path: p, reason: '未提供 DSH home，跳过桥同步' }
  let raw
  try { raw = parse(readFileSync(p, 'utf8')) } catch (e) {
    // 桥配置不存在 = 没装/没配桥 ⇒ 跳过（不是「坏结构」，不该拦保存）
    if (e && e.code === 'ENOENT') return { ok: true, skipped: true, path: p, reason: '无桥配置，跳过' }
    return { ok: false, path: p, error: '桥配置读不到/坏 JSON：' + String(e?.message || e) }
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, path: p, error: '桥配置结构不符（不是对象）' }
  }
  const hasKey = ('私聊会话' in raw) || ('目标会话' in raw) || Array.isArray(raw['绑定'])
  if (!hasKey) {
    return { ok: false, path: p, error: '桥配置结构不符（没有 私聊会话/目标会话/绑定）' }
  }
  // 只改绑定相关的键，其余原样保留
  const next = { ...raw }
  if ('私聊会话' in next) next['私聊会话'] = sid
  if ('目标会话' in next) next['目标会话'] = sid
  if (Array.isArray(next['绑定'])) {
    next['绑定'] = next['绑定'].map((b) => (b && typeof b === 'object' && b['类型'] === '私聊') ? { ...b, '会话': sid } : b)
  }
  // 写前备份
  const backup = p + '.bak-' + new Date(nowMs).toISOString().replace(/[:.]/g, '-')
  try { copyFileSync(p, backup) } catch (e) { return { ok: false, path: p, error: '备份失败：' + String(e?.message || e) } }
  // 原子写（tmp + rename）
  const tmp = p + '.tmp-' + process.pid
  try {
    writeFileSync(tmp, JSON.stringify(next, null, 2), 'utf8')
    renameSync(tmp, p)
  } catch (e) {
    try { rmSync(tmp, { force: true }) } catch {}
    return { ok: false, path: p, error: '写失败：' + String(e?.message || e) }
  }
  // 回读校验
  let back
  try { back = parse(readFileSync(p, 'utf8')) } catch (e) {
    return { ok: false, path: p, error: '回读失败：' + String(e?.message || e) }
  }
  const got = String(back?.['私聊会话'] ?? back?.['目标会话'] ?? '').trim()
  const readback = { 私聊会话: back?.['私聊会话'], 目标会话: back?.['目标会话'] }
  if (got !== sid) return { ok: false, path: p, backup, readback, error: '回读不一致（写进去的不是 ' + sid + '）' }
  return { ok: true, session: sid, path: p, backup, readback }
}
