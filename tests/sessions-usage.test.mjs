// 会话体积（A22）：只读统计 + 归档工具出口。
//
// 判据（都能红）：
//   ① /sessions/usage 只读：Top5 按体积降序、总数/总体积对得上、>30MB 的会话被点名；
//   ② POST /sessions/archive 不带 confirm ⇒ 400 needConfirm 且**一个文件都不动**（连工具都不 spawn）；
//   ③ 带 confirm ⇒ 真的用 argv 数组调工具（--write --json），返回体里的 moved 与工具 JSON 一致；
//   ④ 工具不存在 ⇒ 明确报「找不到」，不许静默成功；
//   ⑤ 失败时把工具 stderr 原文带回来（不吞、不包装成「失败」两个字）。
import test from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, truncateSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildRoutes } from '../lib/http.mjs'
import {
  archiveArgs,
  archiveToolPath,
  listSessionUsage,
  runSessionArchive,
  SESSION_FILE,
  SESSION_WARN_BYTES,
  sessionsRoot,
} from '../lib/sessions.mjs'

const MB = 1024 * 1024

function freshHome() {
  return mkdtempSync(join(tmpdir(), 'fw-sess-'))
}

/** 造一个会话目录：<home>/sessions/<工作区>/<会话>/session.v4.jsonl.zstd，体积用 truncate 撑出来。 */
function makeSession(home, workspace, session, bytes) {
  const dir = join(home, 'sessions', workspace, session)
  mkdirSync(dir, { recursive: true })
  const file = join(dir, SESSION_FILE)
  writeFileSync(file, '')
  truncateSync(file, Math.round(bytes))
  return file
}

function fakeTool(home, { result, marker, exitCode = 0, stderr = '' } = {}) {
  const dir = join(home, 'tools')
  mkdirSync(dir, { recursive: true })
  const file = join(dir, 'session-archive.mjs')
  const payload = JSON.stringify(result || { ok: true, write: false, archive: [], skipped: [], moved: [] })
  const body = [
    "import { writeFileSync } from 'node:fs'",
    marker ? 'writeFileSync(' + JSON.stringify(marker) + ', JSON.stringify(process.argv.slice(2)))' : '',
    stderr ? 'process.stderr.write(' + JSON.stringify(stderr) + ')' : '',
    'console.log(' + JSON.stringify(payload) + ')',
    'process.exit(' + Number(exitCode) + ')',
  ].join('\n')
  writeFileSync(file, body, 'utf8')
  try { chmodSync(file, 0o755) } catch {}
  return file
}

function request({ method = 'GET', url = '/', body = null, remoteAddress = '127.0.0.1' } = {}) {
  return {
    method,
    url,
    socket: { remoteAddress },
    async *[Symbol.asyncIterator]() { if (body != null) yield Buffer.from(JSON.stringify(body)) },
  }
}

function response() {
  return {
    statusCode: 0,
    headers: null,
    body: '',
    headersSent: false,
    writeHead(code, headers) { this.statusCode = code; this.headers = headers; this.headersSent = true },
    end(value) { this.body = String(value || '') },
    json() { return JSON.parse(this.body) },
  }
}

function routesWith(home) {
  const world = { appendSecurity: () => {} }
  return buildRoutes({
    loader: { list: () => [] },
    market: {},
    qq: {},
    roles: { current: () => ({ id: 'default', name: '鱼' }), list: () => [], summary: () => ({ current: null, roles: [], count: 0 }) },
    world,
    configStore: {},
    home,
  })
}

const routeFor = (routes, path) => {
  const hit = routes.find((route) => route.path === path)
  assert.ok(hit, '找不到路由 ' + path)
  return hit
}

test('阈值是具名常量：30 MB（不是散落的魔法数字）', () => {
  assert.equal(SESSION_WARN_BYTES, 30 * MB)
})

