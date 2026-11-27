// 第 7 段 #22：world 的 schema 版本 —— 直接验「写出来的文件带 schema」与「更高版本拒绝读」。
//
// 为什么不用 createWorldStore 走完整流程：它的 initialize / setOwner 都依赖宿主环境
// （QQ 桥、工作区绑定），纯单测里建不出文件。规格要求的判据是**文件行为**，
// 所以直接造文件 + 调模块内部暴露的读取路径来验。
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import test from 'node:test'

const SRC = readFileSync(new URL('../lib/world.mjs', import.meta.url), 'utf8')

test('★★ #22：world.mjs 的 9 处写入全部带 schema', () => {
  // 静态判据：每个 writeJson 调用要么字面带 schema: WORLD_SCHEMA，要么包 withSchema()
  const lines = SRC.split('\n')
  const writes = []
  for (let i = 0; i < lines.length; i++) {
    if (!/writeJson\(/.test(lines[i])) continue
    // 看这一行 + 后 3 行有没有 schema / withSchema
    const window = lines.slice(i, i + 4).join('\n')
    writes.push({ line: i + 1, ok: /withSchema|schema: WORLD_SCHEMA/.test(window), code: lines[i].trim().slice(0, 60) })
  }
  const bad = writes.filter((w) => !w.ok)
  assert.deepEqual(bad, [], '★★ 每个 writeJson 都要带 schema（漏一个就是静默丢版本）')
  assert.ok(writes.length >= 9, `★ 该有 9 处写入，实得 ${writes.length}`)
})

test('★★ #22：所有读取都走 readVersioned（不再裸 readJson）', () => {
  const lines = SRC.split('\n')
  const bare = []
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]
    if (!/readJson\(/.test(l)) continue
    // 助手函数自身那一行不算（它就是 readJson 的包装）
    if (/const raw = readJson\(file, null\)/.test(l)) continue
    bare.push({ line: i + 1, code: l.trim().slice(0, 70) })
  }
  assert.deepEqual(bare, [], '★★ 数据读取都要走 readVersioned（裸 readJson 会绕过版本判断）')
})

test('★★ #22：readVersioned 真实行为 —— 更高版本拒绝读、低版本照读', async () => {
  // 把 readVersioned / withSchema 从源码里抠出来真跑一遍（不依赖 store 初始化）。
  // 静态扫源码只能证明「写了」，跑一遍才能证明「写得对」。
  const start = SRC.indexOf('const WORLD_SCHEMA = 1')
  const end = SRC.indexOf('\n', SRC.indexOf('function withSchema', start)) 
  const withSchemaEnd = SRC.indexOf('\n}', SRC.indexOf('function withSchema', start)) + 2
  const body = SRC.slice(start, withSchemaEnd)

  // 拼成可执行模块：补上 readJson 的最小实现
  const mod = `
const readJson = (file, fb) => { try { return JSON.parse(require('node:fs').readFileSync(file, 'utf8')) } catch { return fb } }
${body}
module.exports = { readVersioned, withSchema, WORLD_SCHEMA }
`
  const { writeFileSync: wf, mkdtempSync: md } = await import('node:fs')
  const { tmpdir: td } = await import('node:os')
  const { join: jn } = await import('node:path')
  const { createRequire } = await import('node:module')
  const dir = md(jn(td(), 'wrv-'))
  const mjs = jn(dir, 'm.cjs')
  wf(mjs, mod, 'utf8')
  const require = createRequire(import.meta.url)
  const { readVersioned, withSchema, WORLD_SCHEMA } = require(mjs)

  assert.equal(WORLD_SCHEMA, 1)

  // ① 更高版本 ⇒ 拒绝读（返回 fallback，不抛）
  const future = jn(dir, 'future.json')
  wf(future, JSON.stringify({ schema: 99, owner: { qqId: '99999' } }), 'utf8')
  const before = readFileSync(future, 'utf8')
  const r1 = readVersioned(future, { fallback: true })
  assert.deepEqual(r1, { fallback: true }, '★★ 更高版本必须拒绝读')
  assert.equal(readFileSync(future, 'utf8'), before, '★★ 拒绝读时不许动文件')

  // ② v1（只有 version 没 schema）⇒ 照读
  const v1 = jn(dir, 'v1.json')
  wf(v1, JSON.stringify({ version: 1, owner: { qqId: '12345' } }), 'utf8')
  const r2 = readVersioned(v1, null)
  assert.equal(String(r2?.owner?.qqId), '12345', '★ v1 老文件要读得到')

  // ③ 坏 JSON ⇒ fallback，不抛
  const bad = jn(dir, 'bad.json')
  wf(bad, '{坏', 'utf8')
  assert.deepEqual(readVersioned(bad, { f: 1 }), { f: 1 }, '★ 坏文件当 fallback')

  // ④ withSchema 会带上 schema 且保留原字段
  const w1 = withSchema({ version: 1, owner: { qqId: '1' } })
  assert.equal(w1.schema, WORLD_SCHEMA, '★ withSchema 补 schema')
  assert.equal(w1.version, 1, '★ 原字段保留')
})

test('★ #22：源码里 WORLD_SCHEMA 常量存在且为 1', () => {
  assert.match(SRC, /const WORLD_SCHEMA = 1/, '★ 版本常量要在')
})
