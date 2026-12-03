// 槽待审（列表 / 批准 / 拒绝）+ 面板与 CLI 同一实现（2026-12-04 工单「面板入口补齐」项 1）
//
// 判据（能红）：
//   ① 列表条数与文件一致；
//   ② 拒绝一条 → 待审 -1、不进 K；
//   ③ 批准一条 → 待审 -1、K 表 +1（promotePending 真跑）；
//   ④ 空/损坏队列 → 诚实空态（不崩）；
//   ⑤ 面板路由与 CLI 共用 lib/slot-review.mjs（源码级：同一实现，别写两套）。
import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { readPending, reviewPending, shapePending } from '../lib/slot-review.mjs'

/** K 表 512 维；假 encoder 造确定性向量，避免拉真 bge 跑测试。 */
const fakeEncoder = {
  id: 'fake',
  dim: 512,
  encode: async () => Array.from({ length: 512 }, (_, i) => (i % 7) / 100 + 0.01),
  encodeMany: async (arr) => (arr || []).map(() => Array.from({ length: 512 }, (_, i) => (i % 7) / 100 + 0.01)),
}

function worldWithPending(entries) {
  const root = mkdtempSync(join(tmpdir(), 'slots-'))
  const dir = join(root, '鱼的记忆', '槽')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, '待审队列.json'), JSON.stringify(entries), 'utf8')
  writeFileSync(join(dir, '槽表.json'), JSON.stringify([]), 'utf8')
  return { root, dir }
}

const E1 = { vId: 'v1', scene: '主人说累', semantic: '我好累', response: '累就歇会儿', trigger: ['累', '好累'], kind: 'sticker', tags: { 场景: '累' } }
const E2 = { vId: 'v2', scene: '被夸', semantic: '夸一句', response: '嘿嘿', trigger: ['棒'], kind: 'sticker', tags: { 场景: '夸' } }

test('判据①：列表条数与文件一致', () => {
  const { root } = worldWithPending([E1, E2])
  try {
    const { pending } = readPending({ rootDir: root })
    assert.equal(pending.length, 2)
    const shaped = shapePending(pending)
    assert.equal(shaped[0].index, 1)
    assert.equal(shaped[0].vId, 'v1')
    assert.deepEqual(shaped[0].trigger, ['累', '好累'])
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('判据②：拒绝一条 → 待审 -1、不进 K 表', async () => {
  const { root, dir } = worldWithPending([E1, E2])
  try {
    const r = await reviewPending({ rootDir: root, action: 'reject', indexes: [1] })
    assert.equal(r.ok, true)
    assert.deepEqual(r.rejected, ['v1'])
    assert.equal(r.remaining, 1)
    const after = JSON.parse(readFileSync(join(dir, '待审队列.json'), 'utf8'))
    assert.equal(after.length, 1)
    assert.equal(after[0].vId, 'v2')
    const k = JSON.parse(readFileSync(join(dir, '槽表.json'), 'utf8'))
    assert.equal(k.length, 0, '拒绝不该进 K 表')
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('判据③：批准一条 → 待审 -1、K 表 +1（promotePending 真跑）', async () => {
  const { root, dir } = worldWithPending([E1, E2])
  try {
    const r = await reviewPending({ rootDir: root, action: 'approve', indexes: [1], encoder: fakeEncoder })
    assert.equal(r.ok, true, JSON.stringify(r))
    assert.equal((r.promoted || []).length, 1)
    assert.equal(r.remaining, 1)
    const k = JSON.parse(readFileSync(join(dir, '槽表.json'), 'utf8'))
    assert.equal(k.length, 1, 'K 表应 +1')
    // 批准的那条带上了 response / trigger（不是转正后变哑巴）
    assert.equal(k[0].response, '累就歇会儿')
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('判据③补充：approve 没有 encoder → 明确拒绝（不许静默 fallback）', async () => {
  const { root } = worldWithPending([E1])
  try {
    const r = await reviewPending({ rootDir: root, action: 'approve', indexes: [1], encoder: null })
    assert.equal(r.ok, false)
    assert.match(String(r.error), /encoder|embedding|模型/)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('判据④：空队列 → 空列表；损坏队列 → 诚实空态（不崩）', () => {
  const root = mkdtempSync(join(tmpdir(), 'slots-empty-'))
  const dir = join(root, '鱼的记忆', '槽')
  mkdirSync(dir, { recursive: true })
  try {
    // 空文件都没：pending() 默认 []
    assert.equal(readPending({ rootDir: root }).pending.length, 0)
    // 损坏 JSON：也不崩，返回空
    writeFileSync(join(dir, '待审队列.json'), '{ 这不是合法 json', 'utf8')
    assert.equal(readPending({ rootDir: root }).pending.length, 0)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('判据⑤：面板路由与 CLI 共用 slot-review.mjs（同一实现）', () => {
  const cli = readFileSync(new URL('../tools/review-corpus-slots.mjs', import.meta.url), 'utf8')
  const http = readFileSync(new URL('../lib/http.mjs', import.meta.url), 'utf8')
  assert.match(cli, /from ['"]\.\.\/lib\/slot-review\.mjs['"]/, 'CLI 必须复用 slot-review.mjs')
  assert.match(http, /from ['"]\.\/slot-review\.mjs['"]/, '面板路由必须复用 slot-review.mjs')
  // 两边都别再自己写一套 promotePending：应调 reviewPending
  assert.match(cli, /reviewPending\(/, 'CLI 应调 reviewPending')
  assert.match(http, /reviewSlotPending\(/, '面板应调 reviewPending')
})
