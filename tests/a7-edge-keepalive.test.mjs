// A7 Edge 保活（2026-12-06）
//
// 判据（能红）：
//   ① 9222 不通、Edge 也拉不起来 → 明确输出「通道未就绪」的 JSON（ok:false + error），
//      绝不静默全空（旧行为是 exit1 只给 stderr，调用方只看到"没有返回结果"）。
//   ② profile 路径改坏 / Edge 起不来 → 同样明确报「通道未就绪」，并带上 profile 线索。
// 真机「9222 关着→自动拉起→真取到标题摘要」在报告里单独记录（要真 Edge，不进单测）。
import assert from 'node:assert/strict'
import test from 'node:test'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const run = promisify(execFile)
const ROOT = dirname(dirname(fileURLToPath(import.meta.url))) // tests/ → repo root
const CLI = join(ROOT, 'tools', 'multi-search.mjs')

function runCli(extraEnv) {
  return run(process.execPath, [CLI, '--query', '测试', '--platforms', 'web', '--json'], {
    cwd: ROOT,
    timeout: 20000,
    env: { ...process.env, ...extraEnv },
  })
}

test('判据①：Edge 拉不起来 → 明确「通道未就绪」，不静默全空', async () => {
  let stdout = ''
  try {
    const r = await runCli({
      MULTI_SEARCH_PORT: '9391',
      MULTI_SEARCH_CDP: 'http://127.0.0.1:9391',
      MULTI_SEARCH_EDGE: 'C:\\no\\such\\msedge.exe', // 显式指向不存在的 exe
      MULTI_SEARCH_PROBE_MS: '800',
      MULTI_SEARCH_PROFILE: 'Z:\\nope\\p',
    })
    stdout = r.stdout
  } catch (e) {
    stdout = e.stdout || ''
  }
  const i = stdout.indexOf('{')
  assert.ok(i >= 0, '必须输出 JSON（不是空、不是只有 stderr）：' + stdout.slice(0, 160))
  const j = JSON.parse(stdout.slice(i))
  assert.equal(j.ok, false, '拉不起来必须是 ok:false')
  assert.match(String(j.error || ''), /通道未就绪/, '必须明确说「通道未就绪」')
})

test('判据②：Edge 在但 profile/启动坏掉 → 同样明确「通道未就绪」并带 profile 线索', async () => {
  let stdout = ''
  try {
    const r = await runCli({
      MULTI_SEARCH_PORT: '9392',
      MULTI_SEARCH_CDP: 'http://127.0.0.1:9392',
      // 指向一个「存在但不是可执行 Edge」的文件 → spawn 失败；再等端口就绪必然超时
      MULTI_SEARCH_EDGE: join(ROOT, 'package.json'),
      MULTI_SEARCH_PROBE_MS: '800',
      MULTI_SEARCH_PROFILE: 'Z:\\broken\\profile',
    })
    stdout = r.stdout
  } catch (e) {
    stdout = e.stdout || ''
  }
  const i = stdout.indexOf('{')
  assert.ok(i >= 0, '必须输出 JSON：' + stdout.slice(0, 160))
  const j = JSON.parse(stdout.slice(i))
  assert.equal(j.ok, false)
  assert.match(String(j.error || ''), /通道未就绪/)
  assert.match(String(j.error || ''), /profile=/, '错误里要带 profile 线索，方便排查')
})
