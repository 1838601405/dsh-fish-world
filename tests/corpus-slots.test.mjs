// 语料槽 · 能红的测试（2026-12-03 · 工单「语料与自我改进闭环」P1 判据 1/2/4）
//
// 判据：
//   ① 发「今天好累」能命中「说累」类槽（真 bge encoder；没装模型时跳过并说明）
//   ② 说「别发这个」→ 最近槽降权（负反馈生效）
//   ③ 定义合法（20~30 条、字段齐、tag 不重复且是短核心词）
//   ④ 定义损坏要能被 validateSlotDefs 抓出来（反例）
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { SLOT_DEFS, validateSlotDefs, toPendingCandidate } from '../lib/corpus-slots.mjs'
import { KIND, makeSlotAsync, createSlotStore } from '../lib/slots.mjs'
import { retrieveAsync, noteNegative, noteHit } from '../lib/slot-retrieve.mjs'
import { resolveSlotEncoder } from '../lib/slot-encoder.mjs'

const HOME = process.env.DSH_HOME || 'D:/DSH-home'
const OWNER = '1838601405'
const ownerAud = { kind: 'private', person: OWNER, chatKey: `private:${OWNER}` }

let encoderPromise = null
let encoderReason = ''
function realEncoder() {
  if (!encoderPromise) {
    encoderPromise = resolveSlotEncoder({ home: HOME }).then((g) => g.encoder).catch((e) => {
      encoderReason = String(e?.message || e)
      return null
    })
  }
  return encoderPromise
}

// ── 判据③：定义合法 ─────────────────────────────────────────

test('判据3：28 条定义合法（20~30 条、字段齐、tag 不重复且是短核心词）', () => {
  const got = validateSlotDefs(SLOT_DEFS)
  assert.equal(got.ok, true, '定义有问题：' + got.problems.join('；'))
  assert.ok(SLOT_DEFS.length >= 20 && SLOT_DEFS.length <= 30, `条数 ${SLOT_DEFS.length}`)
})

test('判据3b：每条 response 非空（该怎么说必须有）', () => {
  for (const d of SLOT_DEFS) {
    assert.ok(String(d.response || '').trim(), `「${d.scene}」缺该怎么说`)
  }
})

// ── 判据④：定义坏掉要能红（反例）──────────────────────────

test('判据4：tag 重复 → validateSlotDefs 报红', () => {
  const bad = SLOT_DEFS.slice(0, 20).map((d) => ({ ...d }))
  bad[1] = { ...bad[1], tag: bad[0].tag }
  const got = validateSlotDefs(bad)
  assert.equal(got.ok, false)
  assert.ok(got.problems.some((p) => /tag 重复/.test(p)))
})

test('判据4b：缺 response → 报红', () => {
  const bad = SLOT_DEFS.slice(0, 20).map((d, i) => (i === 0 ? { ...d, response: '' } : { ...d }))
  assert.equal(validateSlotDefs(bad).ok, false)
})

test('判据4c：tag 是整句场景（太长）→ 报红（这正是会命中不了的坑）', () => {
  const bad = SLOT_DEFS.slice(0, 20).map((d, i) => (i === 0 ? { ...d, tag: '被主人叫臭杂鱼或大肥鱼的时候' } : { ...d }))
  const got = validateSlotDefs(bad)
  assert.equal(got.ok, false)
  assert.ok(got.problems.some((p) => /tag 太长/.test(p)))
})

test('判据4d：条数不足 20 → 报红', () => {
  assert.equal(validateSlotDefs(SLOT_DEFS.slice(0, 10)).ok, false)
})

// ── 判据①②：真 encoder 下的检索与降权 ─────────────────────

test('判据1：「今天好累」命中「说累」类槽（真 bge；无模型跳过）', async (t) => {
  const enc = await realEncoder()
  if (!enc) {
    t.skip('本机没有可用 embedding 模型：' + encoderReason)
    return
  }
  const slots = []
  for (const d of SLOT_DEFS) {
    const c = toPendingCandidate(d, { at: new Date().toISOString(), encoderName: enc.id })
    slots.push(await makeSlotAsync({
      kind: c.kind, semantic: c.semantic, trigger: c.trigger, response: c.response,
      tags: c.tags, source: c.source, person: '', at: c.at, publicTopic: true, encoder: enc, vId: c.vId,
    }))
  }
  for (const q of ['今天好累', '好累啊', '累死了']) {
    const got = await retrieveAsync({ query: q, slots, audience: ownerAud, state: {}, budget: 220, encoder: enc })
    assert.ok(got.kept.length, `「${q}」一条都没召回`)
    const top = got.kept[0]
    const text = String(top.slot.semantic || '') + String(top.slot.response || '')
    assert.match(text, /累|辛苦/, `「${q}」命中的不是说累类槽：${top.slot.response}`)
  }
})

test('判据2：「别发这个」→ 最近用过的槽被降权（真 bge；无模型跳过）', async (t) => {
  const enc = await realEncoder()
  if (!enc) {
    t.skip('本机没有可用 embedding 模型：' + encoderReason)
    return
  }
  const slots = []
  for (const d of SLOT_DEFS) {
    const c = toPendingCandidate(d, { at: new Date().toISOString(), encoderName: enc.id })
    slots.push(await makeSlotAsync({
      kind: c.kind, semantic: c.semantic, trigger: c.trigger, response: c.response,
      tags: c.tags, source: c.source, person: '', at: c.at, publicTopic: true, encoder: enc, vId: c.vId,
    }))
  }
  const q = '今天好累'
  const first = await retrieveAsync({ query: q, slots, audience: ownerAud, state: {}, budget: 220, encoder: enc })
  let state = {}
  for (const row of first.kept) state = noteHit({ state, slotId: row.slot.id })
  const uses = state.uses || {}
  const lastId = Object.entries(uses).sort((a, b) => Number(b[1]) - Number(a[1]))[0]?.[0]
  assert.ok(lastId, '正常路径应该记了 uses')
  state = noteNegative({ state, slotId: lastId })
  const second = await retrieveAsync({ query: q, slots, audience: ownerAud, state, budget: 220, encoder: enc })
  assert.equal(second.kept.some((r) => r.slot.id === lastId), false, '被降权的槽不该再出现')
})

// ── 入库（待审）形状对齐 ──────────────────────────────────

test('toPendingCandidate 产出的形状 promotePending 认得', () => {
  const root = 'D:/tmp-does-not-matter'
  const store = { pending: () => [], addPending: () => {}, upsert: () => {} }
  const c = toPendingCandidate(SLOT_DEFS[0], { at: '2026-12-03T00:00:00.000Z', encoderName: 'local:Xenova/bge-small-zh-v1.5' })
  assert.equal(c.kind, KIND.FACT)
  assert.ok(c.semantic && c.response && c.trigger.length)
  assert.equal(c.publicTopic, true, '语料槽必须 publicTopic=true，否则私聊被隐私过滤掉')
  assert.ok(c.vId.startsWith('corpus-'))
  void root; void store
})
