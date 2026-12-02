// 桥配置写序 · 集成测试（2026-12-02 工单 B：先校验会话、后写桥配置，失败不写/回滚）
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, readFileSync, statSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildRoutes } from '../lib/http.mjs'

const 根们 = []
const 临时根 = () => { const d = mkdtempSync(join(tmpdir(), 'fw-bo-')); 根们.push(d); return d }
process.on('exit', () => { for (const d of 根们) { try { rmSync(d, { recursive: true, force: true }) } catch {} } })

function fakeReq(body) {
  const buf = Buffer.from(body ? JSON.stringify(body) : '')
  const req = { method: 'POST', url: '/dsh-fish-world/fish/profile', socket: { remoteAddress: '127.0.0.1' }, headers: {} }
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

function makeRoute(home) {
  const routes = buildRoutes({
    loader: { status: async () => ({}), list: () => [] },
    market: { links: async () => ({ ok: true, items: [] }), install: async () => ({ ok: true }) },
    qq: {}, roles: { current: () => ({}), summary: () => ({ roles: [] }), list: () => [] },
    configStore: { getConfig: () => ({ fish: {}, chat: {} }), saveConfig: (p) => ({ fish: { ...p.fish } }) },
    world: {
      status: () => ({ worldPath: home }), root: () => home,
      ownerBinding: () => ({ qq: { bridge: '10001000' }, session: { bridge: 'session-yes' } }),
      sessions: ({ all } = {}) => (all ? [{ id: 'session-yes' }, { id: 'session-other' }] : [{ id: 'session-yes' }]),
      ownerSession: () => 'session-yes',
      setOwner: (patch) => {
        if (patch.targetSession === 'dead-session') throw new Error('这个会话已经不存在了，换一个（DSH 会清理旧会话）')
        return { ok: true, mode: patch.targetSession ? 'session' : 'api' }
      },
      appendSecurity: () => {},
    },
    home,
  })
  return routes.find((r) => r.path === '/dsh-fish-world/fish/profile')
}

const 原配置 = { 总开关: true, 私聊会话: 'session-yes', 目标会话: 'session-yes', 绑定: [{ 类型: '私聊', 号码: '1', 会话: 'session-yes' }] }

test('判据1：POST 不存在的 session → ok:false 且桥配置原封不动（值/mtime 不变）', async () => {
  const home = 临时根()
  const p = join(home, 'qq-bridge-config.json')
  writeFileSync(p, JSON.stringify(原配置), 'utf8')
  const mtimeBefore = statSync(p).mtimeMs
  const before = readFileSync(p, 'utf8')
  const route = makeRoute(home)
  const res = fakeRes()
  await route.handler(fakeReq({ ownerSession: 'dead-session', confirm: 'fish-profile' }), res)
  assert.equal(res.json().ok, false)
  assert.match(res.json().error, /已经不存在/)
  assert.equal(readFileSync(p, 'utf8'), before, '桥配置内容被改坏了！')
  assert.equal(statSync(p).mtimeMs, mtimeBefore, '桥配置 mtime 变了（不该写）')
})

test('判据2：POST 存在的 session → ok:true 且桥配置同步变、回读一致', async () => {
  const home = 临时根()
  const p = join(home, 'qq-bridge-config.json')
  writeFileSync(p, JSON.stringify(原配置), 'utf8')
  const route = makeRoute(home)
  const res = fakeRes()
  await route.handler(fakeReq({ ownerSession: 'session-other', confirm: 'fish-profile' }), res)
  assert.equal(res.json().ok, true, JSON.stringify(res.json()))
  const back = JSON.parse(readFileSync(p, 'utf8'))
  assert.equal(back['私聊会话'], 'session-other')
  assert.equal(back['目标会话'], 'session-other')
  assert.equal(back['绑定'][0]['会话'], 'session-other')
})

test('判据3：桥配置坏 JSON → 拒绝写、原文件不损坏（setOwner 已回滚不追究，配置不动）', async () => {
  const home = 临时根()
  const p = join(home, 'qq-bridge-config.json')
  writeFileSync(p, '{坏 json', 'utf8')
  const route = makeRoute(home)
  const res = fakeRes()
  await route.handler(fakeReq({ ownerSession: 'session-other', confirm: 'fish-profile' }), res)
  assert.equal(res.json().ok, false)
  assert.equal(readFileSync(p, 'utf8'), '{坏 json', '坏 JSON 原文件被动了')
})
