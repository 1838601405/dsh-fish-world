// 纠正记录闭环 · 端到端（2026-12-03 · 工单「语料与自我改进闭环」P0）
//
// 这条测试盯的是**接线**，不是纯函数：
//   真实 corrections.jsonl（store 写）→ correctionHint 读 → assemblePrompt 装配 → 提示词里能看到那行。
// 纯函数测试（tests/correction-hint.test.mjs）管匹配逻辑；这条管「线接没接上」。
//
// 判据：
//   ① 造一条场景相同的话 → 装配后的提示词里出现〔上次纠正〕+ 该说的那句
//   ② 没有记录 / 开关关 → 装配结果与「不传 correction」逐字一致
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createCorrectionStore } from '../lib/corrections.mjs'
import { createCorrectionHintReader } from '../lib/correction-hint.mjs'
import { assemblePrompt } from '../lib/fishcard-assemble.mjs'

function withTempRoot(fn) {
  const root = mkdtempSync(join(tmpdir(), 'corr-e2e-'))
  try {
    return fn(root)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

/** 装配用的最小输入（不含任何纠正）：后续比对「有没有纠正行」的基准。 */
const BASE = {
  name: '蓝鲸娘',
  role: 'r1',
  scene: '私聊',
  card: '### 【常驻】\n我是蓝鲸娘。',
  facts: { kind: 'private', owner: true, text: '' },
  round: 5,
}

test('闭环①：store 写入 → reader 读出 → 装配后提示词里有「上次纠正」', () => {
  withTempRoot((root) => {
    const store = createCorrectionStore({ root, now: () => Date.parse('2026-12-03T09:33:11Z') })
    store.record({ scene: '夸/评别人的梗时', sayInstead: '比我会玩。', saidWrong: '这梗玩得比我自己还顺' })
    assert.equal(store.current().length, 1, '记录要真写进 corrections.jsonl')

    const read = createCorrectionHintReader({ list: () => store.current() })
    // ★ 判据①：造一条场景相同的话
    const line = read('这梗你玩得比我顺啊').text
    assert.ok(line, '场景相同的话必须能拿到纠正行')

    const built = assemblePrompt({ ...BASE, correction: line })
    assert.ok(built.text.includes('〔上次纠正〕'), '装配后的提示词里要能看到这一行')
    assert.ok(built.text.includes('比我会玩'), '要能看到该怎么说')
    // 位置：在末尾（成长反哺之后），不打断人设正文
    assert.ok(built.text.trimEnd().endsWith('」'), '纠正行排在最后')
  })
})

test('闭环②：没有记录 → 装配结果与不传 correction 逐字一致', () => {
  withTempRoot((root) => {
    const store = createCorrectionStore({ root, now: () => Date.parse('2026-12-03T09:33:11Z') })
    const read = createCorrectionHintReader({ list: () => store.current() })
    const line = read('这梗你玩得比我顺啊').text
    assert.equal(line, '', '没记录必须是空串')

    const withoutKey = assemblePrompt({ ...BASE })
    const withEmpty = assemblePrompt({ ...BASE, correction: line })
    assert.equal(withEmpty.text, withoutKey.text, '空串不许改变装配结果（一个字都不许加）')

    // ★ 反假绿（第一版漏了这条，负向探针拆不红）：
    //   只比「空串 vs 不传」两个都走新代码的调用，抓不到「空串也塞一行垃圾」——
    //   两边都塞，照样相等。真正能失败的是**段数**：有纠正行时多 1 段，没有时不多。
    const paras = (t) => t.split('\n\n').filter((s) => s.trim() !== '').length
    const withReal = assemblePrompt({ ...BASE, correction: '〔上次纠正〕测试 → 该这么说：「X」' })
    assert.equal(paras(withReal.text), paras(withoutKey.text) + 1, '有纠正行时正好多一段')
    assert.equal(paras(withEmpty.text), paras(withoutKey.text), '空串时段数不变（塞了垃圾就会多一段）')
  })
})

test('闭环②b：开关关 → 即使有记录也是空串，装配逐字不变', () => {
  withTempRoot((root) => {
    const store = createCorrectionStore({ root, now: () => Date.parse('2026-12-03T09:33:11Z') })
    store.record({ scene: '夸/评别人的梗时', sayInstead: '比我会玩。', saidWrong: '这梗玩得比我自己还顺' })

    const read = createCorrectionHintReader({ list: () => store.current(), enabled: () => false })
    const line = read('这梗你玩得比我顺啊').text
    assert.equal(line, '')

    const off = assemblePrompt({ ...BASE, correction: line })
    const baseline = assemblePrompt({ ...BASE })
    assert.equal(off.text, baseline.text, '开关关着，提示词必须逐字一致')
  })
})

test('闭环③：场景不相关的话 → 不加行（装配结果与基准一致）', () => {
  withTempRoot((root) => {
    const store = createCorrectionStore({ root, now: () => Date.parse('2026-12-03T09:33:11Z') })
    store.record({ scene: '夸/评别人的梗时', sayInstead: '比我会玩。', saidWrong: '这梗玩得比我自己还顺' })

    const read = createCorrectionHintReader({ list: () => store.current() })
    const line = read('今天天气怎么样').text
    assert.equal(line, '')
    assert.equal(assemblePrompt({ ...BASE, correction: line }).text, assemblePrompt({ ...BASE }).text)
  })
})

test('闭环④：同一场景第 2 次被纠正 → count=2，仍只注入一行', () => {
  withTempRoot((root) => {
    let t = Date.parse('2026-12-03T09:33:11Z')
    const store = createCorrectionStore({ root, now: () => t })
    store.record({ scene: '夸/评别人的梗时', sayInstead: '比我会玩。', saidWrong: '这梗玩得比我自己还顺' })
    t += 60_000
    const second = store.record({ scene: '夸/评别人的梗时', sayInstead: '比我会玩。', saidWrong: '这梗玩得比我自己还顺' })
    assert.equal(second.count, 2, '同场景同说法算第 2 次')
    assert.equal(second.repeated, true)

    const read = createCorrectionHintReader({ list: () => store.current() })
    const line = read('这梗你玩得比我顺啊').text
    assert.equal(line.split('\n').length, 1, '重复纠正在提示词里也只占一行')
  })
})
