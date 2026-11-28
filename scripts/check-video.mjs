#!/usr/bin/env node
// 看视频这条线的端到端自检：改坏了能一键发现。
//
// ── 为什么要有这个 ──
// 这轮所有实测原先都是临时脚本，跑完就删了。下次改了取点/台词/ASR，
// **没有任何判据会红** —— 只能靠人记得去手动跑一遍。这就是缺一条可复跑的判据。
//
// ── 默认不联网 ──
// 不给 `--live` 时只验**离线可验的部分**（模块能加载、纯函数判据、面板接线），
// 否则 CI、没网的机器、B 站抽风都会变成假红 —— 那不是判据，是碰运气。
//
// ── 用法 ──
//   node scripts/check-video.mjs                    # 离线（快，几秒）
//   node scripts/check-video.mjs --live BV1GNxz6YE1B  # 真跑一条 B 站视频（要网 + ffmpeg）
//   node scripts/check-video.mjs --live BV1xxx --no-asr  # 顺便验「关掉 ASR」不启动转写
//
// 退出码：0 = 通过；1 = 有判据没通过；2 = 环境不满足（缺 ffmpeg 等，不算红）
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))

const args = process.argv.slice(2)
const live = args.includes('--live')
const liveBv = (() => {
  const index = args.indexOf('--live')
  if (index < 0) return ''
  const next = args[index + 1]
  return next && !next.startsWith('--') ? next : ''
})()
const noAsr = args.includes('--no-asr')

const results = []
function check(label, fn) {
  try {
    const detail = fn()
    // ★ 兜住误用：async 函数塞进同步 check 会得到一个 Promise，断言在它里面永远不被捕获，
    //   结果就是「显示 OK 但什么都没验」——实测踩过一次。这里直接判失败。
    if (detail && typeof detail.then === 'function') {
      throw new Error('这条是 async 的，要用 checkAsync（否则断言不会被捕获，会假绿）')
    }
    results.push({ label, ok: true, detail })
    console.log('  OK   ' + label + (detail ? '  (' + detail + ')' : ''))
  } catch (error) {
    results.push({ label, ok: false, detail: String(error?.message || error) })
    console.log('  FAIL ' + label + '  → ' + String(error?.message || error))
  }
}
async function checkAsync(label, fn) {
  try {
    const detail = await fn()
    results.push({ label, ok: true, detail })
    console.log('  OK   ' + label + (detail ? '  (' + detail + ')' : ''))
  } catch (error) {
    results.push({ label, ok: false, detail: String(error?.message || error) })
    console.log('  FAIL ' + label + '  → ' + String(error?.message || error))
  }
}
function assert(condition, message) {
  if (!condition) throw new Error(message)
}

// ── ① 模块能加载（改坏语法 / 断链会在这里红）──
console.log('\n[1/4] 模块与接线')
let mediaTools, keyshot, subtitles, asrLocal
await checkAsync('media-tools 能加载', async () => {
  mediaTools = await import(new URL('../lib/media-tools.mjs', import.meta.url).href)
  assert(Array.isArray(mediaTools.VIDEO_OPS), '没导出 VIDEO_OPS')
  assert(mediaTools.VIDEO_OPS.includes('fetch'), 'op=fetch 不见了')
  return mediaTools.VIDEO_OPS.length + ' 个 op'
})
await checkAsync('keyshot 能加载', async () => {
  keyshot = await import(new URL('../lib/keyshot.mjs', import.meta.url).href)
  assert(typeof keyshot.chooseTimes === 'function', '缺 chooseTimes')
  return '阈值 ' + keyshot.SCENE_THRESHOLD
})
await checkAsync('subtitles 能加载', async () => {
  subtitles = await import(new URL('../lib/subtitles.mjs', import.meta.url).href)
  assert(typeof subtitles.buildTranscript === 'function', '缺 buildTranscript')
})
await checkAsync('asr-local 能加载', async () => {
  asrLocal = await import(new URL('../lib/asr-local.mjs', import.meta.url).href)
  assert(typeof asrLocal.judgeTranscription === 'function', '缺 judgeTranscription')
})

check('转写脚本在位', () => {
  const script = join(ROOT, 'lib', 'asr-transcribe.py')
  assert(existsSync(script), '缺 lib/asr-transcribe.py（包没装全？）')
  return 'asr-transcribe.py'
})

// ── ② 取点策略：三条退回路径都得照样出满帧 ──
console.log('\n[2/4] 取点策略')
check('切点够密走 cuts', () => {
  const got = keyshot.chooseTimes({ durationSec: 387, count: 6, cuts: [47, 62, 73, 108, 124, 130] })
  assert(got.strategy === 'cuts', '应该走 cuts，实际 ' + got.strategy)
  assert(got.times.length === 6, '帧数不对：' + got.times.length)
  return '末帧 ' + got.times[5].toFixed(0) + 's'
})
check('0 切点退回 uniform 且仍出满帧', () => {
  const got = keyshot.chooseTimes({ durationSec: 106, count: 6, cuts: [] })
  assert(got.strategy === 'uniform', '该退回 uniform')
  assert(got.times.length === 6, '★ 退回时丢了帧：' + got.times.length)
  return '6 帧'
})
check('切点太少也退回', () => {
  const got = keyshot.chooseTimes({ durationSec: 387, count: 6, cuts: [10, 20] })
  assert(got.strategy === 'uniform', '该退回 uniform')
  assert(got.times.length === 6)
})
check('切点挤在前段时末帧仍覆盖片尾', () => {
  const got = keyshot.planTimesByCuts(387, 6, [10, 20, 30, 40, 50, 60])
  assert(got[got.length - 1] > 387 * 0.8, '末帧只到 ' + got[got.length - 1].toFixed(0) + 's')
  return '末帧 ' + got[got.length - 1].toFixed(0) + 's'
})

