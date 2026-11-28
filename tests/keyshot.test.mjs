// 切点选帧：解析、分窗、策略选择、量测失败要能退回。
// ★ 期望值来自实测（387 秒片 / 6 个切点 / 三种策略的差异均值对比）。
import assert from 'node:assert/strict'
import test from 'node:test'
import { chooseTimes, measureCuts, MIN_CUTS_RATIO, parseCutTimes, planTimesByCuts, SCENE_THRESHOLD } from '../lib/keyshot.mjs'

// 实测切点：BV1xTxh6FEtJ（387 秒）量出来的 6 个
const REAL_CUTS = [47, 62, 73, 108, 124, 130]

test('解析：只认 pts_time，不把别的日志当数据', () => {
  assert.deepEqual(parseCutTimes('frame:0 pts:0 pts_time:47\nframe:1 pts_time:62.5'), [47, 62.5])
  assert.deepEqual(parseCutTimes('from https://cdn/x?t=5 pts_time:3'), [3], 'URL 里的 t=5 不能被当成切点')
  assert.deepEqual(parseCutTimes(''), [])
  assert.deepEqual(parseCutTimes('没有时间戳的普通日志'), [])
})

test('解析：去重并按时间排序', () => {
  assert.deepEqual(parseCutTimes('pts_time:73\npts_time:47\npts_time:73'), [47, 73])
})

test('分窗：每窗取一个切点，窗内没有就用窗中心（保时间覆盖）', () => {
  const times = planTimesByCuts(100, 4, [10, 60])
  assert.equal(times.length, 4)
  // 第 1 窗 [5,27.5) 有 10；第 2 窗 [27.5,50) 没有 → 用中心；第 3 窗 [50,72.5) 有 60；第 4 窗没有 → 中心
  assert.ok(times[1] > 27.5 && times[1] < 50, '第 2 窗该落在窗内')
  assert.ok(times[3] > 72.5, '第 4 窗该落在窗内')
})

test('分窗：切点全挤在前半段时，末帧仍要覆盖片尾', () => {
  const times = planTimesByCuts(387, 6, [10, 20, 30, 40, 50, 60])
  assert.ok(times[times.length - 1] > 387 * 0.8, '★ 这条是 B 策略的死穴：末帧必须到片尾')
})

test('分窗：切点本身是转场帧，取点要往后挪一点', () => {
  const times = planTimesByCuts(60, 1, [30])
  assert.ok(times[0] > 30, '切点之后才是新镜头')
})

test('策略：切点够密就走切点', () => {
  const got = chooseTimes({ durationSec: 387, count: 6, cuts: REAL_CUTS })
  assert.equal(got.strategy, 'cuts')
  assert.equal(got.times.length, 6)
  assert.ok(got.times[got.times.length - 1] > 300, '覆盖到片尾')
})

test('策略：切点太少就退回均匀，且帧数不变', () => {
  const got = chooseTimes({ durationSec: 387, count: 6, cuts: [47, 62] })
  assert.equal(got.strategy, 'uniform')
  assert.equal(got.times.length, 6, '★ 宁可不好看，不能少了')
  assert.match(got.reason, /切点太少/)
})

test('策略：0 切点（录屏常见）退回均匀，仍出满帧', () => {
  const got = chooseTimes({ durationSec: 106, count: 6, cuts: [] })
  assert.equal(got.strategy, 'uniform')
  assert.equal(got.times.length, 6)
})

test('策略：门槛是「帧数的一半」', () => {
  assert.equal(MIN_CUTS_RATIO, 0.5)
  // 6 帧需要 3 个切点
  assert.equal(chooseTimes({ durationSec: 100, count: 6, cuts: [10, 30, 50] }).strategy, 'cuts')
  assert.equal(chooseTimes({ durationSec: 100, count: 6, cuts: [10, 30] }).strategy, 'uniform')
})

test('策略：片长读不出就给空，别瞎猜时间点', () => {
  assert.deepEqual(chooseTimes({ durationSec: 0, count: 6, cuts: REAL_CUTS }).times, [])
})

test('策略：帧数夹在 1–16', () => {
  assert.equal(chooseTimes({ durationSec: 100, count: 0, cuts: [] }).times.length, 6, '0 走默认 6')
  assert.equal(chooseTimes({ durationSec: 600, count: 99, cuts: [] }).times.length, 16, '最多 16')
})

test('量测：失败返回 ok:false 与原因，不抛错（调用方要能退回）', async () => {
  const runner = { run: async () => ({ exitCode: 1, stdout: '', stderr: 'some error\n最后一行的原因' }) }
  const got = await measureCuts({ streamUrl: 'https://x/v.m4s', runner })
  assert.equal(got.ok, false)
  assert.match(got.error, /切点量测失败/)
  assert.match(got.error, /最后一行的原因/, '要把 ffmpeg 的原因带出来')
})

test('量测：成功时从 stderr 抠切点', async () => {
  const runner = {
    run: async () => ({
      exitCode: 0,
      stdout: '',
      stderr: 'Input #0...\npts_time:10\npts_time:25.5\nframe:...',
    }),
  }
  const got = await measureCuts({ streamUrl: 'https://x/v.m4s', runner })
  assert.equal(got.ok, true)
  assert.deepEqual(got.cuts, [10, 25.5])
})

test('量测：量测器自己抛错也不许炸', async () => {
  const runner = { run: async () => { throw new Error('spawn 失败') } }
  const got = await measureCuts({ streamUrl: 'https://x/v.m4s', runner })
  assert.equal(got.ok, false)
  assert.match(got.error, /切点量测出错/)
})

test('量测：没有流地址 / 没有 runner 就明说', async () => {
  assert.equal((await measureCuts({ runner: { run: async () => ({}) } })).ok, false)
  assert.equal((await measureCuts({ streamUrl: 'https://x' })).ok, false)
})

test('量测：阈值是 0.2（实测在翻页讲解给 6 个、MV 给 80 个）', () => {
  assert.equal(SCENE_THRESHOLD, 0.2)
})
