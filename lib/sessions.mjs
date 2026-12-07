// 会话体积（A22 · 2026-12-07）：只读统计 + 会话归档工具的唯一出口。
//
// 为什么单独一层：宿主会话文件会长到几十 MB（实测单会话 42 MB），侧边栏与
// 会话列表读元数据时明显卡。面板要的是「谁在占地方（Top5）+ 总体积 + >30MB
// 提醒」；这件事只读目录元数据就够了，**不读** session.v4.jsonl.zstd 的内容。
//
// 边界（主人 2026-12-07 定的）：
//   · 只搬不删：真搬由宿主级工具 `$DSH_HOME/tools/session-archive.mjs` 干，
//     本模块只负责「找到它、用 argv 数组调它、把它的 JSON 原样带回去」。
//   · 路由里不 spawn：GET /sessions/usage 纯只读，避免面板一开就动文件。
//   · 不写盘符：公开仓库里不许出现某台机器的绝对路径，默认 `$DSH_HOME/tools/…`，
//     可用环境变量 DSH_FISH_WORLD_SESSION_ARCHIVE 覆盖（见 archiveToolPath）。
import { execFile } from 'node:child_process'
import { existsSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { DSH_HOME } from './paths.mjs'

/** 宿主会话文件（DSH 自己写的那个，本模块只 stat 它，不打开）。 */
export const SESSION_FILE = 'session.v4.jsonl.zstd'
export const BYTES_PER_MB = 1024 * 1024
/** 单会话超过这个体积，面板上提示「建议开新会话」（主人 2026-12-07 定的 30 MB）。 */
export const SESSION_WARN_BYTES = 30 * BYTES_PER_MB
/** 面板「会话体积」卡里列几个。 */
export const SESSIONS_TOP_N = 5
/** 归档工具超时：搬目录是 rename，正常毫秒级；卡住就是盘/权限问题，别让面板一直等。 */
export const ARCHIVE_TIMEOUT_MS = 60_000
/** 工具相对 $DSH_HOME 的固定位置：<DSH_HOME>/tools/session-archive.mjs。 */
export const ARCHIVE_TOOL_RELATIVE = join('tools', 'session-archive.mjs')

function mbOf(bytes) {
  return Math.round((bytes / BYTES_PER_MB) * 10) / 10
}

/** 会话根目录：$DSH_HOME/sessions（DSH 宿主自己的结构，只读）。 */
export function sessionsRoot(home = DSH_HOME) {
  return join(home || DSH_HOME, 'sessions')
}

/**
 * 扫会话目录，算每个会话的体积与最后活动时间。
 *
 * 返回（只读，绝不改文件）：
 *   { ok, root, exists, warnBytes, warnMb, total: {count,mb,bytes},
 *     top: [{workspace,session,id,mb,bytes,lastActive,idleDays,overWarn}],
 *     overWarn: {count,mb,bytes,ids} }
 *
 * @param {{home?:string, topN?:number, warnBytes?:number, now?:number}} [options]
 *   home/warnBytes/now 可注入，测试用它拨表、掰阈值，不靠真实机器状态（AGENTS §6.3）。
 */
export function listSessionUsage({ home = DSH_HOME, topN = SESSIONS_TOP_N, warnBytes = SESSION_WARN_BYTES, now = Date.now() } = {}) {
  const root = sessionsRoot(home)
  const limit = Number(topN) > 0 ? Math.floor(Number(topN)) : SESSIONS_TOP_N
  const warn = Number(warnBytes) > 0 ? Number(warnBytes) : SESSION_WARN_BYTES
  const empty = {
    ok: true,
    root,
    exists: false,
    warnBytes: warn,
    warnMb: mbOf(warn),
    total: { count: 0, mb: 0, bytes: 0 },
    top: [],
    overWarn: { count: 0, mb: 0, bytes: 0, ids: [] },
  }
  if (!existsSync(root)) return empty
  let workspaces = []
  try { workspaces = readdirSync(root) } catch { return empty }
  const all = []
  for (const workspace of workspaces) {
    const wsDir = join(root, workspace)
    let wsStat = null
    try { wsStat = statSync(wsDir) } catch { continue }
    if (!wsStat.isDirectory()) continue
    let sessions = []
    try { sessions = readdirSync(wsDir) } catch { continue }
    for (const session of sessions) {
      const file = join(wsDir, session, SESSION_FILE)
      let st = null
      // 没有会话文件的目录不是会话（也可能是已经归档走的残壳）——跳过，不算错。
      try { st = statSync(file) } catch { st = null }
      if (!st || !st.isFile()) continue
      all.push({ workspace, session, bytes: st.size, mtime: st.mtimeMs })
    }
  }
  const bytesAll = all.reduce((n, item) => n + item.bytes, 0)
  const overWarnItems = all.filter((item) => item.bytes > warn)
  const rows = all
    .slice()
    .sort((a, b) => b.bytes - a.bytes)
    .slice(0, limit)
    .map((item) => ({
      workspace: item.workspace,
      session: item.session,
      id: item.workspace + '/' + item.session,
      mb: mbOf(item.bytes),
      bytes: item.bytes,
      lastActive: new Date(item.mtime).toISOString(),
      idleDays: Math.max(0, Math.floor((Number(now) - item.mtime) / (24 * 3600 * 1000))),
      overWarn: item.bytes > warn,
    }))
  return {
    ok: true,
    root,
    exists: true,
    warnBytes: warn,
    warnMb: mbOf(warn),
    total: { count: all.length, mb: mbOf(bytesAll), bytes: bytesAll },
    top: rows,
    overWarn: {
      count: overWarnItems.length,
      mb: mbOf(overWarnItems.reduce((n, item) => n + item.bytes, 0)),
      bytes: overWarnItems.reduce((n, item) => n + item.bytes, 0),
      ids: overWarnItems.map((item) => item.workspace + '/' + item.session),
    },
  }
}

/**
 * 归档工具在哪：默认 `$DSH_HOME/tools/session-archive.mjs`，环境变量可覆盖。
 * 返回空串 = 没装（调用方要如实报「找不到」，不许假装成功）。
 */
export function archiveToolPath({ home = DSH_HOME, env = process.env } = {}) {
  const override = String(env?.DSH_FISH_WORLD_SESSION_ARCHIVE || '').trim()
  const tool = override || join(home || DSH_HOME, ARCHIVE_TOOL_RELATIVE)
  return existsSync(tool) ? tool : ''
}

/** 给工具的 argv（数组，不是 shell 串）：dry-run 只列，write 才搬。 */
export function archiveArgs(mode = 'dry-run') {
  return mode === 'write' ? ['--write', '--json'] : ['--json']
}

/**
 * 调归档工具（execFile + argv 数组，✗ 不经过 shell，路径里有空格/-- 也不会被拆）。
 *
 * 返回 { ok, mode, tool, data?, stdout, stderr, timeout, code, error? }：
 *   · ok=false 时 error 里是**工具原文**（stderr 优先），面板照抄给人看（AGENTS §6.2）。
 *   · 工具不存在直接返回 ok=false + 明确原因，不 spawn。
 *
 * @param {{mode?:'dry-run'|'write', home?:string, env?:object, timeoutMs?:number,
 *          nodePath?:string, execFileImpl?:Function}} [options]
 *   execFileImpl/nodePath 可注入，测试里用它钉死「argv 里没有 shell 拼接」。
 */
export function runSessionArchive({
  mode = 'dry-run',
  home = DSH_HOME,
  env = process.env,
  timeoutMs = ARCHIVE_TIMEOUT_MS,
  nodePath = process.execPath,
  execFileImpl = execFile,
} = {}) {
  const normalized = mode === 'write' ? 'write' : 'dry-run'
  const tool = archiveToolPath({ home, env })
  if (!tool) {
    return Promise.resolve({
      ok: false,
      mode: normalized,
      tool: '',
      error: '找不到会话归档工具（' + join(home || DSH_HOME, ARCHIVE_TOOL_RELATIVE) + '）；先把它放好再点',
    })
  }
  const args = [tool, ...archiveArgs(normalized)]
  return new Promise((resolve) => {
    const done = (value) => resolve({ mode: normalized, tool, ...value })
    try {
      execFileImpl(
        nodePath,
        args,
        { timeout: timeoutMs, windowsHide: true, maxBuffer: 4 * BYTES_PER_MB },
        (error, stdout, stderr) => {
          const out = String(stdout || '')
          const err = String(stderr || '')
          let data = null
          try { data = JSON.parse(out.trim()) } catch { data = null }
          if (error) {
            const timedOut = error.killed === true || error.code === 'ETIMEDOUT' || /timed?\s?out/i.test(String(error?.message || ''))
            done({
              ok: false,
              timeout: timedOut,
              code: error.code === undefined ? null : error.code,
              // stderr 原文优先：工具的报错往往比 Node 的包装信息具体（AGENTS §6.2「失败原文照抄」）。
              error: (err.trim() || String(error?.message || error || '归档工具执行失败')).slice(0, 4000),
              stdout: out.slice(0, 4000),
              stderr: err.slice(0, 4000),
              data,
            })
            return
          }
          if (!data) {
            done({
              ok: false,
              timeout: false,
              code: null,
              error: ('归档工具没返回 JSON' + (err.trim() ? '：' + err.trim() : '')).slice(0, 4000),
              stdout: out.slice(0, 4000),
              stderr: err.slice(0, 4000),
            })
            return
          }
          done({ ok: true, timeout: false, code: 0, data, stdout: out.slice(0, 4000), stderr: err.slice(0, 4000) })
        },
      )
    } catch (error) {
      done({ ok: false, timeout: false, code: null, error: String(error?.message || error), stdout: '', stderr: '' })
    }
  })
}
