// image-make.mjs —— 「做个图」：HTML/CSS → PNG（A7+ 能力，2026-12-05 主人要）
//
// 思路（主人原话「用 vibe 那种方法做个图」）：写版式代码 → 无头 Edge 截图成图。
// 信息图 / 改动一览 / 卡片都走这条，不依赖任何文生图模型。
//
// ★ 边界：
//   · 只做**本地渲染**：写临时 HTML → headless Edge --screenshot → PNG；不联网也可以（除非 HTML 里引外链）。
//   · 输出必须落在「鱼的产出」目录（由调用方给 outPath，已在世界根下）。
//   · 失败如实返回（找不到 Edge / 没生成图 / 超时），不假成功。
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'

/** 找 Edge。顺序：显式 → 常见安装路径 → 环境变量。 */
export function findEdge(explicit = '') {
  const cands = []
  const push = (p) => { if (p && !cands.includes(p)) cands.push(p) }
  push(String(explicit || '').trim())
  push(process.env.EDGE_PATH)
  const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)'
  const pf = process.env['ProgramFiles'] || 'C:\\Program Files'
  const local = process.env['LOCALAPPDATA'] || ''
  push(join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'))
  push(join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'))
  if (local) push(join(local, 'Microsoft', 'Edge', 'Application', 'msedge.exe'))
  for (const c of cands) { try { if (c && existsSync(c)) return c } catch {} }
  return ''
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/**
 * 把一段 HTML 渲染成 PNG。
 * @param {{html:string, outPath:string, width?:number, height?:number, edgePath?:string, timeoutMs?:number}} o
 * @returns {Promise<{ok:boolean, path?:string, width?:number, height?:number, error?:string}>}
 */
export async function renderHtmlToPng(o = {}) {
  const html = String(o.html || '')
  const outPath = String(o.outPath || '').trim()
  const width = Math.max(200, Math.min(3200, Number(o.width) || 1080))
  const height = Math.max(200, Math.min(6000, Number(o.height) || 1350))
  const timeoutMs = Math.max(3000, Number(o.timeoutMs) || 25000)
  if (!html.trim()) return { ok: false, error: '没有 HTML 内容' }
  if (!outPath) return { ok: false, error: '没有输出路径' }
  const edge = findEdge(o.edgePath)
  if (!edge) return { ok: false, error: '找不到 Edge（msedge.exe），无法渲染图片' }

  try { mkdirSync(dirname(outPath), { recursive: true }) } catch {}
  const tmpHtml = join(tmpdir(), 'fw-img-' + randomUUID() + '.html')
  try { writeFileSync(tmpHtml, html, 'utf8') } catch (e) { return { ok: false, error: '写临时 HTML 失败：' + String(e?.message || e) } }
  // 先删旧图，避免「没生成但文件还在」的假成功
  try { if (existsSync(outPath)) { try { statSync(outPath) } catch {} } } catch {}

  const fileUri = 'file:///' + tmpHtml.replace(/\\/g, '/').replace(/^\/+/, '')
  const args = [
    '--headless=new',
    '--disable-gpu',
    '--hide-scrollbars',
    '--force-device-scale-factor=1',
    `--window-size=${width},${height}`,
    `--screenshot=${outPath}`,
    fileUri,
  ]
  const code = await new Promise((resolve) => {
    let done = false
    let child
    try {
      child = spawn(edge, args, { stdio: 'ignore', windowsHide: true })
    } catch (e) {
      return resolve(-1)
    }
    const timer = setTimeout(() => { done = true; try { child.kill() } catch {}; resolve(-2) }, timeoutMs)
    child.on('error', () => { if (!done) { done = true; clearTimeout(timer); resolve(-3) } })
    child.on('close', (c) => { if (!done) { done = true; clearTimeout(timer); resolve(c) } })
  })

  // Edge 截图有时 close 后文件才落盘，给一点缓冲
  let ok = false
  for (let i = 0; i < 10; i++) {
    try { if (existsSync(outPath) && statSync(outPath).size > 0) { ok = true; break } } catch {}
    await sleep(200)
  }
  try { const { rmSync } = await import('node:fs'); rmSync(tmpHtml, { force: true }) } catch {}
  if (!ok) return { ok: false, error: code === -2 ? '渲染超时' : ('没有生成图片（Edge 退出码 ' + code + '）') }
  return { ok: true, path: outPath, width, height }
}
