// A13 cutout —— 判据 1/2/3/4/5/6/7（能红，不依赖真 rembg：runPython 注入）
import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, statSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, isAbsolute } from 'node:path'

import { createCutout } from '../lib/cutout.mjs'

function fakeSandbox(root) {
  return {
    root: () => root,
    resolveInside(text, opts = {}) {
      const t = String(text || '')
      if (t.includes('..') || isAbsolute(t)) throw new Error('越界')
      return join(root, t)
    },
  }
}
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'a13-'))
  mkdirSync(join(root, '素材'), { recursive: true })
  writeFileSync(join(root, '素材', '图.png'), Buffer.from([137, 80, 78, 71]))
  const u2net = mkdtempSync(join(tmpdir(), 'a13-model-'))
  writeFileSync(join(u2net, 'u2net.onnx'), 'x') // 假装有模型
  return { root, u2net }
}

test('判据1：ACTIONS 里有 cutout', () => {
  const src = readFileSync(new URL('../lib/tool.mjs', import.meta.url), 'utf8')
  assert.match(src, /'make-image', 'cutout',/, 'ACTIONS 要有 cutout')
  assert.match(src, /action === 'cutout'/, '要有 cutout 分支')
})

test('判据4：input 传 ../ 被拒', async () => {
  const { root, u2net } = fixture()
  try {
    const c = createCutout({ sandbox: fakeSandbox(root), world: {}, pythonPath: 'py', u2netDir: u2net, runPython: async () => ({ code: 0, stdout: '{}', stderr: '' }) })
    const r = await c.run({ input: '../../etc/passwd' })
    assert.equal(r.ok, false)
    assert.match(r.error, /只能放鱼箱|越界/)
  } finally { rmSync(root, { recursive: true, force: true }); rmSync(u2net, { recursive: true, force: true }) }
})

test('判据5：没有 Python 明确报（不静默）', async () => {
  const { root, u2net } = fixture()
  const savedPath = process.env.PATH
  const savedEnv = process.env.DSH_FISH_PYTHON
  try {
    process.env.PATH = '' // 让 where python 找不到
    delete process.env.DSH_FISH_PYTHON
    const c = createCutout({ sandbox: fakeSandbox(root), world: {}, config: () => ({ cutout: { python: '' } }), u2netDir: u2net })
    const r = await c.run({ input: '素材/图.png' })
    assert.equal(r.ok, false)
    assert.match(r.error, /没找到 Python/)
  } finally {
    process.env.PATH = savedPath
    if (savedEnv !== undefined) process.env.DSH_FISH_PYTHON = savedEnv
    rmSync(root, { recursive: true, force: true }); rmSync(u2net, { recursive: true, force: true })
  }
})

test('判据6：模型缺失不下载、直接报', async () => {
  const root = mkdtempSync(join(tmpdir(), 'a13-'))
  mkdirSync(join(root, '素材'), { recursive: true })
  writeFileSync(join(root, '素材', '图.png'), Buffer.from([137, 80, 78, 71]))
  const emptyModel = mkdtempSync(join(tmpdir(), 'a13-empty-'))
  try {
    const c = createCutout({ sandbox: fakeSandbox(root), world: {}, pythonPath: 'py', u2netDir: emptyModel, runPython: async () => ({ code: 0, stdout: '{}', stderr: '' }) })
    const r = await c.run({ input: '素材/图.png' })
    assert.equal(r.ok, false)
    assert.match(r.error, /没有模型|模型/)
  } finally { rmSync(root, { recursive: true, force: true }); rmSync(emptyModel, { recursive: true, force: true }) }
})

test('判据2/3：正常出透明底 PNG、落「鱼的产出」、带时间戳、不覆盖', async () => {
  const { root, u2net } = fixture()
  try {
    const c = createCutout({
      sandbox: fakeSandbox(root), world: {},
      pythonPath: 'py', u2netDir: u2net,
      now: () => Date.UTC(2026, 11, 7, 4, 0, 0),
      runPython: async (python, args) => {
        // args = [-c, SCRIPT, absIn, absOut, model]
        writeFileSync(args[3], Buffer.from([137, 80, 78, 71, 0, 0, 0, 0]))
        return { code: 0, stdout: JSON.stringify({ w: 10, h: 10, transparentRatio: 0.233 }), stderr: '' }
      },
    })
    const r = await c.run({ input: '素材/图.png' })
    assert.equal(r.ok, true)
    assert.ok(existsSync(r.output))
    assert.match(r.output.replaceAll('\\', '/'), /鱼的产出\/抠图-\d{8}-\d{6}\.png$/)
    assert.equal(r.transparentRatio, 0.233)
    assert.ok(statSync(r.output).size > 0)
  } finally { rmSync(root, { recursive: true, force: true }); rmSync(u2net, { recursive: true, force: true }) }
})

test('判据7：两次调用串行（不会同时跑）', async () => {
  const { root, u2net } = fixture()
  try {
    let live = 0
    let maxLive = 0
    const c = createCutout({
      sandbox: fakeSandbox(root), world: {}, pythonPath: 'py', u2netDir: u2net,
      runPython: async (python, args) => {
        live += 1; maxLive = Math.max(maxLive, live)
        await new Promise((r) => setTimeout(r, 30))
        writeFileSync(args[3], Buffer.from([1, 2, 3]))
        live -= 1
        return { code: 0, stdout: JSON.stringify({ transparentRatio: 0.1 }), stderr: '' }
      },
    })
    await Promise.all([c.run({ input: '素材/图.png' }), c.run({ input: '素材/图.png' })])
    assert.equal(maxLive, 1, '同一时刻只能跑一个 rembg')
  } finally { rmSync(root, { recursive: true, force: true }); rmSync(u2net, { recursive: true, force: true }) }
})
