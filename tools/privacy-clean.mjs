#!/usr/bin/env node
// tools/privacy-clean.mjs —— 隐私清理工具（安全同类二 A2）
//
// 只做一类事：把世界根里**旧的备份/临时残留**收进归档，再从原地删除。
// ★ 默认干跑：只列候选，不动文件。
// ★ --apply 才执行，且顺序固定：预览 → 归档备份（保留相对路径）→ 删除 → 回读（归档在、原文不在）。
// ★ 绝不碰业务数据（鱼的日记/记忆/工单/关系/收藏等），只碰 `*.bak*` / `*.tmp*` / `*.old*` 这类残留。
//
// 用法：
//   node tools/privacy-clean.mjs [--root <世界根>] [--days 30] [--archive <归档目录>] [--apply]
//   node tools/privacy-clean.mjs --json             # 机读结果
import { existsSync, mkdirSync, readdirSync, statSync, copyFileSync, unlinkSync } from 'node:fs'
import { join, relative, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const DEFAULT_ROOT = join(process.env.USERPROFILE || 'C:\\', '..', '..') // 占位，真实默认见 resolveRoot
const RESIDUE = /\.(bak|tmp|old|orig)([-.\w]*)$/i
const SKIP_DIRS = new Set(['.git', 'node_modules', 'attachments'])

function argOf(argv, name, fallback = '') {
  const i = argv.indexOf('--' + name)
  if (i < 0) return fallback
  const v = argv[i + 1]
  return v && !v.startsWith('--') ? v : 'true'
}

function resolveRoot(argv) {
  const given = argOf(argv, 'root', '')
  if (given && given !== 'true') return given
  // 默认世界根：优先环境变量，其次仓库相对位置（插件仓的上一级不一定是世界根，所以以 env 为准）
  return String(process.env.FISH_WORLD_ROOT || '').trim()
}

function walk(dir, out = []) {
  let ents = []
  try { ents = readdirSync(dir, { withFileTypes: true }) } catch { return out }
  for (const e of ents) {
    const p = join(dir, e.name)
    if (e.isDirectory()) {
      if (SKIP_DIRS.has(e.name)) continue
      walk(p, out)
    } else if (RESIDUE.test(e.name)) {
      try {
        const st = statSync(p)
        out.push({ path: p, size: st.size, mtimeMs: st.mtimeMs })
      } catch {}
    }
  }
  return out
}

const argv = process.argv.slice(2)
const root = resolveRoot(argv)
const days = Number(argOf(argv, 'days', '30')) || 30
const apply = argv.includes('--apply')
const json = argv.includes('--json')
const archiveBase = argOf(argv, 'archive', '') || join(process.env.USERPROFILE || '.', '大肥鱼', '归档', '隐私清理')

if (!root || !existsSync(root)) {
  console.error('[privacy-clean] 世界根不存在：' + (root || '（未给 --root 或 FISH_WORLD_ROOT）'))
  process.exit(2)
}

const cutoff = Date.now() - days * 24 * 60 * 60 * 1000
const all = walk(root)
const stale = all.filter((f) => f.mtimeMs <= cutoff)

const stamp = new Date().toISOString().replace(/[:.]/g, '-')
const archiveDir = join(archiveBase, stamp)
const report = { root, days, apply, candidates: stale.length, archived: 0, deleted: 0, errors: [], archiveDir: '' }

if (apply && stale.length) {
  report.archiveDir = archiveDir
  for (const f of stale) {
    const rel = relative(root, f.path)
    const dst = join(archiveDir, rel)
    try {
      mkdirSync(dirname(dst), { recursive: true })
      copyFileSync(f.path, dst)
      if (!existsSync(dst)) throw new Error('归档回读不存在')
      unlinkSync(f.path)
      if (existsSync(f.path)) throw new Error('删除后原文件仍在')
      report.archived += 1
      report.deleted += 1
    } catch (e) {
      report.errors.push({ path: rel, error: String(e?.message || e) })
    }
  }
}

if (json) {
  console.log(JSON.stringify(report, null, 2))
} else {
  console.log('[privacy-clean] 世界根：' + root)
  console.log('  扫描：' + all.length + ' 个残留候选（' + days + ' 天前）+ 本次新增')
  for (const f of stale) {
    const d = new Date(f.mtimeMs).toISOString().slice(0, 10)
    console.log('  - ' + d + '  ' + (f.size / 1024).toFixed(1) + 'KB  ' + relative(root, f.path))
  }
  if (!apply) {
    console.log('  （干跑：没动文件。加 --apply 执行「归档备份 → 删除 → 回读」）')
  } else {
    console.log('  已归档：' + report.archived + ' 个 → ' + (report.archiveDir || '（无）'))
    console.log('  已删除：' + report.deleted + ' 个；失败：' + report.errors.length + ' 个')
    for (const e of report.errors) console.log('  ! ' + e.path + '：' + e.error)
  }
}
