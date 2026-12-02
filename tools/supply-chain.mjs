#!/usr/bin/env node
// tools/supply-chain.mjs —— 供应链检查（2026-12-02 安全同类二 D1，周检固定跑）
//
// 检查：① 插件仓依赖漏洞（npm audit，无 lockfile 如实报）② 依赖锁定是否漂
//      ③ 第三方桥版本/commit ④ 秘密扫描入口是否在。输出可贴进周检。
// 用法：node tools/supply-chain.mjs
import { execSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = join(import.meta.dirname, '..')
const sh = (cmd, cwd = ROOT) => {
  try { return { ok: true, out: execSync(cmd, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim() } }
  catch (e) { return { ok: false, out: String(e?.stdout || e?.message || e).trim() } }
}
const lines = []
const add = (k, v) => lines.push(`${k}：${v}`)

// ① 依赖漏洞
const lock = join(ROOT, 'package-lock.json')
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
const deps = Object.keys({ ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) })
if (!deps.length) {
  add('依赖', '无（插件零第三方依赖）⇒ npm audit 不适用')
} else if (!existsSync(lock)) {
  add('依赖漏洞', '⚠ 有依赖但缺 package-lock.json —— 无法审计，需补锁文件')
} else {
  const a = sh('npm audit --omit=dev --json')
  try {
    const j = JSON.parse(a.out)
    const v = j?.metadata?.vulnerabilities || {}
    add('依赖漏洞', `critical ${v.critical || 0} · high ${v.high || 0} · moderate ${v.moderate || 0} · low ${v.low || 0}`)
  } catch { add('依赖漏洞', 'audit 输出解析失败：' + a.out.slice(0, 120)) }
}

// ② 依赖锁定
if (existsSync(lock)) {
  const g = sh('git status --porcelain package-lock.json')
  add('依赖锁定', g.out ? '有未提交变更（记原因）' : '未漂')
} else {
  add('依赖锁定', '无 lockfile（零依赖）')
}

// ③ 第三方桥版本（只读，不 patch）
const bridgeDirs = [
  process.env.DSH_HOME ? join(process.env.DSH_HOME, 'node_modules', 'dsh-qq-bridge') : '',
  'D:/DSH-home/node_modules/dsh-qq-bridge',
  'D:/DSH-home/qq-bridge-inbox',
  'D:/DSH-home/browser-bridge',
].filter(Boolean)
let bridgeLine = '未找到安装目录'
for (const d of bridgeDirs) {
  if (!existsSync(d)) continue
  let ver = '?'
  try { ver = JSON.parse(readFileSync(join(d, 'package.json'), 'utf8')).version || '?' } catch {}
  const g = sh('git rev-parse --short HEAD', d)
  bridgeLine = `dsh-qq-bridge v${ver}${g.ok ? ' @' + g.out : ''}（${d}）`
  break
}
add('第三方桥', bridgeLine)

// ④ 秘密扫描入口
add('秘密扫描', existsSync(join(ROOT, 'tools', 'secret-scan.mjs')) ? '可用（node tools/secret-scan.mjs --staged）' : '⚠ 缺失')

console.log('== 供应链检查 ==')
for (const l of lines) console.log('· ' + l)
const red = lines.some((l) => /⚠|critical [1-9]|high [1-9]/.test(l))
console.log(red ? '\n结论：有需处理项（见 ⚠/高危）' : '\n结论：全绿')
process.exit(red ? 1 : 0)