// ── ③ ASR 判据：实测样本必须仍判对 ──
console.log('\n[3/4] ASR 幻觉判据')
check('模板句拦下', () => {
  const got = asrLocal.judgeTranscription(
    { segment_count: 1, unique_texts: 1 },
    [{ text: '字幕by索兰娅', no_speech_prob: 0.6 }],
  )
  assert(got.usable === false, '模板句没拦住')
  return got.reason
})
check('真人声放行（no_speech 高也要放）', () => {
  const segments = Array.from({ length: 7 }, (_, i) => ({ text: '第' + i + '句', no_speech_prob: 0.596 }))
  const got = asrLocal.judgeTranscription({ segment_count: 7, unique_texts: 7 }, segments)
  assert(got.usable === true, '真人声被误杀：' + got.reason)
})
check('同句刷屏拦下', () => {
  const segments = Array.from({ length: 8 }, () => ({ text: '同一句', no_speech_prob: 0.5 }))
  const got = asrLocal.judgeTranscription({ segment_count: 8, unique_texts: 1 }, segments)
  assert(got.usable === false, '刷屏没拦住')
  return got.reason
})

// ── ④ 面板接线（README 说要「看得见、点到」）──
console.log('\n[4/4] 面板接线')
check('面板有目标点名的三项', () => {
  const panel = readFileSync(join(ROOT, 'ui', 'panel.js'), 'utf8')
  // 目标点名的就是这三个：转写秒数 / 切点阈值 / 帧数。
  for (const key of ["'asrMaxSeconds'", "'sceneThreshold'", "'frameCount'"]) {
    assert(panel.includes(key), '面板缺控件 ' + key + '（这是目标点名要可调的）')
  }
  return '3 项'
})
check('面板另有额度类两项', () => {
  const panel = readFileSync(join(ROOT, 'ui', 'panel.js'), 'utf8')
  for (const key of ["'timeoutMs'", "'maxInputMB'"]) {
    assert(panel.includes(key), '面板缺控件 ' + key)
  }
  return '2 项'
})
await checkAsync('帧数/阈值真的进了链路（不是只存起来）', async () => {
  const { measureCuts } = await import(new URL('../lib/keyshot.mjs', import.meta.url).href)
  let captured = null
  await measureCuts({
    streamUrl: 'https://example.com/v.m4s',
    threshold: 0.35,
    runner: { run: async (argv) => { captured = argv; return { exitCode: 0, stderr: '' } } },
  })
  const vf = captured ? String(captured[captured.indexOf('-vf') + 1]) : ''
  assert(vf.includes('gt(scene,0.35)'), '阈值没进 -vf：' + vf)
})
check('切页会加载 media', () => {
  const panel = readFileSync(join(ROOT, 'ui', 'panel.js'), 'utf8')
  assert(panel.includes('loadMedia(), loadPlatforms()'), '切到平台页不加载 media')
})

// ── ⑤ 真跑一条（要 --live）──
if (live) {
  console.log('\n[额外] 真跑一条 B 站视频')
  if (!liveBv) {
    console.log('  SKIP  --live 后面要跟一个 BV 号')
  } else {
    const root = mkdtempSync(join(tmpdir(), 'fw-check-video-'))
    const { createSandbox } = await import(new URL('../lib/sandbox.mjs', import.meta.url).href)
    const sandbox = createSandbox({ home: join(root, 'home') })
    sandbox.ensureRoot()
    const media = mediaTools.createMediaTools({
      sandbox,
      world: { root: () => join(root, '鱼的世界') },
      config: () => ({ media: { asrMaxSeconds: 45 } }),
      logger: null,
    })
    await checkAsync('取帧 + 台词 + 落盘', async () => {
      const result = await media.run({
        op: 'fetch',
        url: 'https://www.bilibili.com/video/' + liveBv,
        count: 3,
        ...(noAsr ? { asr: false } : {}),
      })
      assert(result.ok === true, '取帧失败：' + (result.error || ''))
      assert(existsSync(result.output), '宫格没落盘')
      assert(result.frames >= 1, '一帧都没有')
      const size = readFileSync(result.output).length
      assert(size > 5000, '宫格是空壳（' + size + ' 字节）')
      const hasTranscript = typeof result.transcript === 'string' && result.transcript.length > 0
      if (noAsr) {
        assert(!hasTranscript, '--no-asr 却带了台词')
        return result.frames + ' 帧 / ' + Math.round(size / 1024) + 'KB / 无台词（按 --no-asr）'
      }
      return result.frames + ' 帧 / ' + Math.round(size / 1024) + 'KB / ' +
        (hasTranscript ? '台词 ' + result.transcriptSource : '没有台词（已如实说明）')
    })
    rmSync(root, { recursive: true, force: true })
  }
}

// ── 汇总 ──
const failed = results.filter((item) => !item.ok)
console.log('\n' + '-'.repeat(50))
console.log(`共 ${results.length} 条，通过 ${results.length - failed.length}，失败 ${failed.length}`)
if (failed.length) {
  console.log('\n没通过的：')
  for (const item of failed) console.log('  - ' + item.label + '：' + item.detail)
  process.exitCode = 1
} else {
  console.log('看视频这条线是通的')
}
