// 面板「看视频」设置：控件在不在、数据流通不通、越界夹不夹得住。
//
// ★ 为什么要有这条：这三个值原先只能手改 fish-world-config.json，
//   违反仓库 AGENTS §0④「能在面板上操作的，就必须在面板上看见、点到」。
//   单测锁两件事：① 面板里真有这些控件（不是只有后端入口）；② 后端真归一化它们
//   —— 漏登记会让「存了也不生效」，而且不报错（§6.4 那个坑）。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { normalizeConfig } from '../lib/config.mjs'

const root = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')
const panel = readFileSync(join(root, 'ui', 'panel.js'), 'utf8')

test('面板：三个可调项都有控件（不是只留后端入口）', () => {
  assert.ok(panel.includes("'asrMaxSeconds'"), '缺「最多听前几秒」')
  assert.ok(panel.includes("'timeoutMs'"), '缺「单次处理超时」')
  assert.ok(panel.includes("'maxInputMB'"), '缺「输入文件上限」')
})

test('面板：有读取与保存函数，且切页时会加载', () => {
  assert.ok(panel.includes('function loadMedia'), '缺加载函数')
  assert.ok(panel.includes('function saveMedia'), '缺保存函数')
  assert.ok(panel.includes('loadMedia(), loadPlatforms()'), '切到平台页不会加载 media')
})

test('面板：保存后要回读，不拿返回值当准', () => {
  assert.ok(panel.includes('return loadMedia()'), '归一化会夹掉越界值，必须以服务端那份为准')
})

test('面板：切点阈值可调，并写明安全区间与两端代价', () => {
  // ★ 语义变了（2026-11-28）：上一版这条断言是「阈值不开放」，现在目标要求它可调，
  //   所以判据从「写明不开放」改成「写明区间和两端的代价」—— 不是删掉，是换成该验的东西。
  assert.ok(panel.includes("'sceneThreshold'"), '阈值要有控件')
  assert.ok(panel.includes('0.15'), '要写出下限')
  assert.ok(panel.includes('0.4'), '要写出上限')
  assert.ok(panel.includes('噪声当镜头') || panel.includes('只剩 1 个切点'),
    '要写清两端的代价，否则主人不敢调、也不知道调到哪儿算过')
})

test('归一化：三个字段都存得进（漏登记会静默失效）', () => {
  const saved = normalizeConfig({ media: { asrMaxSeconds: 120, timeoutMs: 60000, maxInputMB: 100 } })
  assert.equal(saved.media.asrMaxSeconds, 120)
  assert.equal(saved.media.timeoutMs, 60000)
  assert.equal(saved.media.maxInputMB, 100)
})

test('归一化：越界夹到合法值，不是静默吞掉', () => {
  const clamped = normalizeConfig({ media: { asrMaxSeconds: 99999, timeoutMs: 100, maxInputMB: 99999 } })
  assert.equal(clamped.media.asrMaxSeconds, 1800, '上限半小时')
  assert.equal(clamped.media.timeoutMs, 5000, '下限 5 秒')
  assert.equal(clamped.media.maxInputMB, 500, '硬天花板 500MB')
})


test('面板：目标点名的三项都可调（asrMaxSeconds / 切点阈值 / 帧数）', () => {
  assert.ok(panel.includes("'asrMaxSeconds'"), '缺「最多听前几秒」')
  assert.ok(panel.includes("'sceneThreshold'"), '缺「镜头切点阈值」')
  assert.ok(panel.includes("'frameCount'"), '缺「一次抽几帧」')
})

test('归一化：帧数存得进、夹在 1–16', () => {
  assert.equal(normalizeConfig({ media: { frameCount: 10 } }).media.frameCount, 10)
  assert.equal(normalizeConfig({ media: { frameCount: 99 } }).media.frameCount, 16, '上限 16')
  assert.equal(normalizeConfig({ media: { frameCount: 0 } }).media.frameCount, 1, '下限 1')
})

test('归一化：切点阈值夹在 0.15–0.4（实测支撑的区间）', () => {
  assert.equal(normalizeConfig({ media: { sceneThreshold: 0.3 } }).media.sceneThreshold, 0.3)
  assert.equal(normalizeConfig({ media: { sceneThreshold: 0.01 } }).media.sceneThreshold, 0.15,
    '★ 0.1 会把噪声当镜头（实测讲解 24 个切点），不能让主人填得到')
  assert.equal(normalizeConfig({ media: { sceneThreshold: 0.99 } }).media.sceneThreshold, 0.4,
    '★ 0.5 会让翻页类只剩 1 个切点，同样要挡住')
})

