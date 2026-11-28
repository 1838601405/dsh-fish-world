import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'

import { createChatContext, trimHistory, truncateContent } from '../lib/chat-context.mjs'

// ★ 第 3 段 #13（2026-11-27）：append / save / clear / bumpRound / patchState 都改成
//   走该 chatKey 的串行队列，**返回 Promise**。下面的测试相应改为 async + await ——
//   这不是测试迁就实现，是接口真的变了：返回值从布尔/数组变成 Promise，
//   调用方不看 await 就会静默丢写（正是要治的那个病）。

test('trimHistory：条数上限 + 字符上限，丢掉最旧的', () => {
  const list = Array.from({ length: 30 }, (_, i) => ({
    role: i % 2 ? 'assistant' : 'user',
    content: 'x'.repeat(100),
  }))
  assert.equal(trimHistory(list, { limit: 10, maxChars: 5000 }).length, 10)
  const chars = trimHistory(list, { limit: 30, maxChars: 1000 })
  assert.ok(chars.reduce((sum, m) => sum + m.content.length, 0) <= 1000)
  assert.equal(trimHistory([{ role: 'system', content: 'x' }, { role: 'user', content: 'ok' }], { limit: 5 }).length, 1)
})

test('按会话存取、文件名可读且带短哈希、清空', async () => {
  const home = mkdtempSync(join(tmpdir(), 'fw-chat-ctx-'))
  const ctx = createChatContext({ home })
  await ctx.append('group:123', { role: 'user', content: '在吗' }, { limit: 5, maxChars: 1000 })
  await ctx.append('group:123', { role: 'assistant', content: '在' }, { limit: 5, maxChars: 1000 })
  assert.deepEqual(ctx.load('group:123').map((m) => m.content), ['在吗', '在'])
  assert.match(ctx.fileFor('group:123'), /group_123-[0-9a-f]{8}\.json$/)
  await ctx.clear('group:123')
  assert.deepEqual(ctx.load('group:123'), [])
})

test('不同会话互不串台', async () => {
  const home = mkdtempSync(join(tmpdir(), 'fw-chat-ctx2-'))
  const ctx = createChatContext({ home })
  await ctx.append('group:1', { role: 'user', content: 'a' }, { limit: 5, maxChars: 1000 })
  await ctx.append('group:2', { role: 'user', content: 'b' }, { limit: 5, maxChars: 1000 })
  assert.deepEqual(ctx.load('group:1').map((m) => m.content), ['a'])
  assert.deepEqual(ctx.load('group:2').map((m) => m.content), ['b'])
})

// ══════════ 每会话状态：round + cooldowns（施工单 §5 判据 #5/#7；主人 2026-11-23 选 A） ══════════

test('★★ 旧格式（纯数组）文件必须一条不丢地读出来（格式升级的兼容底线）', async () => {
  const home = mkdtempSync(join(tmpdir(), 'fw-chat-ctx3-'))
  const ctx = createChatContext({ home })

  // 直接造一个**旧格式**文件（升级前所有历史都是这个形状）
  const file = ctx.fileFor('group:old')
  mkdirSync(dirname(file), { recursive: true })
  const legacy = [
    { role: 'user', content: '第一条' },
    { role: 'assistant', content: '回了' },
    { role: 'user', content: '第二条' },
  ]
  writeFileSync(file, JSON.stringify(legacy), 'utf8')

  assert.deepEqual(ctx.load('group:old'), legacy, '★★ 逐条逐字读出，一条都不能丢')
  assert.deepEqual(ctx.state('group:old'), { round: 0, cooldowns: {}, lastAt: 0, lastHits: {} }, '★ 旧文件没有状态字段 → 给默认值')

  // 往旧文件上 append（升级路径）：历史保留 + 写成新格式
  await ctx.append('group:old', { role: 'user', content: '第三条' }, { limit: 10, maxChars: 5000 })
  assert.deepEqual(ctx.load('group:old').map((m) => m.content), ['第一条', '回了', '第二条', '第三条'], '★ append 后历史仍在')
  const raw = JSON.parse(readFileSync(file, 'utf8'))
  assert.equal(Array.isArray(raw), false, '★ 写出来已是新格式（对象）')
  assert.equal(raw.messages.length, 4)
})

test('★ bumpRound：每会话 +1，跨读写保持，且互不串台', async () => {
  const home = mkdtempSync(join(tmpdir(), 'fw-chat-ctx4-'))
  const ctx = createChatContext({ home })
  assert.equal(ctx.state('group:a').round, 0)
  assert.equal(await ctx.bumpRound('group:a'), 1)
  assert.equal(await ctx.bumpRound('group:a'), 2)
  assert.equal(ctx.state('group:a').round, 2, '★ 跨读写保持')
  assert.equal(ctx.state('group:b').round, 0, '★ 别的会话不受影响')
  // 会话之间换着 bump 也不串
  await ctx.bumpRound('group:b')
  assert.equal(ctx.state('group:a').round, 2)
  assert.equal(ctx.state('group:b').round, 1)
})

