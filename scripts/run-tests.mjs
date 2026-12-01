#!/usr/bin/env node
/**
 * scripts/run-tests.mjs —— 跑 node --test，但把临时目录关进一次性 run 根
 *
 * ★ 2026-11-30 断点⑤：%TEMP% 里堆了 24 万个目录（测试各自 mkdtemp 不清理）。
 *   做法：每次跑建一个 run 根，TEMP/TMP/TMPDIR 全指向它，退出时整体删掉。
 *
 * 跑：node scripts/run-tests.mjs [--keep] [-- <额外的 node --test 参数>]
 *   --keep  保留 run 根（排查用），会打印路径
 *
 * 判据：跑前/跑后 %TEMP% 顶层目录数增量 = 0（本脚本自己建的那个也删掉）；
 *       注释掉清理那行 → 增量 > 0 → 红（见 tests/run-tests-selfcheck 说明）。
 */
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..')
const args = process.argv.slice(2)
const KEEP = args.includes('--keep')
const extra = args.includes('--') ? args.slice(args.indexOf('--') + 1) : []

/**
 * %TEMP% 里**测试自己的**顶层目录数（只看增量，不参与清理决定）。
 *
 * ★ 2026-12-01 复核第 4 点：原来数全部顶层目录，会被本机并发进程（`dsh-*`、`playwright-*`
 *   等在 40 秒里增删的临时目录）污染 ⇒ 假红两次。改成只认**测试自己建的前缀**：
 *   `dsh-fw-run-*`（脚本 run 根）/ `fw-*`（各测试 mkdtemp）/ `gd-*`（工单测试）。
 *   这些之外的一律不算 —— 并发噪声进不来，真泄漏（含 run 根没删）照样抓得到。
 */
const OWN_TEMP_PREFIX = /^(dsh-fw-run-|fw-|gd-)/
function tempTopDirs() {
  try {
    return readdirSync(tmpdir(), { withFileTypes: true })
      .filter((d) => d.isDirectory() && OWN_TEMP_PREFIX.test(d.name)).length
  } catch { return -1 }
}

const before = tempTopDirs()
// 用系统临时目录当父级建 run 根（prefix 固定，便于人工认）
const runRoot = mkdtempSync(join(tmpdir(), 'dsh-fw-run-'))
const env = { ...process.env, TEMP: runRoot, TMP: runRoot, TMPDIR: runRoot }
console.log(`[run-tests] run 根：${runRoot}`)
console.log(`[run-tests] %TEMP% 顶层目录：跑前 ${before}`)

const child = spawn(process.execPath, ['--test', ...extra], {
  cwd: ROOT,
  env,
  stdio: 'inherit',
})

child.on('exit', (code) => {
  if (!KEEP) {
    try { rmSync(runRoot, { recursive: true, force: true }) } catch (e) { console.error('[run-tests] 清理失败：' + e.message) }
  } else {
    console.log(`[run-tests] --keep：保留 ${runRoot}`)
  }
  const after = tempTopDirs()
  const delta = after - before
  console.log(`[run-tests] %TEMP% 顶层目录：跑后 ${after} · 增量 ${delta}${delta === 0 ? ' ✓' : ' ✗（有泄漏）'}`)
  process.exit(code === 0 && (delta <= 0 || KEEP) ? 0 : (code || 1))
})
