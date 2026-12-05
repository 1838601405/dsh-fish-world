// 场景轻提示（A3 项 1 · 2026-12-05）
//
// 判据（工单原话）：
//   1. guessScene 各类样例正确（每类 ≥2 例），误判可接受但要有反例说明；
//   2. 开关开：投递文本多且只多那一行；关：与现文逐字一致（能红）；
//   3. 真机判据：发「帮我查下 XX」→ 出现「求助」提示；普通闲聊不出现过度提示。
import assert from 'node:assert/strict'
import test from 'node:test'
import { guessScene, sceneLine } from '../lib/scene-guess.mjs'

test('八类场景各 ≥2 例', () => {
  const cases = {
    调情: ['亲亲你', '好想你啊', '抱抱'],
    求助: ['这咋办啊', '帮我查下这个报错'],
    派活: ['帮我写一个脚本', '帮我做个封面'],
    分享: ['https://b23.tv/xxxx 你看这个', '给你看个好东西'],
    玩闹: ['哈哈哈哈', '笑死我了'],
    报状态: ['好累啊', '困了先睡'],
    问事: ['这是为什么', '你几点下班？'],
    闲聊: ['今天天气不错', '我刚吃完饭'],
  }
  for (const [want, list] of Object.entries(cases)) {
    for (const s of list) {
      assert.equal(guessScene(s).scene, want, JSON.stringify(s) + ' 应判 ' + want + '，实得 ' + guessScene(s).scene)
    }
  }
})

test('求助优先于派活（工单真机判据：帮我查下 XX → 求助）', () => {
  assert.equal(guessScene('帮我查下 XX').scene, '求助')
  assert.equal(guessScene('帮我写个脚本').scene, '派活')
})

test('空输入 → 闲聊', () => {
  assert.equal(guessScene('').scene, '闲聊')
  assert.equal(guessScene(null).scene, '闲聊')
  assert.equal(guessScene('   ').scene, '闲聊')
})

test('sceneLine：开关关 ⇒ 空串（投递文本逐字不变，M6）', () => {
  assert.equal(sceneLine('这咋办啊', false), '')
  assert.equal(sceneLine('哈哈哈哈', false), '')
  assert.equal(sceneLine('帮我查下 XX', false), '')
})

test('sceneLine：闲聊不加（普通闲聊不出现过度提示）', () => {
  assert.equal(sceneLine('今天天气不错', true), '')
})

test('sceneLine：非闲聊只多一行、以换行结尾、内容是固定格式', () => {
  const line = sceneLine('这咋办啊', true)
  assert.equal(line, '〔对方这会儿像在：求助〕\n')
  assert.equal(line.split('\n').filter(Boolean).length, 1, '只一行')
  assert.ok(line.endsWith('\n'))
})

test('误判可接受的两个例子（写下来，别当回归）', () => {
  // 「6」单字不算玩闹（要求 3 个以上连写），避免把数字 6 当笑声
  assert.equal(guessScene('6').scene, '闲聊')
  // 「怎么」在陈述句里也会命中问事 —— 这是可接受的误判（工单允许）
  assert.equal(guessScene('我就怎么想的').scene, '问事')
})
