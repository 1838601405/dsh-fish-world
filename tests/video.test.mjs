// 视频帧：取点规则，以及真的用 ffmpeg 抽一帧拼图。
//
// ★ 2026-11-22（方案 P5）：读时长与抽帧都下沉到视觉层（lib/vision-omni.mjs），
//   本文件原来那组 `parseDuration`（从 ffmpeg -i 的 stderr 抠时长）随之删除 ——
//   现在走 ffprobe，不再抠 stderr 文本。取点规则（planTimes）与拼图产物没变。
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { planTimes, videoFilmstrip } from '../lib/video.mjs'

test('取点：避开片头片尾，均匀分布', () => {
  const times = planTimes(10, 4)
  assert.equal(times.length, 4)
  assert.ok(times[0] > 0, '别从 0 开始抽（常常是黑屏）')
  assert.ok(times[times.length - 1] < 10)
  assert.ok(times.every((time, index) => index === 0 || time > times[index - 1]))
  assert.deepEqual(planTimes(0, 6), [])
  assert.equal(planTimes(5, 999).length, 16, '最多 16 帧')
})

function makeClip() {
  const dir = mkdtempSync(join(tmpdir(), 'fw-video-'))
  const file = join(dir, 'clip.mp4')
  execFileSync('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=160x120:rate=10:duration=2', '-pix_fmt', 'yuv420p', file], { timeout: 30000 })
  return file
}

test('真抽帧：拼成一张带时间标注的胶片条', async (t) => {
  let file
  try { file = makeClip() } catch {
    t.skip('本机没有 ffmpeg，跳过真实抽帧')
    return
  }
  let sheet
  try {
    sheet = await videoFilmstrip(file, { title: '测试片', count: 4, maxEdge: 240 })
  } catch (error) {
    // ★ 缺 @ztr66/dsh-omni 是**环境没备齐**，不是产品坏了。
    //   以前它让这两条一直红，红色一多就没人看总数了 —— 该 skip 的要 skip。
    if (/dsh-omni/.test(String(error?.message || error))) {
      t.skip('本机没装 @ztr66/dsh-omni，跳过真实抽帧（装法：dsh plugin add @ztr66/dsh-omni）')
      return
    }
    throw error
  }
  assert.ok(sheet.data.length > 1000, '产出的 PNG 不该是空壳')
  assert.equal(sheet.frames, 4)
  assert.ok(Math.abs(sheet.durationSec - 2) < 0.2)
  assert.ok(sheet.width > 100 && sheet.height > 100)
  // PNG 魔数：别把别的格式当图片交出去
  assert.equal(sheet.data.subarray(1, 4).toString('ascii'), 'PNG')
})

test('不是视频就如实报错，别返回半张图', async (t) => {
  let result
  try {
    const dir = mkdtempSync(join(tmpdir(), 'fw-video-bad-'))
    const bad = join(dir, 'not-a-video.mp4')
    execFileSync('node', ['-e', "require('node:fs').writeFileSync(process.argv[1], 'hello')", bad], { timeout: 10000 })
    result = await videoFilmstrip(bad, { count: 2 })
  } catch (error) {
    assert.match(String(error.message), /读不出视频时长|一帧都没抽出来/)
    return
  }
  assert.fail('不是视频却成功了：' + JSON.stringify(result && result.frames))
})
