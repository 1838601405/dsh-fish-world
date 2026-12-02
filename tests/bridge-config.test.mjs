// 主人会话与桥配置同源 · 单测（2026-12-02 工单 方案1）
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { syncOwnerSession, readOwnerSession, bridgeConfigPath, BRIDGE_CONFIG_FILE } from '../lib/bridge-config.mjs'

const 根们 = []
const 临时根 = () => { const d = mkdtempSync(join(tmpdir(), 'fw-bc-')); 根们.push(d); return d }
process.on('exit', () => { for (const d of 根们) { try { rmSync(d, { recursive: true, force: true }) } catch {} } })

const 好配置 = {
  '总开关': true, '私聊会话': 'session-old', '目标会话': 'session-old',
  '绑定': [{ '类型': '私聊', '号码': '1838601405', '会话': 'session-old', '称呼': '主人' },
    { '类型': '群', '号码': '9', '会话': 'group:9' }],
}

test('判据1：改会话 → 私聊会话/目标会话/绑定[私聊].会话 全同步（回读原文）', () => {
  const d = 临时根()
  const p = bridgeConfigPath(d)
  writeFileSync(p, JSON.stringify(好配置, null, 2), 'utf8')
  const r = syncOwnerSession(d, 'session-new')
  assert.equal(r.ok, true, r.error)
  const back = JSON.parse(readFileSync(p, 'utf8'))
  assert.equal(back['私聊会话'], 'session-new')
  assert.equal(back['目标会话'], 'session-new')
  const priv = back['绑定'].find((b) => b['类型'] === '私聊')
  assert.equal(priv['会话'], 'session-new')
  // 群绑定不动
  assert.equal(back['绑定'].find((b) => b['类型'] === '群')['会话'], 'group:9')
  assert.equal(r.readback['私聊会话'], 'session-new')
})

test('写前备份存在（.bak-<时间戳>）', () => {
  const d = 临时根()
  const p = bridgeConfigPath(d)
  writeFileSync(p, JSON.stringify(好配置), 'utf8')
  const r = syncOwnerSession(d, 'session-x')
  assert.equal(r.ok, true)
  assert.ok(existsSync(r.backup), '备份文件不存在')
  const baks = readdirSync(d).filter((f) => f.startsWith(BRIDGE_CONFIG_FILE + '.bak-'))
  assert.ok(baks.length >= 1)
  // 备份里是旧值
  assert.equal(JSON.parse(readFileSync(r.backup, 'utf8'))['私聊会话'], 'session-old')
})

test('判据4：坏 JSON → 拒绝写、原文件不损坏、明确报错', () => {
  const d = 临时根()
  const p = bridgeConfigPath(d)
  writeFileSync(p, '{ 这不是 json', 'utf8')
  const r = syncOwnerSession(d, 'session-new')
  assert.equal(r.ok, false)
  assert.match(r.error, /坏 JSON|读不到/)
  assert.equal(readFileSync(p, 'utf8'), '{ 这不是 json') // 没被动
})

test('判据4：结构不符（没有 私聊会话/目标会话/绑定）→ 拒绝写', () => {
  const d = 临时根()
  const p = bridgeConfigPath(d)
  writeFileSync(p, JSON.stringify({ foo: 1 }), 'utf8')
  const r = syncOwnerSession(d, 'session-new')
  assert.equal(r.ok, false)
  assert.match(r.error, /结构不符/)
  assert.deepEqual(JSON.parse(readFileSync(p, 'utf8')), { foo: 1 })
})

test('readOwnerSession：返回桥配置当前私聊会话（UI 反向初始化用）', () => {
  const d = 临时根()
  writeFileSync(bridgeConfigPath(d), JSON.stringify({ '私聊会话': 'session-cur' }), 'utf8')
  const r = readOwnerSession(d)
  assert.equal(r.ok, true)
  assert.equal(r.session, 'session-cur')
})

test('readOwnerSession：文件不存在 → ok:false 不抛', () => {
  const d = 临时根()
  const r = readOwnerSession(d)
  assert.equal(r.ok, false)
  assert.equal(r.session, '')
})

test('原子写：写后没有残留 .tmp 文件', () => {
  const d = 临时根()
  writeFileSync(bridgeConfigPath(d), JSON.stringify(好配置), 'utf8')
  syncOwnerSession(d, 'session-new')
  const tmps = readdirSync(d).filter((f) => f.includes('.tmp-'))
  assert.equal(tmps.length, 0)
})
