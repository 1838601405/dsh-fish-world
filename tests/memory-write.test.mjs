// 记忆写入端判据（2026-11-24 内置）。
//
// 它补的是「卸掉上游以后新记忆不再产生」：格式必须和旧会话库一致，
// 读取端（memory-hub 的 recall / 每日摘要 / 提示词那段）一行都不用改。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

import { addMemory, latestStoreFile, MEMORY_MAX_ITEMS } from '../lib/memory-write.mjs'

function home() {
  return mkdtempSync(join(tmpdir(), 'fw-mem-'))
}

function store(file) {
  return JSON.parse(readFileSync(file, 'utf8'))
}

test('写进当前会话的库，字段对得上旧格式（读取端不用改）', () => {
  const h = home()
  const r = addMemory({
    home: h,
    sessionId: 's-1',
    chatKey: 'private:10001',
    text: '她说喜欢吃白饭',
    tags: ['吃'],
    key: '喜好.饭',
    importance: 0.8,
    now: () => new Date('2026-11-24T12:00:00Z'),
  })
  assert.equal(r.ok, true)
  assert.match(r.file, /session-s-1\.json$/)

  const j = store(r.file)
  assert.equal(j.version, 2)
  const m = j.memories[0]
  assert.equal(m.text, '她说喜欢吃白饭')
  assert.equal(m['事实键'], '喜好.饭')
  assert.equal(m.importance, 0.8)
  assert.deepEqual(m.tags, ['吃'])
  assert.equal(m.at, '2026-11-24T12:00:00.000Z')
  assert.equal(m.source, '她自己记的')
  assert.equal(m.scope, 'home')
  assert.equal(j.traces.at(-1).query, 'private:10001', '房间线索要落一条，重启后读取端才认得出')
})

test('同一句话不重复记', () => {
  const h = home()
  const first = addMemory({ home: h, sessionId: 's-1', text: '她怕痒' })
  const again = addMemory({ home: h, sessionId: 's-1', text: '她怕痒' })
  assert.equal(first.ok, true)
  assert.equal(again.ok, false)
  assert.equal(again.duplicate, true)
  assert.equal(store(first.file).memories.length, 1)
})

test('同一个事实键：新条取代旧条，旧的标作废但不删', () => {
  const h = home()
  addMemory({ home: h, sessionId: 's-1', text: '旧的说法', key: '约定.称呼' })
  const r = addMemory({ home: h, sessionId: 's-1', text: '新的说法', key: '约定.称呼' })
  assert.equal(r.ok, true)
  assert.ok(r.replaced, '要报出被取代的是哪条')
  const list = store(r.file).memories
  assert.equal(list.length, 2, '旧的留着，才查得到')
  const old = list.find((m) => m.text === '旧的说法')
  assert.equal(old['已被取代'].被谁, r.id)
  assert.equal(list.find((m) => m.text === '新的说法')['已被取代'], undefined)
})

test('一份库最多 2000 条：超了从最旧丢', () => {
  const h = home()
  const dir = join(h, 'fish-memory')
  mkdirSync(dir, { recursive: true })
  const file = join(dir, 'session-s-2.json')
  const memories = []
  for (let i = 0; i < MEMORY_MAX_ITEMS; i += 1) {
    memories.push({ id: 'x' + i, text: '旧' + i, at: '2026-01-01T00:00:00.000Z' })
  }
  writeFileSync(file, JSON.stringify({ version: 2, memories }), 'utf8')

  const r = addMemory({ home: h, sessionId: 's-2', text: '最新一条' })
  const list = store(r.file).memories
  assert.equal(list.length, MEMORY_MAX_ITEMS)
  assert.equal(list[0].text, '旧1', '最旧那条被丢')
  assert.equal(list.at(-1).text, '最新一条')
})

test('会话库读不出来时不覆盖，如实报错', () => {
  const h = home()
  const dir = join(h, 'fish-memory')
  mkdirSync(dir, { recursive: true })
  const file = join(dir, 'session-s-2.json')
  writeFileSync(file, '{坏掉的 JSON', 'utf8')

  const r = addMemory({ home: h, sessionId: 's-2', text: '想写一条' })
  assert.equal(r.ok, false)
  assert.match(r.error, /读不出来/)
  assert.equal(readFileSync(file, 'utf8'), '{坏掉的 JSON', '坏文件一个字都不许动')
})

test('会话 id 只留安全字符，不会写出目录外', () => {
  const h = home()
  const r = addMemory({ home: h, sessionId: '../../evil', text: 'x' })
  assert.equal(r.ok, true)
  assert.match(r.file, /session-evil\.json$/)
  assert.ok(r.file.startsWith(join(h, 'fish-memory')), '必须仍在记忆目录里：' + r.file)
})

test('没有会话 id 时写进最新的那份库', () => {
  const h = home()
  addMemory({ home: h, sessionId: 'a', text: '甲', now: () => new Date('2026-01-01T00:00:00Z') })
  addMemory({ home: h, sessionId: 'b', text: '乙', now: () => new Date('2026-01-02T00:00:00Z') })
  assert.match(latestStoreFile({ home: h }), /session-b\.json$/)
  const r = addMemory({ home: h, text: '丙' })
  assert.match(r.file, /session-b\.json$/)
})

test('旧库里的 policy / deleted / traces 一条不丢', () => {
  const h = home()
  const dir = join(h, 'fish-memory')
  mkdirSync(dir, { recursive: true })
  const file = join(dir, 'session-s-3.json')
  writeFileSync(file, JSON.stringify({
    version: 2,
    policy: { dailyQuota: 8 },
    deleted: ['gone'],
    traces: [{ query: 'group:9' }],
    memories: [],
  }), 'utf8')

  const r = addMemory({ home: h, sessionId: 's-3', text: '新的一条', chatKey: 'group:1' })
  assert.equal(r.ok, true)
  const j = store(file)
  assert.equal(j.policy.dailyQuota, 8)
  assert.deepEqual(j.deleted, ['gone'])
  assert.deepEqual(j.traces.map((t) => t.query), ['group:9', 'group:1'])
  assert.equal(existsSync(file), true)
})

test('空内容不记（返回 ok:false，不建文件）', () => {
  const h = home()
  const r = addMemory({ home: h, sessionId: 's-1', text: '   ' })
  assert.equal(r.ok, false)
  assert.match(r.error, /不能为空/)
  assert.equal(existsSync(join(h, 'fish-memory')), false)
})
