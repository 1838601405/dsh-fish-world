// 第 7 段 #22：chat-context 的 schema 版本（三条读规则）。
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'

import { createChatContext } from '../lib/chat-context.mjs'

function newCtx() {
  return createChatContext({ home: mkdtempSync(join(tmpdir(), 'ctx-schema-')) })
}

test('★★ #22：写出来的文件带顶层 schema', async () => {
  const ctx = newCtx()
  await ctx.append('group:s', { role: 'user', content: 'hi' }, { limit: 5, maxChars: 1000 })
  const raw = JSON.parse(readFileSync(ctx.fileFor('group:s'), 'utf8'))
  assert.equal(raw.schema, 3, '★ 顶层必须有 schema=3')
  assert.equal(raw.messages.length, 1)
})

test('★★ #22 规则②：v1 纯数组老文件读到后立即升级写回', async () => {
  const ctx = newCtx()
  const file = ctx.fileFor('group:old')
  mkdirSync(dirname(file), { recursive: true })
  // 造一个最早的纯数组格式
  writeFileSync(file, JSON.stringify([
    { role: 'user', content: '老一' },
    { role: 'assistant', content: '老答' },
  ]), 'utf8')

  const msgs = ctx.load('group:old')
  assert.deepEqual(msgs.map((m) => m.content), ['老一', '老答'], '★★ 历史一条都不能丢')

  // 读的时候已经写回了 —— 文件现在是 v3 对象
  const after = JSON.parse(readFileSync(file, 'utf8'))
  assert.equal(Array.isArray(after), false, '★★ 迁移后应写成对象')
  assert.equal(after.schema, 3, '★★ 迁移后带 schema=3')
  assert.equal(after.messages.length, 2, '★★ 历史仍在')
})

test('★★ #22 规则①：更高版本拒绝读 + 当空 + 不覆盖原文件', async () => {
  const ctx = newCtx()
  const file = ctx.fileFor('group:future')
  mkdirSync(dirname(file), { recursive: true })
  const future = JSON.stringify({ schema: 99, messages: [{ role: 'user', content: '未来格式' }] })
  writeFileSync(file, future, 'utf8')

  const msgs = ctx.load('group:future')
  assert.deepEqual(msgs, [], '★★ 更高版本拒绝读（当空），不许拿未来格式当现在用')
  assert.equal(readFileSync(file, 'utf8'), future, '★★ 原文件一个字节都不许动')
})

test('★ #22 规则③：坏 JSON 当空，不炸也不覆盖', async () => {
  const ctx = newCtx()
  const file = ctx.fileFor('group:bad')
  mkdirSync(dirname(file), { recursive: true })
  const broken = '{这不是合法 JSON'
  writeFileSync(file, broken, 'utf8')

  const msgs = ctx.load('group:bad')
  assert.deepEqual(msgs, [], '★ 坏文件当空')
  assert.equal(readFileSync(file, 'utf8'), broken, '★ 不覆盖（那是证据）')
})

test('★ #22：v2（无 schema 但有 messages 对象）当 v2 处理并升级', async () => {
  const ctx = newCtx()
  const file = ctx.fileFor('group:v2')
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, JSON.stringify({
    messages: [{ role: 'user', content: 'v2 的消息' }],
    round: 7,
    cooldowns: { '白饭::': 3 },
  }), 'utf8')

  const msgs = ctx.load('group:v2')
  assert.deepEqual(msgs.map((m) => m.content), ['v2 的消息'])
  const st = ctx.state('group:v2')
  assert.equal(st.round, 7, '★ 状态也得跟着迁移过来')
  assert.deepEqual(st.cooldowns, { '白饭::': 3 })

  const after = JSON.parse(readFileSync(file, 'utf8'))
  assert.equal(after.schema, 3, '★ 迁移后带 schema')
})
