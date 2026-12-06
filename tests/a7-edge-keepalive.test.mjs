// A7 Edge 保活（2026-12-06，Lead 复核后修）
//
// 判据（能红，且**不产生可见副作用**）：
//   ① findEdge()：显式 MULTI_SEARCH_EDGE 指向不存在的 exe → 返回 ''（绝不回退到真 Edge）；
//      指向存在的文件 → 返回它。  ← 纯函数，不启动任何进程。
//   ② 找不到 Edge 时走 CLI：明确输出「通道未就绪」JSON（ok:false），且**没有**本次拉起的 msedge 残留。
//   ③ Edge 存在但起不来（指向不可执行的 package.json）：同样明确「通道未就绪」带 profile 线索，
//      且**没有**残留。
//
// 卫生铁律：负向用例绝不能让 --user-data-dir 指向坏盘（Windows 弹原生模态框）；
//   一律用合法临时目录，跑完 finally 删、并断言无残留进程（按唯一端口筛，不按进程名一刀切）。
import assert from 'node:assert/strict'
import test from 'node:test'
import { execFile, execFileSync } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { dirname, join } from 'node:path'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'

const run = promisify(execFile)
const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const CLI = join(ROOT, 'tools', 'multi-search.mjs')
const { findEdge } = await import(pathToFileURL(CLI).href)

/** 本次跑出来的 msedge 残留（按唯一标记=端口/profile 筛，不按进程名一刀切）。 */
function msedgeResidue(marker) {
  try {
    const ps = `Get-CimInstance Win32_Process -Filter "Name='msedge.exe'" | Where-Object { $_.CommandLine -like '*${marker}*' } | Select-Object -ExpandProperty ProcessId`
    const out = execFileSync('powershell', ['-NoProfile', '-Command', ps], { encoding: 'utf8' })
    return out.split(/\s+/).filter(Boolean)
  } catch {
    return []
  }
}

async function runCli(env) {
  try {
    const r = await run(process.execPath, [CLI, '--query', '测试', '--platforms', 'web', '--json'], {
      cwd: ROOT, timeout: 20000, env: { ...process.env, ...env },
    })
    return r.stdout
  } catch (e) {
    return e.stdout || ''
  }
}
function parseJson(stdout) {
  const i = stdout.indexOf('{')
  assert.ok(i >= 0, '必须输出 JSON（不是空、不是只有 stderr）：' + stdout.slice(0, 160))
  return JSON.parse(stdout.slice(i))
}

test('判据①（纯函数·不启动进程）：override 不存在 → findEdge 返回空，绝不回退', () => {
  const prev = process.env.MULTI_SEARCH_EDGE
  try {
    process.env.MULTI_SEARCH_EDGE = 'C:\\no\\such\\msedge.exe'
    assert.equal(findEdge(), '', '显式覆盖不存在时必须返回空（否则会偷偷用真 Edge）')
    process.env.MULTI_SEARCH_EDGE = join(ROOT, 'package.json')
    assert.equal(findEdge(), join(ROOT, 'package.json'), '显式覆盖存在时就用它')
  } finally {
    if (prev === undefined) delete process.env.MULTI_SEARCH_EDGE
    else process.env.MULTI_SEARCH_EDGE = prev
  }
})

test('判据②：找不到 Edge → 明确「通道未就绪」，且无 msedge 残留', async () => {
  const profile = mkdtempSync(join(tmpdir(), 'a7-nofind-'))
  try {
    const stdout = await runCli({
      MULTI_SEARCH_PORT: '9391',
      MULTI_SEARCH_CDP: 'http://127.0.0.1:9391',
      MULTI_SEARCH_EDGE: 'C:\\no\\such\\msedge.exe',
      MULTI_SEARCH_PROBE_MS: '800',
      MULTI_SEARCH_PROFILE: profile,
    })
    const j = parseJson(stdout)
    assert.equal(j.ok, false)
    assert.match(String(j.error || ''), /通道未就绪/)
    assert.deepEqual(msedgeResidue('9391'), [], '不许留 9391 的 msedge 残留进程')
  } finally {
    rmSync(profile, { recursive: true, force: true })
  }
})

test('判据③：Edge 存在但起不来 → 明确「通道未就绪」带 profile 线索，且无残留', async () => {
  const profile = mkdtempSync(join(tmpdir(), 'a7-badstart-'))
  try {
    const stdout = await runCli({
      MULTI_SEARCH_PORT: '9392',
      MULTI_SEARCH_CDP: 'http://127.0.0.1:9392',
      // 存在但不可执行 → spawn 必失败（不用真 Edge，也不弹框）
      MULTI_SEARCH_EDGE: join(ROOT, 'package.json'),
      MULTI_SEARCH_PROBE_MS: '800',
      MULTI_SEARCH_PROFILE: profile,
    })
    const j = parseJson(stdout)
    assert.equal(j.ok, false)
    assert.match(String(j.error || ''), /通道未就绪/)
    assert.match(String(j.error || ''), /profile=/, '错误里要带 profile 线索')
    assert.deepEqual(msedgeResidue('9392'), [], '不许留 9392 的 msedge 残留进程')
  } finally {
    rmSync(profile, { recursive: true, force: true })
  }
})