test('缺省值：帧数 6、阈值 0.2', () => {
  const d = normalizeConfig({})
  assert.equal(d.media.frameCount, 6)
  assert.equal(d.media.sceneThreshold, 0.2)
})

test('阈值真的进了 ffmpeg 的 -vf（不是只存起来）', async () => {
  const { measureCuts } = await import('../lib/keyshot.mjs')
  let captured = null
  await measureCuts({
    streamUrl: 'https://example.com/v.m4s',
    threshold: 0.35,
    runner: { run: async (argv) => { captured = argv; return { exitCode: 0, stderr: 'pts_time:5' } } },
  })
  const vf = String(captured[captured.indexOf('-vf') + 1])
  assert.ok(vf.includes('gt(scene,0.35)'), '阈值没进 -vf：' + vf)
})

test('越界阈值在量测层也会被夹（双保险）', async () => {
  const { measureCuts } = await import('../lib/keyshot.mjs')
  let captured = null
  await measureCuts({
    streamUrl: 'https://example.com/v.m4s',
    threshold: 0.01,
    runner: { run: async (argv) => { captured = argv; return { exitCode: 0, stderr: '' } } },
  })
  const vf = String(captured[captured.indexOf('-vf') + 1])
  assert.ok(vf.includes('gt(scene,0.15)'), '越界值没被夹：' + vf)
})


// ── 防静默降级：夹了要说、退回要说 ──

test('夹值要报：超界时给出原值与生效值', async () => {
  const { clampNumberReporting } = await import('../lib/util.mjs')
  const got = clampNumberReporting(0.1, 0.15, 0.4, 0.2)
  assert.equal(got.value, 0.15, '夹到下限')
  assert.equal(got.clamped, true, '要标记夹过')
  assert.equal(got.asked, 0.1, '要说原值是多少')
  assert.match(got.note, /0\.1.*0\.15.*0\.4/, '提示语要带上原值与区间：' + got.note)
})

test('夹值不报假：没超界时 clamped=false 且无提示语', async () => {
  const { clampNumberReporting } = await import('../lib/util.mjs')
  const got = clampNumberReporting(0.3, 0.15, 0.4, 0.2)
  assert.equal(got.clamped, false)
  assert.equal(got.note, '')
})

test('夹值不报假：非数字走默认值，也不谎称夹过', async () => {
  const { clampNumberReporting } = await import('../lib/util.mjs')
  const got = clampNumberReporting('abc', 0.15, 0.4, 0.2)
  assert.equal(got.value, 0.2)
  assert.equal(got.clamped, false, '这不是「夹」，是「没给」')
})

test('取点退回时，media-url 要带出原因（不是只有 strategy=uniform）', () => {
  const source = readFileSync(join(root, 'lib', 'media-url.mjs'), 'utf8')
  assert.ok(source.includes('fallbackReason'), 'media-url 没把退回原因传出来')
})

test('fetch 结果带 fallbackReason 与 notes 两个字段', () => {
  const source = readFileSync(join(root, 'lib', 'media-tools.mjs'), 'utf8')
  assert.ok(source.includes('fallbackReason:'), '缺 fallbackReason')
  assert.ok(source.includes('notes,'), '缺 notes')
  assert.ok(source.includes('按时间均匀取的'), '正文里要有一句人话，不能只在字段里')
})

test('缺 omni 的两条测试改成跳过，不再长期红', () => {
  const vt = readFileSync(join(root, 'tests', 'video.test.mjs'), 'utf8')
  const vf = readFileSync(join(root, 'tests', 'video-frames.test.mjs'), 'utf8')
  assert.ok(vt.includes('dsh-omni'), 'video.test 没处理缺 omni')
  assert.ok(vf.includes('dsh-omni'), 'video-frames.test 没处理缺 omni')
})

test('归一化：asrMaxSeconds 的 0 是合法值（= 听全片），别被当成空值', () => {
  assert.equal(normalizeConfig({ media: { asrMaxSeconds: 0 } }).media.asrMaxSeconds, 0)
})
