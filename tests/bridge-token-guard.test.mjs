// 本机写路由共享令牌 · 集成测试（安全同类二 B2）
// 判据：① 令牌为空 ⇒ 放行（兼容现状）；② 设了令牌 ⇒ 无/错令牌 403、对的放行；
//       ③ 三种带法（x-bridge-token / Bearer / ?token）都认；④ /send /config /fish/profile 三个都受控。
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildRoutes } from '../lib/http.mjs'

const 根们 = []
const 临时根 = () => { const d = mkdtempSync(join(tmpdir(), 'fw-tk-')); 根们.push(d); return d }
process.on('exit', () => { for (const d of 根们) { try { rmSync(d, { recursive: true, force: true }) } catch {} } })

function fakeReq({ method = 'POST', url = '/dsh-fish-world/config', headers = {}, body = null } = {}) {
  const buf = Buffer.from(body ? JSON.stringify(body) : '')
  const req = { method, url, socket: { remoteAddress: '127.0.0.1' }, headers }
  req[Symbol.asyncIterator] = async function* () { if (buf.length) yield buf }
  return req
}
function fakeRes() {
  const r = { statusCode: 200, _body: '', headersSent: false,
    writeHead(c) { r.statusCode = c; r.headersSent = true; return r },
    end(chunk) { if (chunk) r._body += chunk.toString(); r.headersSent = true; return r },
    json() { try { return JSON.parse(r._body) } catch { return {} } } }
  return r
}

function makeRoutes(home, token = '') {
  const bridgeFile = join(home, 'qq-bridge-config.json')
  writeFileSync(bridgeFile, JSON.stringify({ 总开关: true, 私聊会话: 'session-yes', 令牌: token }), 'utf8')
  return buildRoutes({
    loader: { status: async () => ({}), list: () => [] },
    market: { links: async () => ({ ok: true, items: [] }), install: async () => ({ ok: true }) },
    qq: { send: async () => ({ ok: true, sent: 1, failed: 0, dryRun: false }) },
    roles: { current: () => ({}), summary: () => ({ roles: [] }), list: () => [] },
    configStore: {
      getConfig: () => ({ fish: {}, chat: {}, security: { localToken: token } }),
      configPath: join(home, 'fish-world-config.json'),
      saveConfig: (patch) => ({ ok: true, ...patch }),
    },
    world: {
      status: () => ({ worldPath: home }), root: () => home,
      ownerBinding: () => ({ qq: { bridge: '10001000' }, session: { bridge: 'session-yes' } }),
      sessions: () => [{ id: 'session-yes' }],
      ownerSession: () => 'session-yes',
      setOwner: () => ({ ok: true, mode: 'session' }),
      appendSecurity: () => {},
    },
    home,
  })
}

const 三个 = (routes) => ({
  send: routes.find((r) => r.path === '/dsh-fish-world/send'),
  config: routes.find((r) => r.path === '/dsh-fish-world/config'),
  profile: routes.find((r) => r.path === '/dsh-fish-world/fish/profile'),
})

test('判据1：令牌为空 ⇒ 三个路由都放行（兼容现状）', async () => {
  const home = 临时根()
  const { send, config, profile } = 三个(makeRoutes(home, ''))
  for (const [name, route, req] of [
    ['send', send, fakeReq({ url: '/dsh-fish-world/send', body: { text: 'hi' } })],
    ['config', config, fakeReq({ url: '/dsh-fish-world/config', body: { chat: {} } })],
    ['profile', profile, fakeReq({ url: '/dsh-fish-world/fish/profile', body: { name: '鱼' } })],
  ]) {
    const res = fakeRes()
    await route.handler(req, res)
    assert.notEqual(res.statusCode, 403, name + ' 在令牌为空时被拦了：' + res._body)
  }
})

test('判据2：设了令牌 ⇒ 无令牌 403、错令牌 403、对了放行（三种带法）', async () => {
  const home = 临时根()
  const { send, config, profile } = 三个(makeRoutes(home, 'secret-token'))
  const cases = [
    ['send', send, '/dsh-fish-world/send', { text: 'hi' }],
    ['config', config, '/dsh-fish-world/config', { chat: {} }],
    ['profile', profile, '/dsh-fish-world/fish/profile', { name: '鱼' }],
  ]
  for (const [name, route, url, body] of cases) {
    // 无令牌
    let res = fakeRes()
    await route.handler(fakeReq({ url, body }), res)
    assert.equal(res.statusCode, 403, name + ' 无令牌应 403，实际 ' + res.statusCode)
    // 错令牌
    res = fakeRes()
    await route.handler(fakeReq({ url, body, headers: { 'x-bridge-token': 'wrong' } }), res)
    assert.equal(res.statusCode, 403, name + ' 错令牌应 403')
    // 三种正确带法
    for (const headers of [
      { 'x-bridge-token': 'secret-token' },
      { authorization: 'Bearer secret-token' },
    ]) {
      res = fakeRes()
      await route.handler(fakeReq({ url, body, headers }), res)
      assert.notEqual(res.statusCode, 403, name + ' 正确令牌被拦了：' + JSON.stringify(headers))
    }
    res = fakeRes()
    await route.handler(fakeReq({ url: url + '?token=secret-token', body, headers: {} }), res)
    assert.notEqual(res.statusCode, 403, name + ' query 令牌被拦了')
  }
})

test('判据3：GET /config 也受控（设了令牌没有令牌 → 403）', async () => {
  const home = 临时根()
  const { config } = 三个(makeRoutes(home, 'secret-token'))
  const res = fakeRes()
  await config.handler(fakeReq({ method: 'GET', url: '/dsh-fish-world/config' }), res)
  assert.equal(res.statusCode, 403)
})
