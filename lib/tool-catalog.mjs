// tool-catalog.mjs —— 鱼的工具目录（A14 · 2026-12-07）
//
// 一份随包分发的 `data/工具清单.json` + 三个动作（tools 看 / tool-info 详情 / tool-install 装）。
//   · needs 只描述「可探测」的东西：python-pkg（import）、command（where）、file（exists）。
//   · 缺依赖不静默：明确写出「缺什么」+ 对应安装命令。
//   · 清单缺失/损坏 → 返回空列表 + 明确说明，不崩。
//   · 安装命令只来自清单（不接受模型现编），spawn+argv 不 shell，失败原文照抄。
//   · 不写本机绝对路径：`~` 与相对路径由解析器展开。
import { readFileSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { execFileSync, spawn } from 'node:child_process'

const DEFAULT_PATH = fileURLToPath(new URL('../data/工具清单.json', import.meta.url))
const INSTALL_TIMEOUT_MS = 300000

function expandHome(p) {
  const s = String(p == null ? '' : p)
  if (s === '~') return homedir()
  if (s.startsWith('~/') || s.startsWith('~\\')) return join(homedir(), s.slice(2))
  return s
}

function findPython() {
  const e = String(process.env.DSH_FISH_PYTHON || '').trim()
  if (e && existsSync(e)) return e
  for (const name of ['python', 'python3']) {
    try {
      const out = execFileSync('where', [name], { encoding: 'utf8', windowsHide: true }).trim().split(/\r?\n/)[0]
      if (out) return out
    } catch {}
  }
  return ''
}

/** 默认依赖探测。返回 {ok, detail}。 */
function defaultProbeNeed(need) {
  const t = String(need && need.type || '')
  if (t === 'python-pkg') {
    const py = findPython()
    if (!py) return { ok: false, detail: '没找到 python' }
    try {
      execFileSync(py, ['-c', `import ${need.name}`], { windowsHide: true, stdio: 'ignore' })
      return { ok: true, detail: need.name + ' 已装' }
    } catch {
      return { ok: false, detail: `缺 python 包 ${need.name}` }
    }
  }
  if (t === 'command') {
    try {
      const out = execFileSync('where', [need.name], { encoding: 'utf8', windowsHide: true }).trim()
      if (out) return { ok: true, detail: need.name + ' 在 PATH' }
    } catch {}
    return { ok: false, detail: `命令 ${need.name} 不在 PATH` }
  }
  if (t === 'file') {
    const p = expandHome(need.path)
    return existsSync(p) ? { ok: true, detail: p } : { ok: false, detail: `缺文件 ${need.path}` }
  }
  return { ok: false, detail: '未知依赖类型：' + t }
}

/** 把一条命令串拆成 argv（尊重引号），交给 spawn 时绝不 shell。 */
export function tokenize(cmd) {
  const out = []
  const re = /(?:[^\s"']+|"[^"]*"|'[^']*')+/g
  let m
  while ((m = re.exec(String(cmd || ''))) !== null) out.push(m[0].replace(/^["']|["']$/g, ''))
  return out
}

function defaultRunInstall(argv) {
  return new Promise((resolve) => {
    if (!argv.length) return resolve({ code: -1, stdout: '', stderr: '空命令' })
    let child
    try { child = spawn(argv[0], argv.slice(1), { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }) }
    catch (e) { return resolve({ code: -1, stdout: '', stderr: 'spawn 失败：' + String(e?.message || e) }) }
    let out = ''
    let err = ''
    let done = false
    const finish = (v) => { if (done) return; done = true; clearTimeout(timer); resolve(v) }
    const timer = setTimeout(() => { try { child.kill() } catch {}; finish({ code: -2, stdout: out, stderr: '安装超时' }) }, INSTALL_TIMEOUT_MS)
    child.stdout.on('data', (d) => { out += d })
    child.stderr.on('data', (d) => { err += d })
    child.on('error', (e) => finish({ code: -3, stdout: out, stderr: String(e?.message || e) }))
    child.on('close', (code) => finish({ code, stdout: out, stderr: err }))
  })
}

export function createToolCatalog({ catalogPath = DEFAULT_PATH, config, logger, probe, runInstall } = {}) {
  const probeNeed = typeof probe === 'function' ? probe : defaultProbeNeed

  function load() {
    let raw
    try { raw = readFileSync(catalogPath, 'utf8') }
    catch (e) { return { ok: false, error: '工具清单读不到：' + String(e?.message || e), tools: [], path: catalogPath } }
    let j
    try { j = JSON.parse(raw.replace(/^\uFEFF/, '')) }
    catch (e) { return { ok: false, error: '工具清单不是合法 JSON：' + String(e?.message || e), tools: [], path: catalogPath } }
    if (!j || !Array.isArray(j.tools)) return { ok: false, error: '工具清单缺 tools 数组', tools: [], path: catalogPath }
    return { ok: true, tools: j.tools, path: catalogPath }
  }

  // ★ 2026-12-07（性能）：状态探测要 spawn（`where` / `python -c import`），一次 /tools 要探
  //   6 个工具十几个 need ⇒ 实测 3.4 秒，面板「鱼的工具」页跟着卡。这里加 60 秒缓存：
  //   面板反复打开只探一次；装完工具（install）会主动失效，不会显示陈旧状态。
  const STATUS_TTL_MS = 60000
  const statusCache = new Map() // id -> { at, status }
  function statusOf(tool, { force = false } = {}) {
    const id = String((tool && tool.id) || '')
    const now = Date.now()
    if (!force && id) {
      const hit = statusCache.get(id)
      if (hit && now - hit.at < STATUS_TTL_MS) return hit.status
    }
    const needs = Array.isArray(tool && tool.needs) ? tool.needs : []
    const missing = []
    for (const n of needs) {
      const r = probeNeed(n)
      if (!r.ok) missing.push({ type: n.type, name: n.name || n.path || '', detail: r.detail })
    }
    const status = { ready: missing.length === 0, missing }
    if (id) statusCache.set(id, { at: now, status })
    return status
  }

  /** 列全部条目 + 状态。清单坏 → 空列表 + 说明（不崩）。 */
  function list({ force = false } = {}) {
    const L = load()
    if (!L.ok) return { ok: true, items: [], error: L.error }
    const items = L.tools.map((t) => {
      const s = statusOf(t, { force })
      return {
        id: String(t.id || ''), name: String(t.name || ''), summary: String(t.summary || ''), kind: String(t.kind || ''),
        status: s.ready ? '可用' : '缺依赖',
        missing: s.missing.map((m) => m.detail),
        example: String(t.example || ''),
      }
    })
    return { ok: true, items }
  }

  /** 单条详情：缺什么、装什么、怎么调、docs、可照抄示例。 */
  function info(id, { force = false } = {}) {
    const L = load()
    if (!L.ok) return { ok: false, error: L.error }
    const t = L.tools.find((x) => String(x && x.id) === String(id || ''))
    if (!t) return { ok: false, error: '没有这个工具：' + id }
    const s = statusOf(t, { force })
    return {
      ok: true, id: t.id, name: t.name, summary: t.summary, kind: t.kind,
      ready: s.ready, missing: s.missing,
      install: t.install || null, use: t.use || null, example: String(t.example || ''), docs: String(t.docs || ''), since: String(t.since || ''),
    }
  }

  /** 装：只跑清单里的命令，需 confirm；失败原文照抄；成功重探一次。 */
  async function install(id, { confirm } = {}) {
    const L = load()
    if (!L.ok) return { ok: false, error: L.error }
    const t = L.tools.find((x) => String(x && x.id) === String(id || ''))
    if (!t) return { ok: false, error: '没有这个工具：' + id }
    const cmd = String((t.install && (t.install.windows || t.install.command)) || '').trim()
    if (!cmd) return { ok: false, error: '这个工具没有安装命令（内置 / 无需安装）' }
    if (confirm !== true && String(confirm) !== 'data-write') {
      return { ok: false, needConfirm: true, error: '装工具是高危操作，需要 confirm=true 重发' }
    }
    const argv = tokenize(cmd)
    const run = typeof runInstall === 'function' ? runInstall : defaultRunInstall
    const r = await run(argv)
    if (!r || r.code !== 0) {
      return { ok: false, error: '安装失败（退出码 ' + (r && r.code) + '）：' + String((r && (r.stderr || r.stdout)) || '').trim().slice(-800) }
    }
    // 装完必须重探（★ force）：否则 60 秒缓存会把「刚装好」显示成「还缺依赖」。
    const s = statusOf(t, { force: true })
    return { ok: true, id: t.id, installed: true, ready: s.ready, missing: s.missing }
  }

  /**
   * 常驻上下文用的一句话工具摘要（判据11）+ 触发场景（判据12 冷启动）。
   * 清单空/坏 ⇒ 返回 ''（不改变既有 prompt，M6）。
   *
   * ★ 为什么要写「什么时候用」：只列名字，冷启动时她看到「帮我抠这张图」未必把
   *   「抠图」连到 cutout。把用户真会说的说法写进去，等于给她一张「听到什么用哪个」的表。
   */
  function summaryLine() {
    const L = load()
    if (!L.ok || !L.tools.length) return ''
    const parts = L.tools.map((t) => {
      const s = statusOf(t) // 摘要走缓存即可（这里没有强制重探的需求）
      return `${t.name}(${t.id}${s.ready ? '' : '·缺依赖'})`
    })
    const triggers = L.tools
      .filter((t) => String(t.trigger || '').trim())
      .map((t) => `${String(t.trigger).trim()}→${t.id}`)
    return '你可以用这些工具：' + parts.join('、') +
      '。要看全部 / 装 / 用：fish_world action=tools（列表）、tool-info（要 id 看详情）、tool-install（要 id + confirm 装）。' +
      (triggers.length ? '听到这些就用对应工具：' + triggers.join('；') + '。' : '')
  }

  return { list, info, install, summaryLine }
}
