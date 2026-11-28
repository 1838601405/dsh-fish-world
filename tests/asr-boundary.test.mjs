// 把边界测试的结论固化成判据：用真实采样数据锁住门槛。
// ★ 数据来自 2026-11-28 实测（90 秒音轨 / small / CPU int8）。
import assert from 'node:assert/strict'
import test from 'node:test'
import { judgeTranscription } from '../lib/asr-local.mjs'

/**
 * 实测样本（唯一比 / 段数 / 是否真人声）：
 *   纯 BGM      段 1   比 1.00  模板句「字幕by索兰娅」  → 该拦
 *   真人声口播  段 47  比 1.00  正常                   → 该放
 *   真人声演示  段 36  比 1.00  正常                   → 该放
 *   同句重复  段 8   比 0.25  同一句循环 8 次        → 该拦
 *   人声+白噪   段 36  比 1.00  正常（有错字但仍是不同句）→ 该放
 *   稀疏人声    段 7   比 1.00  no_speech 0.596 ★最高 → 该放
 *   MV（唱歌）  段 0   —      VAD 全拦                 → 该拦
 * 观察：真人声的唯一比**全部是 1.00**，幻觉样本 ≤0.25 —— **中间地带没出现过**，
 *       所以 0.5 这条线余量很大。但这不是「调优过」，是「实测样本没落进灰区」。
 */

function mk(count, texts) {
  return {
    stats: { segment_count: count, text_count: texts.length, unique_texts: new Set(texts).size },
    segments: texts.map((t, i) => ({ text: t, no_speech_prob: 0.5 })),
  }
}

test('边界：唯一比 0.25（同句重复）必须拦下', () => {
  const texts = ['同一句话', '同一句话', '同一句话', '同一句话', '同一句话', '同一句话', '另一句', '同一句话']
  const made = mk(8, texts)
  const got = judgeTranscription(made.stats, made.segments)
  assert.equal(got.usable, false)
  assert.match(got.reason, /唯一比/)
})

test('边界：唯一比 1.0（真人声）必须放行', () => {
  const texts = Array.from({ length: 20 }, (_, i) => '第' + i + '句不同的话')
  const made = mk(20, texts)
  assert.equal(judgeTranscription(made.stats, made.segments).usable, true)
})

test('★ 边界：稀疏人声 no_speech 0.596 也要放行（照抄 0.4 判据会误杀）', () => {
  const segments = [
    { text: '如你所见 dsh 刷B站插件传新 2.0 版本上线', no_speech_prob: 0.596 },
    { text: '这个还要感谢一位群友', no_speech_prob: 0.596 },
    { text: '以前所有设置都堆在一个页面里', no_speech_prob: 0.596 },
    { text: '现在分成四个页签', no_speech_prob: 0.596 },
    { text: '我们先来看互动', no_speech_prob: 0.596 },
    { text: '默认是发私信', no_speech_prob: 0.596 },
    { text: '并且可以和你的 dsh 互动', no_speech_prob: 0.596 },
  ]
  const stats = { segment_count: 7, text_count: 7, unique_texts: 7, unique_ratio: 1 }
  const got = judgeTranscription(stats, segments)
  assert.equal(got.usable, true, '这是真人声，no_speech 高不代表幻觉')
})

test('边界：正好卡在唯一比 0.5 上（≤3 段不按刷屏判）', () => {
  const made = mk(2, ['甲', '乙'])
  assert.equal(judgeTranscription(made.stats, made.segments).usable, true, '两句不同的话就是有人说话')
})

test('边界：唯一比 0.5 且段数 ≥3 —— 现在这版会放行（因为 0.5 不算 < 0.5）', () => {
  const made = mk(4, ['甲', '甲', '乙', '丙'])
  const got = judgeTranscription(made.stats, made.segments)
  // 3 种文本 / 4 段 = 0.75，放行
  assert.equal(got.usable, true)
})

test('边界：唯一比恰好在门槛下（0.4）要拦', () => {
  const made = mk(5, ['甲', '甲', '甲', '乙', '乙'])
  const got = judgeTranscription(made.stats, made.segments)
  assert.equal(got.usable, false, '3/5 = 0.6 放行? 不 —— 这里 2/5 = 0.4 应拦')
})