test('usage：Top5 按体积降序、总数与总体积对得上、>30MB 被点名', () => {
  const home = freshHome()
  makeSession(home, 'ws-a', 'big', 42 * MB)
  makeSession(home, 'ws-a', 'mid', 12 * MB)
  makeSession(home, 'ws-b', 'small', 1 * MB)
  makeSession(home, 'ws-b', 'tiny', 0.2 * MB)
  makeSession(home, 'ws-b', 'zero', 0.1 * MB)
  makeSession(home, 'ws-c', 'sixth', 0.05 * MB)
  const usage = listSessionUsage({ home })
  assert.equal(usage.ok, true)
  assert.equal(usage.exists, true)
  assert.equal(usage.total.count, 6)
  assert.equal(usage.total.mb, Math.round((42 + 12 + 1 + 0.2 + 0.1 + 0.05) * 10) / 10)
  assert.equal(usage.top.length, 5, '默认只列 Top5')
  assert.deepEqual(usage.top.map((row) => row.session), ['big', 'mid', 'small', 'tiny', 'zero'])
  assert.equal(usage.top[0].mb, 42)
  assert.equal(usage.top[0].overWarn, true, '42MB 超过 30MB 阈值')
  assert.equal(usage.top[1].overWarn, false)
  assert.equal(usage.overWarn.count, 1)
  assert.deepEqual(usage.overWarn.ids, ['ws-a/big'])
  assert.ok(usage.top[0].lastActive, '最后活动要带出来')
  assert.ok(usage.warnMb === 30)
})

test('usage：<=30MB 不算超；没有会话目录时如实空态（不是报错）', () => {
  const home = freshHome()
  makeSession(home, 'ws', 'exactly30', 30 * MB)
  const usage = listSessionUsage({ home })
  assert.equal(usage.overWarn.count, 0, '正好 30MB 不提示')
  const emptyHome = freshHome()
  const empty = listSessionUsage({ home: emptyHome })
  assert.equal(empty.ok, true)
  assert.equal(empty.exists, false)
  assert.deepEqual(empty.top, [])
  assert.equal(empty.total.count, 0)
})

test('usage 是只读的：归档工具一次都没被调用（面板一开不许动文件）', async () => {
  const home = freshHome()
  makeSession(home, 'ws', 'big', 40 * MB)
  const marker = join(home, 'called.json')
  fakeTool(home, { marker })
  const routes = routesWith(home)
  const res = response()
  await routeFor(routes, '/dsh-fish-world/sessions/usage').handler(request(), res)
  assert.equal(res.statusCode, 200)
  assert.equal(res.json().top.length, 1)
  assert.equal(existsSync(marker), false, '只读统计绝不许 spawn 归档工具')
})

test('archive：POST 不带 confirm ⇒ 400 needConfirm，一个文件都不动、工具不 spawn', async () => {
  const home = freshHome()
  makeSession(home, 'ws', 'big', 40 * MB)
  const marker = join(home, 'called.json')
  fakeTool(home, { marker })
  const routes = routesWith(home)
  const res = response()
  await routeFor(routes, '/dsh-fish-world/sessions/archive').handler(
    request({ method: 'POST', body: { mode: 'write' } }),
    res,
  )
  assert.equal(res.statusCode, 400)
  assert.equal(res.json().ok, false)
  assert.equal(res.json().needConfirm, true)
  assert.equal(existsSync(marker), false, '没确认就不许调工具')
  assert.equal(existsSync(join(home, 'sessions', 'ws', 'big', SESSION_FILE)), true, '会话还在原位')
})

test('archive：GET = dry-run，argv 是 [工具, --json]（不是 shell 拼接）', async () => {
  const home = freshHome()
  const marker = join(home, 'called.json')
  fakeTool(home, {
    marker,
    result: { ok: true, write: false, thresholds: { days: 3 }, total: { count: 1, mb: 9 }, archive: [{ workspace: 'ws', session: 'old', mb: 9 }], skipped: [], moved: [] },
  })
  const routes = routesWith(home)
  const res = response()
  await routeFor(routes, '/dsh-fish-world/sessions/archive').handler(request({ method: 'GET' }), res)
  assert.equal(res.statusCode, 200)
  const body = res.json()
  assert.equal(body.ok, true)
  assert.equal(body.mode, 'dry-run')
  assert.equal(body.data.write, false)
  assert.equal(body.data.archive.length, 1, 'dry-run 清单与 --json 一致')
  assert.deepEqual(JSON.parse(readFileSync(marker, 'utf8')), ['--json'], 'argv 数组里只有 --json，没有 shell 串')
})

