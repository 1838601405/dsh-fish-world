import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createAdapter } from '../lib/index.js'
import { createConfigStore } from '../lib/config.mjs'

function setup() {
  const home = mkdtempSync(join(tmpdir(), 'fish-world-qzone-timer-'))
  const workspace = join(home, 'workspace')
  const ownerSession = 'session-owner-12345678'
  mkdirSync(workspace, { recursive: true })
  mkdirSync(join(home, 'plugin-ecosystem', 'skills'), { recursive: true })
  mkdirSync(join(home, 'plugin-ecosystem', 'plugins'), { recursive: true })
  writeFileSync(join(home, 'qq-bridge-config.json'), JSON.stringify({
    目标会话: ownerSession, 私聊QQ: '12345678', 总开关: true, 试运行: true, NapCat: 'http://127.0.0.1:3000',
  }))
  const timers = []
  const followups = []
  const flushed = []
  const agents = {
    get(id) {
      return id === ownerSession ? { id: ownerSession, session: { id: ownerSession }, async followup(m) { followups.push(m) } } : undefined
    },
  }
  const services = {
    workspaceRegistry: { list: () => [{ path: workspace, sessionIds: [ownerSession] }] },
    sessions: { async flush(s) { flushed.push(s.id) } },
    agents,
  }
  const ctx = {
    logger: { info() {}, warn() {}, error() {}, debug() {} },
    tools: { register(tool) { return () => {} } },
    webServer: { register() { return () => {} } },
    get(key) { return services[key] },
    interval(fn, ms) { timers.push({ fn, ms }); return () => {} },
    inject() {}, on() { return () => {} }, effect(fn) { return fn() },
  }
  const store = createConfigStore({ home })
  store.saveConfig({ extensionDirs: [join(home, 'plugin-ecosystem', 'skills'), join(home, 'plugin-ecosystem', 'plugins')] })
  const adapter = createAdapter(ctx, { home, configStore: store })
  const diaryTimer = timers.find((t) => t.ms === 15 * 60 * 1000)
  return { adapter, store, diaryTimer, followups, flushed, ownerSession, timers }
}

test('Qzone timer 授权后（qzoneDailyDiary=true）queues a diary prompt，且有持久 cooldown', async () => {
  const { adapter, store, diaryTimer, followups, flushed, ownerSession } = setup()
  try {
    assert.ok(diaryTimer, '日记提醒计时器（15 分钟）要在')
    // C3：外发类自动任务需主人显式授权 ⇒ 打开「每天写完日记发一条空间」
    store.saveConfig({ platforms: { qq: { qzoneDailyDiary: true } } })
    const stateFile = join(adapter.world.root(), '安全与审计', 'qzone-actions.json')
    const state = JSON.parse(readFileSync(stateFile, 'utf8'))
    state.createdAt = Date.now() - 25 * 60 * 60 * 1000
    writeFileSync(stateFile, JSON.stringify(state))

    diaryTimer.fn()
    await new Promise((r) => setTimeout(r, 0))
    assert.equal(followups.length, 1)
    assert.equal(followups[0].source.kind, 'system')
    const prompt = followups[0].content[0].text
    assert.match(prompt, /qzone-feeds/)
    assert.match(prompt, /qzone-diary/)
    assert.ok(prompt.indexOf('qzone-feeds') < prompt.indexOf('qzone-diary'), '要先逛再写')
    assert.deepEqual(flushed, [ownerSession])

    diaryTimer.fn()
    await new Promise((r) => setTimeout(r, 0))
    assert.equal(followups.length, 1, 'cooldown 防重复提醒')
  } finally { await adapter.dispose() }
})

test('C3 真实入口：未授权（qzoneDailyDiary 默认 false）→ 自动外发任务被拦，零 followup（能红：去掉 guard 就会发）', async () => {
  const { adapter, diaryTimer, followups } = setup()
  try {
    assert.ok(diaryTimer)
    // 默认 qzoneDailyDiary=false：不授权
    const stateFile = join(adapter.world.root(), '安全与审计', 'qzone-actions.json')
    const state = JSON.parse(readFileSync(stateFile, 'utf8'))
    state.createdAt = Date.now() - 25 * 60 * 60 * 1000
    writeFileSync(stateFile, JSON.stringify(state))

    diaryTimer.fn()
    await new Promise((r) => setTimeout(r, 0))
    assert.equal(followups.length, 0, '未授权的外发自动任务不该投递（C3）')
  } finally { await adapter.dispose() }
})

test('panelAct 归一：默认关，显式 true 才开（面板外发默认拒绝）', () => {
  const home = mkdtempSync(join(tmpdir(), 'fish-world-qzone-panelact-'))
  const store = createConfigStore({ home })
  assert.equal(store.getConfig().qzone.panelAct, false, '全新环境默认关')
  store.saveConfig({ qzone: { panelAct: true } })
  assert.equal(store.getConfig().qzone.panelAct, true, '显式打开要能存住')
  store.saveConfig({ qzone: { panelAct: false } })
  assert.equal(store.getConfig().qzone.panelAct, false, '关回去也要生效')
  assert.equal(store.getConfig().qzone.enabled, true, '别的键不被顺手改掉')
})
