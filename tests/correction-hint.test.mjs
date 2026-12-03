// 纠正记录注入 · 能红的测试（2026-12-03 · 工单「语料与自我改进闭环」P0 判据 1/2/3）
//
// 判据：
//   ① 造一条场景相同的话 → 上下文里能看到纠正行（formatCorrectionHint 非空、含 sayInstead）
//   ② 场景不同 / 无记录 / 开关关 → 逐字为空（提示词不留空章节）
//   ③ 只注入「该这么说」，不列禁词；最多 1 条
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  MAX_CORRECTION_HINTS,
  sceneHits,
  formatCorrectionHint,
  createCorrectionHintReader,
  diceSimilarity,
  contentGramOverlap,
} from '../lib/correction-hint.mjs'

const ENTRY_A = {
  id: 'a',
  type: 'entry',
  status: 'active',
  scene: '夸/评别人的梗时',
  sayInstead: '比我会玩。',
  saidWrong: '这梗玩得比我自己还顺',
  count: 1,
  at: '2026-12-03T09:33:11.070Z',
}
const ENTRY_B = {
  id: 'b',
  type: 'entry',
  status: 'active',
  scene: '看到别人嘴硬时',
  sayInstead: '行，你赢了。',
  saidWrong: '这嘴硬得我有点想学',
  count: 1,
  at: '2026-12-03T09:33:11.079Z',
}

// ── 判据①：场景相同 ⇒ 能看到纠正行 ────────────────────────────

test('判据1：消息命中场景 → 排出一行「上次纠正」，含该说的那句话', () => {
  const got = formatCorrectionHint([ENTRY_A, ENTRY_B], { text: '这梗你玩得比我顺啊' })
  assert.ok(got.text, '命中场景必须有内容，不能是空串')
  assert.ok(got.text.includes('比我会玩'), '必须含「该这么说」的原话')
  assert.ok(got.text.includes('〔上次纠正〕'), '要有可辨认的标记，装配时才知道这行是什么')
  assert.equal(got.picked.length, 1)
  assert.equal(got.picked[0].id, 'a')
})

test('判据1b：场景整串出现（「看到别人嘴硬时」）也命中', () => {
  const got = formatCorrectionHint([ENTRY_B], { text: '看到别人嘴硬时我该怎么接' })
  assert.ok(got.text.includes('行，你赢了'))
})

test('判据1c：场景按「/」拆开任一分片命中就算命中', () => {
  assert.equal(sceneHits('夸/评别人的梗时', '你夸得也太用力了'), true)
  assert.equal(sceneHits('夸/评别人的梗时', '我评一句：这梗不错'), true)
})

test('判据1d：场景尾部「时 / 的时候」不是关键词，去掉后仍能命中', () => {
  assert.equal(sceneHits('被夸的时候', '他夸我可爱'), true)
  assert.equal(sceneHits('看到别人嘴硬时', '这人嘴硬得很'), true)
})

// ── 判据②：没命中 / 没记录 / 开关关 ⇒ 逐字为空 ──────────────

test('判据2：场景不相关 → 空串（不许硬套）', () => {
  const got = formatCorrectionHint([ENTRY_A, ENTRY_B], { text: '今天天气怎么样' })
  assert.equal(got.text, '')
  assert.deepEqual(got.picked, [])
})

test('判据2b：一条记录都没有 → 空串（提示词不留空章节）', () => {
  assert.equal(formatCorrectionHint([], { text: '这梗玩得比我自己还顺' }).text, '')
})

test('判据2c：retract 过的（status 非 active）不注入', () => {
  const gone = { ...ENTRY_A, status: 'retracted' }
  assert.equal(formatCorrectionHint([gone], { text: '这梗你玩得比我顺啊' }).text, '')
})

test('判据2d：开关关 → 空串，且不读记录（零副作用）', () => {
  let reads = 0
  const read = createCorrectionHintReader({
    list: () => {
      reads += 1
      return [ENTRY_A]
    },
    enabled: () => false,
  })
  const got = read('这梗你玩得比我顺啊')
  assert.equal(got.text, '')
  assert.equal(reads, 0, '开关关着就不该去读文件')
})

test('判据2e：list 抛错 → 静默空串（纠正提醒坏了不该影响回复）', () => {
  const read = createCorrectionHintReader({
    list: () => {
      throw new Error('文件坏了')
    },
  })
  assert.equal(read('这梗你玩得比我顺啊').text, '')
})

// ── 判据③：只放正向「该这么说」，不列禁词；最多 1 条 ─────────

test('判据3：最多注入 1 条（多了变负面清单）', () => {
  const many = [1, 2, 3, 4].map((i) => ({
    ...ENTRY_A,
    id: 'x' + i,
    count: i,
  }))
  const got = formatCorrectionHint(many, { text: '这梗你玩得比我顺啊' })
  assert.equal(got.picked.length, MAX_CORRECTION_HINTS)
  assert.equal(got.text.split('\n').length, 1, '只排一行')
})

test('判据3b：被纠正次数多的排前面', () => {
  const once = { ...ENTRY_A, id: 'once', count: 1 }
  const thrice = { ...ENTRY_A, id: 'thrice', count: 3 }
  const got = formatCorrectionHint([once, thrice], { text: '这梗你玩得比我顺啊' })
  assert.equal(got.picked[0].id, 'thrice')
})

test('判据3c：注入的文字里只出现「该这么说」，不出现「原来那句」（不列禁词）', () => {
  const got = formatCorrectionHint([ENTRY_A], { text: '这梗你玩得比我顺啊' })
  assert.ok(got.text.includes('比我会玩'))
  assert.ok(!got.text.includes('这梗玩得比我自己还顺'), '原话（不该说的那句）不许进提示词')
})

test('判据3d：缺 scene 或 sayInstead 的残记录跳过（不排出半行）', () => {
  assert.equal(formatCorrectionHint([{ ...ENTRY_A, scene: '' }], { text: '这梗你玩得比我顺啊' }).text, '')
  assert.equal(formatCorrectionHint([{ ...ENTRY_A, sayInstead: '' }], { text: '这梗你玩得比我顺啊' }).text, '')
})

// ── 软档（2026-12-03 实测补）：措辞较远但同义也要中，同时不许误伤 ──

test('软档：措辞较远（Dice 0.30~0.40）但共享内容二元组 → 命中', () => {
  // Dice(原话, 这句) ≈ 0.333，但共享「这梗」「玩得」「比我」
  const got = formatCorrectionHint([ENTRY_A], { text: '这梗绝了，比我玩得还溜' })
  assert.ok(got.text.includes('比我会玩'), '同义改写应命中：' + got.text)
})

test('软档反例：只共一个虚字/无关的话不许误伤', () => {
  // 「硬盘坏了」和「这梗玩得比我自己还顺」不共享内容二元组
  assert.equal(contentGramOverlap('这梗玩得比我自己还顺', '硬盘坏了'), 0)
  assert.equal(formatCorrectionHint([ENTRY_A], { text: '硬盘坏了' }).text, '')
  assert.equal(formatCorrectionHint([ENTRY_A], { text: '今天天气怎么样' }).text, '')
  assert.equal(formatCorrectionHint([ENTRY_A], { text: '我想吃烤串' }).text, '')
})

test('软档反例：Dice 足够高（≥0.4）即使内容二元组很少也认', () => {
  assert.ok(diceSimilarity('这梗玩得比我自己还顺', '这梗玩得比我自己还顺') >= 0.4)
})