test('★★ save 历史不许把 round / cooldowns 清掉（否则每次存历史状态就没了）', async () => {
  const home = mkdtempSync(join(tmpdir(), 'fw-chat-ctx5-'))
  const ctx = createChatContext({ home })
  await ctx.bumpRound('group:x')
  await ctx.bumpRound('group:x')
  await ctx.patchState('group:x', { cooldowns: { '白饭::': 2 } })

  await ctx.replaceHistory('group:x', [{ role: 'user', content: '新的' }])   // ← 只换 messages

  const s = ctx.state('group:x')
  assert.equal(s.round, 2, '★★ round 还在（没被 save 冲掉）')
  assert.deepEqual(s.cooldowns, { '白饭::': 2 }, '★★ cooldowns 还在')
  assert.deepEqual(ctx.load('group:x').map((m) => m.content), ['新的'])
})

test('★ patchState：cooldowns 浅合并、round 显式给才覆盖', async () => {
  const home = mkdtempSync(join(tmpdir(), 'fw-chat-ctx6-'))
  const ctx = createChatContext({ home })
  await ctx.patchState('group:y', { cooldowns: { a: 1, b: 1 }, round: 5 })
  await ctx.patchState('group:y', { cooldowns: { b: 9, c: 3 } })     // 只给 cooldowns

  const s = ctx.state('group:y')
  assert.deepEqual(s.cooldowns, { a: 1, b: 9, c: 3 }, '★ 浅合并（b 覆盖、a 保留、c 新增）')
  assert.equal(s.round, 5, '★ 没给 round 就不动')

  await ctx.patchState('group:y', { round: 7 })
  assert.equal(ctx.state('group:y').round, 7)
})

test('★ state 返回的是副本（改它不影响存的）+ clear 连状态一起重置', async () => {
  const home = mkdtempSync(join(tmpdir(), 'fw-chat-ctx7-'))
  const ctx = createChatContext({ home })
  await ctx.patchState('group:z', { cooldowns: { k: 1 }, round: 3, lastAt: 5000 })

  const s = ctx.state('group:z')
  s.cooldowns.k = 999
  s.round = 999
  s.lastAt = 999
  s.lastHits['x'] = 1
  assert.deepEqual(ctx.state('group:z'), { round: 3, cooldowns: { k: 1 }, lastAt: 5000, lastHits: {} }, '★ 副本改了不影响存的')

  await ctx.clear('group:z')
  assert.deepEqual(ctx.state('group:z'), { round: 0, cooldowns: {}, lastAt: 0, lastHits: {} }, '★★ clear = 新会话，状态一起归零')
  assert.deepEqual(ctx.load('group:z'), [])
})

test('★★ §3.1 时间感的落点：lastAt 跨读写保持 + 只在显式给时覆盖', async () => {
  const home = mkdtempSync(join(tmpdir(), 'fw-chat-ctx8-'))
  const ctx = createChatContext({ home })

  assert.equal(ctx.state('group:t').lastAt, 0, '★ 初始 0（没有上一轮）')
  await ctx.patchState('group:t', { lastAt: 1700000000000 })
  assert.equal(ctx.state('group:t').lastAt, 1700000000000, '★ 写进去')

  // 存历史不能把它冲掉（同 round/cooldowns 的教训）
  await ctx.replaceHistory('group:t', [{ role: 'user', content: '新的' }])
  assert.equal(ctx.state('group:t').lastAt, 1700000000000, '★★ save 历史不许清 lastAt')

  // 没给 lastAt 就不动
  await ctx.patchState('group:t', { round: 5 })
  assert.equal(ctx.state('group:t').lastAt, 1700000000000, '★ 没给就不覆盖')
  assert.equal(ctx.state('group:t').round, 5)
})

// ══════════ 第 3 段 #13（2026-11-27）：并发不丢写（串行队列） ══════════

test('★★ #13：同会话并发 append 一条都不丢（串行队列）', async () => {
  const home = mkdtempSync(join(tmpdir(), 'fw-chat-ctx-conc-'))
  const ctx = createChatContext({ home })
  const N = 100
  const opts = { limit: 1000, maxChars: 1000000 }
  // 真并发：不等前一个就发起
  await Promise.all(Array.from({ length: N }, (_, i) =>
    ctx.append('group:c', { role: i % 2 ? 'assistant' : 'user', content: `m${i}` }, opts)))
  const got = ctx.load('group:c')
  assert.equal(got.length, N, '★★ 并发 append 一条都不许丢')
  assert.equal(new Set(got.map((m) => m.content)).size, N, '★★ 也不许重复')
})

test('★★ #13：同会话并发 bumpRound 轮号精确（不丢计数）', async () => {
  const home = mkdtempSync(join(tmpdir(), 'fw-chat-ctx-conc2-'))
  const ctx = createChatContext({ home })
  await Promise.all(Array.from({ length: 10 }, () => ctx.bumpRound('group:r')))
  assert.equal(ctx.state('group:r').round, 10, '★★ 10 次并发 +1，轮号必须正好 10')
})

