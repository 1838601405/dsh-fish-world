// 鱼的工单 Web 版 · 插件侧只读接口（A8 · 2026-12-05）
//
// 判据（工单 §三）：
//   1 列表能读到真工单（或空态——文件不存在 → items []);
//   2 单张正文能读；
//   3 越权路径不许读出世界根外（400）；
//   4 不存在 → 404；id 不合法 → 400。
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { TICKET_DIR, listTickets, readTicket } from '../lib/gongdan.mjs'

function 造世界() {
  const root = mkdtempSync(join(tmpdir(), 'wg-tickets-'))
  const dir = join(root, TICKET_DIR)
  mkdirSync(dir, { recursive: true })
  const id = 'GD-20261205-aaaa'
  const item = {
    id,
    title: '测试工单',
    status: '未开工',
    source: { type: 'message', chatKey: 'private:10000001', messageId: 'm1', diaryId: '' },
    createdAt: '2026-12-05T00:00:00.000Z',
    updatedAt: '2026-12-05T00:00:00.000Z',
    origin: 'auto',
  }
  writeFileSync(join(dir, 'index.json'), JSON.stringify({ version: 1, items: [item] }, null, 2), 'utf8')
  writeFileSync(join(dir, id + '.md'), '# 测试工单\n\n## 目标\n\n测试\n', 'utf8')
  return { root, id, dir }
}

test('空世界（没有 鱼的工单 目录）→ items []', () => {
  const root = mkdtempSync(join(tmpdir(), 'wg-tickets-empty-'))
  try {
    const out = listTickets(root)
    assert.equal(out.ok, true)
    assert.deepEqual(out.items, [])
  } finally {
    try { rmSync(root, { recursive: true, force: true }) } catch {}
  }
})

test('列表读到真工单', () => {
  const { root } = 造世界()
  try {
    const out = listTickets(root)
    assert.equal(out.ok, true)
    assert.equal(out.items.length, 1)
    assert.equal(out.items[0].title, '测试工单')
  } finally {
    try { rmSync(root, { recursive: true, force: true }) } catch {}
  }
})

test('单张正文能读（判据 2）', () => {
  const { root, id } = 造世界()
  try {
    const r = readTicket(root, id)
    assert.equal(r.ok, true)
    assert.ok(r.body.includes('测试工单'))
  } finally {
    try { rmSync(root, { recursive: true, force: true }) } catch {}
  }
})

test('不存在 → 404（判据 4）', () => {
  const { root } = 造世界()
  try {
    const r = readTicket(root, 'GD-20261205-nope')
    assert.equal(r.ok, false)
    assert.equal(r.status, 404)
  } finally {
    try { rmSync(root, { recursive: true, force: true }) } catch {}
  }
})

test('越权 / 非法 id → 400（判据 3）', () => {
  const { root } = 造世界()
  try {
    for (const bad of ['../x', '..\\x', 'a/b', '...', '', '中文名', 'a'.repeat(80)]) {
      const r = readTicket(root, bad)
      assert.equal(r.ok, false, '应拒绝：' + JSON.stringify(bad))
      assert.equal(r.status, 400, 'status 应是 400：' + JSON.stringify(bad))
    }
  } finally {
    try { rmSync(root, { recursive: true, force: true }) } catch {}
  }
})

test('越权也读不到世界根外的 .md（真文件也不许）', () => {
  const { root, dir } = 造世界()
  try {
    // 在 鱼的工单 的同级放一个敏感文件，再用 ../ 去够它
    writeFileSync(join(root, 'secret.md'), 'TOP-SECRET', 'utf8')
    const r = readTicket(root, '../secret')
    assert.equal(r.ok, false)
    assert.equal(r.status, 400)
    assert.ok(!String(r.body || '').includes('TOP-SECRET'))
    assert.ok(existsSync(join(dir, 'index.json')))
  } finally {
    try { rmSync(root, { recursive: true, force: true }) } catch {}
  }
})
