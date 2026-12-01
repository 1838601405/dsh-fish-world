// 工单 index.json schema 强约束（2026-12-01 · 工单 C）
//
// 判据 2：缺字段 JSON → 拒绝 + 回退（不做事后文本解析）。
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// ★ 测试卫生：临时根登记，跑完整体删（防直接 node --test 漏进真 %TEMP%）。
const _临时根们 = []
const 新临时根 = (p) => { const d = mkdtempSync(join(tmpdir(), p)); _临时根们.push(d); return d }
after(() => { for (const d of _临时根们) { try { rmSync(d, { recursive: true, force: true }) } catch {} } })

import {
  validateTicketSchema, saveTicket, listTickets, maybeCreateTicket, TICKET_SCHEMA, TICKET_DIR,
} from '../lib/gongdan.mjs'

const 好单 = () => ({
  id: 'GD-20261201-abcd',
  title: '把 gate 跑一遍',
  status: '未开工',
  source: { type: 'message', chatKey: 'private:1', messageId: 'm1' },
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
})

test('判据2a：合法单通过校验', () => {
  const r = validateTicketSchema(好单())
  assert.equal(r.ok, true, r.errors.join('；'))
})

test('判据2b：缺每一个必填字段都要被点名（逐个删一次）', () => {
  for (const key of TICKET_SCHEMA.required) {
    const bad = 好单()
    delete bad[key]
    const r = validateTicketSchema(bad)
    assert.equal(r.ok, false, `删了 ${key} 竟然还通过`)
    assert.ok(r.errors.some((e) => e.includes(key)), `错误里没点名缺 ${key}`)
  }
})

test('判据2c：类型/枚举/来源细节不对都要红', () => {
  const cases = [
    [{ ...好单(), status: '瞎写' }, /status 不在枚举/],
    [{ ...好单(), title: '' }, /title 必须/],
    [{ ...好单(), id: '' }, /id 必须/],
    [{ ...好单(), createdAt: '不是时间' }, /createdAt/],
    [{ ...好单(), source: { type: 'message' } }, /缺 chatKey/],
    [{ ...好单(), source: { type: 'diary' } }, /缺 diaryId/],
    [{ ...好单(), source: { type: 'weixin' } }, /source.type 非法/],
    [{ ...好单(), source: 'string' }, /source 必须是对象/],
  ]
  for (const [bad, re] of cases) {
    const r = validateTicketSchema(bad)
    assert.equal(r.ok, false, `该拒：${JSON.stringify(bad.source)} / ${bad.status}`)
    assert.ok(r.errors.some((e) => re.test(e)), `错误没对上 ${re}：${r.errors.join('；')}`)
  }
})

test('判据2d：saveTicket 遇到不合格条目 → 抛错、不落半张', () => {
  const root = 新临时根('gd-schema-')
  // 用一个 renderTicket 不查、但 schema 会查的字段：createdAt 不可解析
  assert.throws(
    () => saveTicket(root, {
      title: 'x', criteria: '- [ ] y', status: '未开工',
      source: { type: 'message', chatKey: 'private:1' },
      createdAt: '不是时间', updatedAt: '2026-12-01T00:00:00.000Z',
    }),
    /schema 不合法/,
  )
  assert.equal(existsSync(join(root, TICKET_DIR, 'index.json')), false, '失败不该写 index.json')
})

test('判据2e：maybeCreateTicket 缺来源字段 → 拒绝 + 回退（ok:false，reason 说明）', () => {
  const root = 新临时根('gd-schema2-')
  const r = maybeCreateTicket({ root, text: '记得要交周报', chatType: 'private' }) // 缺 chatKey
  assert.equal(r.ok, false)
  assert.ok(/缺来源|chatKey/.test(r.reason), r.reason)
  assert.equal(existsSync(join(root, TICKET_DIR)), false, '回退时不该建目录')
})

test('判据2f：读到坏条不崩，标 invalid + 原因（不假成功）', () => {
  const root = 新临时根('gd-schema3-')
  // 先正常存一张
  const ok = maybeCreateTicket({ root, text: '记得把文档补一下。', chatType: 'private', chatKey: 'private:9', messageId: 'm9' })
  assert.equal(ok.ok, true, ok.reason)
  // 手工塞一条坏条进 index.json
  const idxPath = join(root, TICKET_DIR, 'index.json')
  const idx = JSON.parse(readFileSync(idxPath, 'utf8'))
  idx.items.push({ id: 'BAD', title: '' }) // 缺一堆字段
  writeFileSync(idxPath, JSON.stringify(idx), 'utf8')
  const list = listTickets(root)
  assert.equal(list.ok, true)
  const bad = list.items.find((x) => x.id === 'BAD')
  assert.ok(bad && bad.invalid === true, '坏条应被标 invalid')
  assert.ok(String(bad.invalidReason).length > 0, '要给出 invalidReason')
})