// ══════════ B4/B5（2026-11-27 审计真修；B1-B3 经核对是误判，见提交说明）══════════

test('★ B4：裁剪不许把历史裁成「以 assistant 开头」', () => {
  const list = Array.from({ length: 30 }, (_, i) => ({
    role: i % 2 ? 'assistant' : 'user',
    content: 'y' + i,
  }))
  // limit=9（奇数）⇒ slice(-9) 从 assistant 起；不处理就会以 assistant 开头
  const kept = trimHistory(list, { limit: 9, maxChars: 100000 })
  assert.equal(kept[0].role, 'user', '★★ 历史必须从 user 起（否则模型当成“我刚说过”往下续）')
  assert.ok(kept.length > 0)
})

test('★ B5：最后一条本身超长时，maxChars 不能被绕过（要截内容）', () => {
  const kept = trimHistory([{ role: 'user', content: 'z'.repeat(5000) }], { limit: 10, maxChars: 1000 })
  assert.equal(kept.length, 1)
  assert.ok(kept[0].content.length <= 1000, '★★ 单条超长要截到上限内，不能整条放行')
  assert.match(kept[0].content, /中间省略/, '★ 保留省略标记')
  assert.equal(truncateContent('abc', 10), 'abc', '★ 不超长就不动')
})

// ══════════ 第 7 段 #23（2026-11-27）：按轮丢，最新一轮永不丢 ══════════

test('★★ #23：最新一轮永不丢（哪怕它超长 —— 截内容，不整轮丢）', () => {
  const conv = [
    { role: 'user', content: 'Q1 短问题' },
    { role: 'assistant', content: 'A1 短回答' },
    { role: 'user', content: 'Q2 这一条很长'.repeat(200) },
    { role: 'assistant', content: 'A2 最新回答' },
  ]
  const kept = trimHistory(conv, { limit: 20, maxChars: 1200 })
  assert.ok(kept.some((m) => m.content === 'A2 最新回答'), '★★ 最新一轮的 assistant 不许丢')
  assert.ok(kept.some((m) => m.content.includes('Q2')), '★★ 最新一轮的 user 也不许丢')
  const total = kept.reduce((s, m) => s + m.content.length, 0)
  assert.ok(total <= 1200, `★ 总量仍要压到上限内（实得 ${total}）`)
})

test('★★ #23：按「轮」丢 —— 不许留下孤立的 user 或 assistant', () => {
  // 5 组一问一答，压到只够 2 组的量
  const conv = []
  for (let i = 1; i <= 5; i++) {
    conv.push({ role: 'user', content: `Q${i}` + 'u'.repeat(180) })
    conv.push({ role: 'assistant', content: `A${i}` + 'a'.repeat(180) })
  }
  const kept = trimHistory(conv, { limit: 20, maxChars: 800 })
  const roles = kept.map((m) => m.role)
  // 必须是成对的 u a u a；不许出现 a a / u u 这种断裂
  for (let i = 1; i < roles.length; i++) {
    const ok = (roles[i - 1] === 'user' && roles[i] === 'assistant')
      || (roles[i - 1] === 'assistant' && roles[i] === 'user')
    assert.ok(ok, `★★ 角色序列要成对交替，实得 ${roles.join('')}`)
  }
  assert.equal(roles[0], 'user', '★ 从 user 起')
  assert.equal(roles.at(-1), 'assistant', '★ 以 assistant 收（最新一轮完整）')
})

test('★★ #23：历史为空时不许抛，也不许返回脏结构', () => {
  assert.deepEqual(trimHistory([], { limit: 10, maxChars: 1000 }), [])
  assert.deepEqual(trimHistory(null, { limit: 10, maxChars: 1000 }), [])
  const only = trimHistory([{ role: 'system', content: 'sys' }], { limit: 10, maxChars: 1000 })
  assert.deepEqual(only, [], '★ 只有 system 时返回空（system 不由这里管）')
})

test('★★ 架构约束 3：不再对外暴露通用 save，整批替换只留 replaceHistory', () => {
  // 2026-11-28（主人拍板「收」）：
  //   原来 `save(chatKey, list)` 接收任意 list 当整个 messages 写，
  //   读到写之间 cooldowns/lastAt 若被改就会被冲掉（语义错，串行锁治不了）；
  //   而且 save 这名字太通用，留着就是后门。现在内部叫 _writeMessages，对外不暴露。
  const home = mkdtempSync(join(tmpdir(), 'fw-ctx-save-'))
  const ctx = createChatContext({ home })
  assert.equal(typeof ctx.save, 'undefined', '★★ save 不许再对外暴露（否则又是后门）')
  assert.equal(typeof ctx.replaceHistory, 'function', '整批替换的口子只留 replaceHistory')
  // 正向：replaceHistory 仍然只换 messages，保住 round / cooldowns
  assert.equal(typeof ctx.state, 'function')
})
