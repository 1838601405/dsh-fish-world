// B 站字幕 → 台词时间轴：清洗、按帧对齐、预算、缓存查找。
// ★ 全部用替身文件，不碰真网络、不读真缓存目录。
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { buildTranscript, clockOf, findCachedSubtitle, linesPerFrame, normalizeSubtitle } from '../lib/subtitles.mjs'

/** B 站字幕 JSON 的最小形状（真数据里还有 font_size 之类，这里不要）。 */
function subtitle(body, lang = 'zh') {
  return { lang, body }
}

test('清洗：只认 body 里带 from/content 的条目，坏数据跳过不炸', () => {
  const got = normalizeSubtitle(subtitle([
    { from: 0.54, to: 3.68, content: '以前群友丢了一个B站视频' },
    { from: 3.68, to: 5.0, content: '  我只能看到一个标题  ' },
    { from: null, to: 1, content: '没有 from' },
    { from: 6, to: 7, content: '' },
    { from: 7, to: 8 },
  ]))
  assert.equal(got.ok, true)
  assert.equal(got.lines.length, 2)
  assert.equal(got.lines[1].text, '我只能看到一个标题', '首尾空白要去掉')
  assert.equal(got.lang, 'zh')
})

test('清洗：不是 B 站字幕格式就明说，不硬解', () => {
  assert.match(normalizeSubtitle(null).error, /不是对象/)
  assert.match(normalizeSubtitle({ foo: 1 }).error, /没有 body/)
  assert.match(normalizeSubtitle(subtitle([])).error, /没有可用台词/)
})

test('清洗：超长单句截断并留标记，不静默丢', () => {
  const long = '很'.repeat(200)
  const got = normalizeSubtitle(subtitle([{ from: 0, to: 1, content: long }]))
  assert.equal(got.ok, true)
  assert.ok(got.lines[0].text.length <= 121)
  assert.match(got.lines[0].text, /…$/)
})

test('时钟：贴到帧标签上的短格式', () => {
  assert.equal(clockOf(0), '00:00')
  assert.equal(clockOf(9.9), '00:09')
  assert.equal(clockOf(65), '01:05')
  assert.equal(clockOf(600), '10:00')
  assert.equal(clockOf(-5), '00:00', '负数不该出 -1:-5')
})

test('按帧对齐：一帧管到下一帧，最后一段管到片尾', () => {
  const lines = [
    { from: 1, to: 2, text: 'A' },
    { from: 3, to: 4, text: 'B' },
    { from: 8, to: 9, text: 'C' },
    { from: 15, to: 16, text: 'D' },  // 落在最后一帧之后，但片尾前
  ]
  const got = linesPerFrame(lines, [0, 5, 10], 20)
  assert.equal(got.length, 3)
  assert.equal(got[0].text, 'A / B', '0→5 之间的两句都归第 1 帧')
  assert.equal(got[1].text, 'C', '5→10')
  assert.equal(got[2].text, 'D', '★ 最后一段要取到片尾，别丢')
})

test('按帧对齐：窗口里没台词就留空，不硬塞上下句', () => {
  const got = linesPerFrame([{ from: 1, to: 2, text: 'A' }], [0, 10], 20)
  assert.equal(got[0].text, 'A')
  assert.equal(got[1].text, '')
})

test('按帧对齐：空输入不炸', () => {
  assert.deepEqual(linesPerFrame([], [0, 1], 10).map((x) => x.text), ['', ''])
  assert.deepEqual(linesPerFrame([{ from: 0, to: 1, text: 'A' }], [], 10), [])
})

test('时间轴：抬头写清楚，纯文本直接能喂模型', () => {
  const lines = [
    { from: 0, to: 3, text: '第一句' },
    { from: 65, to: 70, text: '第二句' },
  ]
  const built = buildTranscript({ lines, title: '某条视频', durationSec: 100 })
  assert.match(built.text, /【台词】某条视频/)
  assert.match(built.text, /共 2 句/)
  assert.match(built.text, /片长 01:40/)
  assert.match(built.text, /\[00:00\] 第一句/)
  assert.match(built.text, /\[01:05\] 第二句/)
  assert.equal(built.truncated, false)
})

test('时间轴：超预算要截断并说明还有多少（不静默丢）', () => {
  const lines = Array.from({ length: 100 }, (_, i) => ({ from: i, to: i + 1, text: '第' + i + '句台词内容' }))
  const built = buildTranscript({ lines, maxChars: 300 })
  assert.equal(built.truncated, true)
  assert.ok(built.used <= 300 + 60, '不该大幅超预算')
  assert.match(built.text, /后面还有 \d+ 句/)
})

test('缓存查找：命中首选语种', () => {
  const home = mkdtempSync(join(tmpdir(), 'fw-subs-'))
  const dir = join(home, 'shots', 'subs')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'BV1aaaaaaaaa-ai-zh.json'), JSON.stringify(subtitle([
    { from: 0, to: 1, content: '你好' },
  ])))

  const got = findCachedSubtitle({ home, bvid: 'BV1aaaaaaaaa' })
  assert.equal(got.ok, true)
  assert.equal(got.lang, 'ai-zh')
  assert.equal(got.lines[0].text, '你好')
})

test('缓存查找：没有目录、没有文件、语种不对，都要说清楚缺什么', () => {
  const empty = mkdtempSync(join(tmpdir(), 'fw-subs-none-'))
  const noDir = findCachedSubtitle({ home: empty, bvid: 'BV1bbbbbbbbb' })
  assert.equal(noDir.ok, false)
  assert.match(noDir.error, /字幕缓存目录/)

  const home = mkdtempSync(join(tmpdir(), 'fw-subs-lang-'))
  const dir = join(home, 'shots', 'subs')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'BV1ccccccccc-ja.json'), JSON.stringify(subtitle([{ from: 0, to: 1, content: 'こんにちは' }], 'ja')))

  const wrongLang = findCachedSubtitle({ home, bvid: 'BV1ccccccccc' })
  assert.equal(wrongLang.ok, false)
  assert.match(wrongLang.error, /不是首选语种/)
  assert.match(wrongLang.error, /BV1ccccccccc-ja\.json/, '要把已有的那个文件报出来')
})

test('缓存查找：文件坏了如实报，不假装没字幕', () => {
  const home = mkdtempSync(join(tmpdir(), 'fw-subs-bad-'))
  const dir = join(home, 'shots', 'subs')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'BV1ddddddddd-ai-zh.json'), '{ 这不是 JSON')

  const got = findCachedSubtitle({ home, bvid: 'BV1ddddddddd' })
  assert.equal(got.ok, false)
  assert.match(got.error, /读不动/)
})
