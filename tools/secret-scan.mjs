#!/usr/bin/env node
// tools/secret-scan.mjs —— 提交前秘密扫描（2026-12-02 安全同类问题二 A4）
//
// 扫「要提交的文件」里有没有密钥/私密凭据/手机号这类不该进公开仓的东西。
// 用法：node tools/secret-scan.mjs --staged        （扫 git 暂存区）
//        node tools/secret-scan.mjs <file...>       （扫指定文件）
// 命中即 exit 1（红）。纯本地、无依赖。
import { execSync } from 'node:child_process'
import { readFileSync, existsSync } from 'node:fs'
import { scanText } from '../lib/secret-scan.mjs'

function filesToScan(argv) {
  if (argv.includes('--staged')) {
    try { return execSync('git diff --cached --name-only --diff-filter=ACM', { encoding: 'utf8' }).split(/\r?\n/).filter(Boolean) } catch { return [] }
  }
  return argv.filter((a) => !a.startsWith('--'))
}

const files = filesToScan(process.argv.slice(2))
let bad = 0
for (const f of files) {
  if (!existsSync(f)) continue
  let text = ''
  try { text = readFileSync(f, 'utf8') } catch { continue }
  for (const h of scanText(text)) { bad++; console.log(`✖ ${f}:${h.line} [${h.kind}] ${h.snippet}`) }
}
if (bad) { console.log(`\n发现 ${bad} 处疑似秘密/隐私，拒提交。`); process.exit(1) }
console.log(`✓ 扫描 ${files.length} 个文件，没发现秘密/隐私。`)
