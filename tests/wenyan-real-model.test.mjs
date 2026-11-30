// 真实模型回归（2026-12-01 实测数据固化）
//
// 这 6 条成品是**真实网关跑出来的**（model=group/cheap-first，用 index.js 里一模一样的提示词）。
// 固化成回归：以后谁动 checkStyle / avgSentenceLen / 文言虚词表，都会在这里看到影响。
//
// ★ 期望不是「全部成功」——真实链路本来就允许回退。
//   要守住的是：**正常人话不能大面积被判红**（阈值 20 时曾误伤 3/6）。
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { checkStyle, avgSentenceLen, findWenyanParticles, MAX_AVG_SENTENCE_LEN } from '../lib/wenyan-relay.mjs'

// 真实成品（网关实测，原文见提交说明）
const 真实成品 = [
  '今天排位三把全输了，气死我了！',
  '刚把《三体》看完，看到黑暗森林那段，真的震撼到我了……太顶了。',
  '明天得去医院复查……唉，心里有点慌慌的，别笑我啊。',
  '诶，B站那个视频 BV1xx411c7mD 讲得挺明白的，你去瞅瞅呗。别磨蹭，自己看啦。',
  '加班到11点才到家……饭都还没吃呢，饿死我了哼',
  '我妈又催我找对象了，烦死。又来了真是。',
]

// 对照：真书面腔（该被判红）
const 书面腔 = [
  '你的心理安宁重于你的工作，他人的观感不应成为你的枷锁，家人的忧虑亦当被你所察。',
  '关于此事，我认为应当从长计议，不可操之过急，须待时机成熟再作打算。',
]

test('真实人话：误杀不超过 1/6（阈值 20 时曾误杀 3/6）', () => {
  const 误杀 = 真实成品.filter((t) => !checkStyle(t).ok)
  assert.ok(
    误杀.length <= 1,
    `误杀 ${误杀.length}/6，超出上限。被判红的：${误杀.map((t) => t.slice(0, 20)).join(' | ')}`,
  )
})

test('真实书面腔：必须全部判红（这条不许为了降误杀而废掉）', () => {
  const 放过 = 书面腔.filter((t) => checkStyle(t).ok)
  assert.equal(放过.length, 0, `书面腔被放过了：${放过.join(' | ')}`)
})

test('真实人话不含文言虚词（「也」作副词不该被算）', () => {
  for (const t of 真实成品) {
    assert.deepEqual(findWenyanParticles(t), [], `误判文言虚词：${t}`)
  }
})

test('阈值常量就是 26，且是实测校准值（不是随手改）', () => {
  assert.equal(MAX_AVG_SENTENCE_LEN, 26)
  // 26 的意义：真书面腔 32/38 字仍超线；人话最长的 30 字那句是唯一误伤
  assert.ok(avgSentenceLen(书面腔[0]) > MAX_AVG_SENTENCE_LEN)
  assert.ok(avgSentenceLen(书面腔[1]) > MAX_AVG_SENTENCE_LEN)
})

test('把阈值压回 20 会让误杀超过上限（证明 26 不是白调的）', () => {
  const 按20算 = 真实成品.filter((t) => avgSentenceLen(t) > 20 || findWenyanParticles(t).length > 0)
  assert.ok(按20算.length > 1, `按 20 只误杀 ${按20算.length} 条？那 26 就没必要了`)
})