test('archive：POST confirm=true ⇒ --write --json，moved 原样带回', async () => {
  const home = freshHome()
  const marker = join(home, 'called.json')
  fakeTool(home, {
    marker,
    result: { ok: true, write: true, thresholds: { days: 3 }, total: { count: 2, mb: 20 }, archive: [], skipped: [], moved: [{ workspace: 'ws', session: 'old', mb: 9 }] },
  })
  const routes = routesWith(home)
  const res = response()
  await routeFor(routes, '/dsh-fish-world/sessions/archive').handler(
    request({ method: 'POST', body: { mode: 'write', confirm: true } }),
    res,
  )
  assert.equal(res.statusCode, 200)
  const body = res.json()
  assert.equal(body.ok, true)
  assert.equal(body.mode, 'write')
  assert.equal(body.data.write, true)
  assert.equal(body.data.moved.length, 1)
  assert.deepEqual(JSON.parse(readFileSync(marker, 'utf8')), ['--write', '--json'])
})

test('archive：工具不存在 ⇒ 明确报找不到，不假装成功', async () => {
  const home = freshHome()
  makeSession(home, 'ws', 'big', 40 * MB)
  const routes = routesWith(home)
  const res = response()
  await routeFor(routes, '/dsh-fish-world/sessions/archive').handler(request({ method: 'GET' }), res)
  assert.equal(res.statusCode, 200)
  const body = res.json()
  assert.equal(body.ok, false)
  assert.match(body.error, /找不到会话归档工具/)
})

test('archive：工具失败 ⇒ stderr 原文照抄（不吞、不换成「失败」两个字）', async () => {
  const home = freshHome()
  fakeTool(home, { exitCode: 1, stderr: 'EPERM: 目标目录被占用 locked' })
  const result = await runSessionArchive({ mode: 'dry-run', home })
  assert.equal(result.ok, false)
  assert.match(result.error, /EPERM: 目标目录被占用 locked/, '工具的原文要原样传上去')
})

test('archiveToolPath：默认 $DSH_HOME/tools/session-archive.mjs，可用环境变量覆盖', () => {
  const home = freshHome()
  assert.equal(archiveToolPath({ home, env: {} }), '', '不存在时返回空串（交给上层报错）')
  const tool = fakeTool(home)
  assert.equal(archiveToolPath({ home, env: {} }), tool)
  assert.equal(archiveToolPath({ home, env: { DSH_FISH_WORLD_SESSION_ARCHIVE: tool } }), tool)
  const other = freshHome()
  const otherTool = fakeTool(other)
  assert.equal(
    archiveToolPath({ home, env: { DSH_FISH_WORLD_SESSION_ARCHIVE: otherTool } }),
    otherTool,
    '环境变量优先',
  )
})

test('runSessionArchive：注入 execFileImpl 时 argv 固定是数组（dry-run 不出现 --write）', async () => {
  const home = freshHome()
  const tool = fakeTool(home)
  const calls = []
  const fakeExec = (file, args, options, callback) => {
    calls.push({ file, args, options })
    callback(null, JSON.stringify({ ok: true, write: false }), '')
  }
  const result = await runSessionArchive({ mode: 'dry-run', home, execFileImpl: fakeExec })
  assert.equal(result.ok, true)
  assert.equal(calls.length, 1)
  assert.deepEqual(calls[0].args, [tool, '--json'])
  assert.equal(calls[0].options.timeout, 60_000, '超时 60s')
  assert.equal(calls[0].args.includes('--write'), false)
  const writeCalls = []
  await runSessionArchive({
    mode: 'write',
    home,
    execFileImpl: (file, args, options, callback) => {
      writeCalls.push(args)
      callback(null, JSON.stringify({ ok: true, write: true }), '')
    },
  })
  assert.deepEqual(writeCalls[0], [tool, ...archiveArgs('write')])
})

test('非 loopback 一律 403（两条路由都拦）', async () => {
  const home = freshHome()
  const routes = routesWith(home)
  for (const path of ['/dsh-fish-world/sessions/usage', '/dsh-fish-world/sessions/archive']) {
    const res = response()
    await routeFor(routes, path).handler(request({ url: path, remoteAddress: '10.1.2.3' }), res)
    assert.equal(res.statusCode, 403, path + ' 必须只允许本机')
    assert.equal(res.json().ok, false)
  }
})

test('sessionsRoot 跟随 home，不写死盘符', () => {
  const home = freshHome()
  assert.equal(sessionsRoot(home), join(home, 'sessions'))
})
