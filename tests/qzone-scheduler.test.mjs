import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createAdapter } from '../lib/index.js'
import { createConfigStore } from '../lib/config.mjs'

test('Qzone timer only queues a diary prompt to the owner agent, with persistent cooldown', async () => {
  const home = mkdtempSync(join(tmpdir(), 'fish-world-qzone-timer-'))
  const workspace = join(home, 'workspace')
  const ownerSession = 'session-owner-12345678'
  mkdirSync(workspace, { recursive: true })
  mkdirSync(join(home, 'plugin-ecosystem', 'skills'), { recursive: true })
  mkdirSync(join(home, 'plugin-ecosystem', 'plugins'), { recursive: true })
  writeFileSync(join(home, 'qq-bridge-config.json'), JSON.stringify({
    目标会话: ownerSession,
    私聊QQ: '12345678',
    总开关: true,
    试运行: true,
    NapCat: 'http://127.0.0.1:3000',
  }))

  const timers = []
  const followups = []
  const flushed = []
  const agents = {
    get(id) {
      return id === ownerSession ? {
        id: ownerSession,
        session: { id: ownerSession },
        async followup(message) { followups.push(message) },
      } : undefined
    },
  }
  const sessions = { async flush(session) { flushed.push(session.id) } }
  const services = {
    workspaceRegistry: { list: () => [{ path: workspace, sessionIds: [ownerSession] }] },
    sessions,
    agents,
  }
  const tools = new Map()
  const ctx = {
    logger: { info() {}, warn() {}, error() {}, debug() {} },
    tools: { register(tool) { tools.set(tool.name, tool); return () => tools.delete(tool.name) } },
    webServer: { register() { return () => {} } },
    get(key) { return services[key] },
    interval(fn, ms) { timers.push({ fn, ms }); return () => {} },
    inject() {},
    on() { return () => {} },
    effect(fn) { return fn() },
  }
  const store = createConfigStore({ home })
  store.saveConfig({ extensionDirs: [join(home, 'plugin-ecosystem', 'skills'), join(home, 'plugin-ecosystem', 'plugins')] })
  const adapter = createAdapter(ctx, { home, configStore: store })
  try {
    // 心情内置（2026-11-24）多注册了一条半衰期衰减定时器（5 分钟一跳）：
    // 现在三条 —— diary 15 分 / digest 10 分 / 心情衰减 5 分。按周期认，不按下标认。
    const diaryTimer = timers.find((t) => t.ms === 15 * 60 * 1000)
    const digestTimer = timers.find((t) => t.ms === 10 * 60 * 1000)
    const moodTimer = timers.find((t) => t.ms === 5 * 60 * 1000)
    assert.ok(diaryTimer, '日记提醒计时器（15 分钟）要在')
    assert.ok(digestTimer, '记忆摘要计时器（10 分钟）要在')
    assert.ok(moodTimer, '心情衰减计时器（5 分钟）要在')
    const stateFile = join(adapter.world.root(), '安全与审计', 'qzone-actions.json')
    const state = JSON.parse(readFileSync(stateFile, 'utf8'))
    state.createdAt = Date.now() - 25 * 60 * 60 * 1000
    writeFileSync(stateFile, JSON.stringify(state))

    diaryTimer.fn()
    await new Promise((resolve) => setTimeout(resolve, 0))
    assert.equal(followups.length, 1)
    assert.equal(followups[0].source.kind, 'system')
    assert.match(followups[0].content[0].text, /qzone-diary/)
    // 2026-11-24：顺序反过来 —— 先逛一遍（点赞/评论），再看自己的批注，最后才写日记。
    // 主人原话：「赞和评论都还没……这个很ai」。只回自己的批注不算互动。
    const prompt = followups[0].content[0].text
    assert.match(prompt, /qzone-feeds/)
    assert.match(prompt, /点赞或评论/)
    assert.ok(prompt.indexOf('qzone-feeds') < prompt.indexOf('qzone-diary'), '要先逛再写')
    assert.deepEqual(flushed, [ownerSession])

    diaryTimer.fn()
    await new Promise((resolve) => setTimeout(resolve, 0))
    assert.equal(followups.length, 1, 'cooldown prevents duplicate reminder turns')
  } finally {
    await adapter.dispose()
  }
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
