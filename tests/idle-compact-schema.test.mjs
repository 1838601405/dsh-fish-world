// 第 7 段 #22：idle-compact 状态文件的 schema 版本。
// 走真实 tick 流程（它不依赖宿主环境，能真跑）。
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { createChatContext } from '../lib/chat-context.mjs'
import { createIdleCompactor } from '../lib/idle-compact.mjs'

const MIN = 60 * 1000

function setup() {
  const home = mkdtempSync(join(tmpdir(), 'idle-schema-'))
  const ctx = createChatContext({ home })
  const stateFile = join(home, 'idle-compact-state.json')
  return { home, ctx, stateFile }
}

function bigHistory(n) {
  return Array.from({ length: n }, (_, i) => ({
    role: i % 2 ? 'assistant' : 'user',
    content: '消息内容'.repeat(80),
  }))
}

test('★★ #22：压缩后状态文件带 schema=1', async () => {
  const { ctx, stateFile } = setup()
  const chatKey = 'private:s1'
  await ctx.replaceHistory(chatKey, bigHistory(40))
  const compactor = createIdleCompactor({
    contextStore: ctx,
    stateFile,
    tokenThreshold: 500,
    chats: [chatKey],
    now: () => Date.now() + 31 * MIN,
    idleMinMs: 30 * MIN,
    summarize: async () => ({ summary: '摘要', facts: [] }),
  })
  await compactor.tick()

  assert.equal(existsSync(stateFile), true, '★ 状态文件应已生成')
  const raw = JSON.parse(readFileSync(stateFile, 'utf8'))
  assert.equal(raw.schema, 1, '★★ 状态文件顶层要有 schema=1')
})

test('★★ #22：更高版本的状态文件拒绝读 + 不覆盖', async () => {
  const { ctx, stateFile } = setup()
  const chatKey = 'private:s2'
  await ctx.replaceHistory(chatKey, bigHistory(40))
  // 造一个「未来版本」状态文件
  const future = JSON.stringify({ schema: 99, 'private:s2': Date.now(), futureField: '别删我' })
  writeFileSync(stateFile, future, 'utf8')

  const compactor = createIdleCompactor({
    contextStore: ctx,
    stateFile,
    tokenThreshold: 500,
    chats: [chatKey],
    now: () => Date.now() + 31 * MIN,
    idleMinMs: 30 * MIN,
    summarize: async () => ({ summary: '摘要', facts: [] }),
  })
  await compactor.tick()

  assert.equal(readFileSync(stateFile, 'utf8'), future, '★★ 更高版本的状态文件一个字节都不许动')
})

test('★ #22：v1 老状态（无 schema）正常读，不被误判', async () => {
  const { ctx, stateFile } = setup()
  const chatKey = 'private:s3'
  await ctx.replaceHistory(chatKey, bigHistory(40))
  // 老状态：只有 chatKey → 时间戳，没有 schema
  writeFileSync(stateFile, JSON.stringify({ [chatKey]: Date.now() }), 'utf8')

  const compactor = createIdleCompactor({
    contextStore: ctx,
    stateFile,
    tokenThreshold: 500,
    chats: [chatKey],
    now: () => Date.now() + 31 * MIN,
    idleMinMs: 30 * MIN,
    summarize: async () => ({ summary: '摘要', facts: [] }),
  })
  // 老状态刚压过（time 是 now）⇒ 这次应该跳过（冷却中），不抛错
  const r = await compactor.tick()
  assert.ok(r, '★ 老状态文件要读得到（不许因为没 schema 就炸）')
})
