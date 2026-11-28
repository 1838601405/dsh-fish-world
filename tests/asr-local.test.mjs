// 本地 ASR 兜底：判定、定位、转写、失败要说清楚。
// ★ 全部用替身：不真起 python、不碰真音频。真链路另有人工实测记录。
//
// ★★ 这里每条判据的期望值都来自**本机真实转写数据**（2026-11-27 实测）：
//   真人声 21 段 / 21 种文本 / avg_no_speech 0.364
//   纯 BGM  1 段 / 「字幕by索兰娅」/ no_speech 0.642
//   纯静音  0 段
//   抄来的「no_speech ≥ 0.4 就是幻觉」在本机不成立（真人声 13 段卡在 0.574），
//   所以判据钉在段数与文本多样性上 —— 下面的用例就是那三条真数据。
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { createLocalAsr, judgeTranscription, DEFAULT_MAX_SECONDS } from '../lib/asr-local.mjs'

// 真实脚本路径：下面这几个用例要验的是转写逻辑，不是「脚本缺失」那条分支。
const REAL_SCRIPT = fileURLToPath(new URL('../lib/asr-transcribe.py', import.meta.url))

// ── 判定（纯函数，最有价值的那部分）──

test('判定：真人声可用（21 段 21 种文本，avg_no_speech 0.364）', () => {
  const segments = Array.from({ length: 21 }, (_, i) => ({ text: '第' + i + '句台词', no_speech_prob: i < 13 ? 0.574 : 0.023 }))
  const got = judgeTranscription({ segment_count: 21, text_count: 21, unique_texts: 21, unique_ratio: 1, avg_no_speech: 0.364 }, segments)
  assert.equal(got.usable, true, '真人声不能因为 no_speech 0.574 被误杀')
})

test('判定：模板句判为幻觉（纯 BGM 那条的真数据）', () => {
  const got = judgeTranscription(
    { segment_count: 1, text_count: 1, unique_texts: 1, unique_ratio: 1, avg_no_speech: 0.642 },
    [{ text: '字幕by索兰娅', no_speech_prob: 0.642 }],
  )
  assert.equal(got.usable, false)
  assert.match(got.reason, /模板句/)
})

test('判定：0 段就是没听到人声', () => {
  const got = judgeTranscription({ segment_count: 0, text_count: 0, unique_texts: 0, unique_ratio: 0, avg_no_speech: 0 }, [])
  assert.equal(got.usable, false)
  assert.match(got.reason, /没听到人声/)
})

test('判定：同一句刷屏判为幻觉（唯一比低）', () => {
  const segments = Array.from({ length: 8 }, () => ({ text: '啊啊啊', no_speech_prob: 0.7 }))
  const got = judgeTranscription({ segment_count: 8, text_count: 8, unique_texts: 1, unique_ratio: 0.125 }, segments)
  assert.equal(got.usable, false)
  assert.match(got.reason, /唯一比/)
})

test('判定：段数少但句子正常，仍算可用（宁放不杀）', () => {
  const got = judgeTranscription(
    { segment_count: 2, text_count: 2, unique_texts: 2, unique_ratio: 1 },
    [{ text: '第一句', no_speech_prob: 0.5 }, { text: '第二句', no_speech_prob: 0.5 }],
  )
  assert.equal(got.usable, true, '两段不同的话就是有人说话，别因为段数少就毙掉')
})

test('判定：只有部分段是模板句，不算整段幻觉', () => {
  const segments = [
    { text: '字幕by某某', no_speech_prob: 0.5 },
    { text: '这是真的台词', no_speech_prob: 0.5 },
    { text: '另一句真台词', no_speech_prob: 0.5 },
  ]
  const got = judgeTranscription({ segment_count: 3, text_count: 3, unique_texts: 3, unique_ratio: 1 }, segments)
  assert.equal(got.usable, true, '混着真台词时不该整段丢掉')
})

// ── 转写（子进程用替身）──

function fakeRunner({ python = true, result = null, exitCode = 0, stderr = '' } = {}) {
  const calls = []
  return {
    calls,
    run: async (argv) => {
      calls.push(argv)
      if (argv.includes('-c')) {
        return python
          ? { exitCode: 0, stdout: '1.2.1 12.3.0', stderr: '' }
          : { exitCode: 1, stdout: '', stderr: 'ModuleNotFoundError: No module named faster_whisper' }
      }
      // 脚本那一次：把 result 写到 --out 指的位置
      const outIndex = argv.indexOf('--out')
      if (outIndex > 0 && result) writeFileSync(argv[outIndex + 1], JSON.stringify(result), 'utf8')
      return { exitCode, stdout: '', stderr }
    },
  }
}

const humanResult = {
  ok: true,
  model: 'small',
  language: 'zh',
  segments: Array.from({ length: 21 }, (_, i) => ({ start: i * 3, end: i * 3 + 2.5, text: '第' + i + '句台词', no_speech_prob: 0.5 })),
  stats: { segment_count: 21, text_count: 21, unique_texts: 21, unique_ratio: 1, avg_no_speech: 0.364, max_no_speech: 0.574 },
  timing: { load_sec: 5, asr_sec: 20 },
}

test('转写：可用时给带时间戳的台词', async () => {
  const runner = fakeRunner({ result: humanResult })
  const asr = createLocalAsr({ runner, scriptPath: REAL_SCRIPT })
  const dir = mkdtempSync(join(tmpdir(), 'fw-asr-test-'))
  const audio = join(dir, 'a.m4a')
  writeFileSync(audio, 'x')

  const got = await asr.transcribe(audio)
  assert.equal(got.ok, true)
  assert.equal(got.usable, true)
  assert.equal(got.lines.length, 21)
  assert.equal(got.lines[0].from, 0)
  assert.equal(got.lines[1].text, '第1句台词')
  assert.equal(got.stats.unique_ratio, 1)
})

test('转写：判为幻觉时不给台词，但如实说原因', async () => {
  const runner = fakeRunner({
    result: {
      ok: true, segments: [{ start: 1.33, end: 2.33, text: '字幕by索兰娅', no_speech_prob: 0.642 }],
      stats: { segment_count: 1, text_count: 1, unique_texts: 1, unique_ratio: 1, avg_no_speech: 0.642, max_no_speech: 0.642 },
      timing: { load_sec: 4, asr_sec: 5 },
    },
  })
  const asr = createLocalAsr({ runner, scriptPath: REAL_SCRIPT })
  const dir = mkdtempSync(join(tmpdir(), 'fw-asr-bgm-'))
  const audio = join(dir, 'a.m4a')
  writeFileSync(audio, 'x')

  const got = await asr.transcribe(audio)
  assert.equal(got.ok, true)
  assert.equal(got.usable, false)
  assert.deepEqual(got.lines, [], '幻觉不能当台词交出去')
  assert.match(got.reason, /模板句/)
})

test('转写：没有 faster-whisper 就说清楚怎么装', async () => {
  const runner = fakeRunner({ python: false })
  const asr = createLocalAsr({ runner })
  const info = await asr.status()
  assert.equal(info.found, false)
  assert.match(info.error, /faster-whisper/)
  assert.match(info.error, /pip install/)
})

test('转写：找不到 python 与「模块没装」要分开说', async () => {
  const runner = {
    run: async () => { const error = new Error('启动 python 失败：spawn python ENOENT'); error.code = 'ENOENT'; throw error },
  }
  const asr = createLocalAsr({ runner })
  const info = await asr.status()
  assert.equal(info.found, false)
  assert.match(info.error, /Python/i)
})

test('转写：脚本没产出结果时，报退出码或 stderr 尾部', async () => {
  const runner = fakeRunner({ result: null, exitCode: 3, stderr: 'Traceback...\n转写失败：音频坏了' })
  const asr = createLocalAsr({ runner, scriptPath: REAL_SCRIPT })
  const dir = mkdtempSync(join(tmpdir(), 'fw-asr-fail-'))
  const audio = join(dir, 'a.m4a')
  writeFileSync(audio, 'x')

  const got = await asr.transcribe(audio)
  assert.equal(got.ok, false)
  assert.match(got.error, /没产出结果/)
  assert.match(got.error, /音频坏了/, '要把 stderr 最后一行带给调用方')
})

test('转写：脚本自己报 ok:false 时原样转达', async () => {
  const runner = fakeRunner({ result: { ok: false, error: 'faster_whisper 没装：xxx', segments: [] } })
  const asr = createLocalAsr({ runner, scriptPath: REAL_SCRIPT })
  const dir = mkdtempSync(join(tmpdir(), 'fw-asr-fail2-'))
  const audio = join(dir, 'a.m4a')
  writeFileSync(audio, 'x')

  const got = await asr.transcribe(audio)
  assert.equal(got.ok, false)
  assert.match(got.error, /faster_whisper 没装/)
})

test('转写：默认只转前 300 秒，并且把上限传给脚本', async () => {
  assert.equal(DEFAULT_MAX_SECONDS, 300)
  const runner = fakeRunner({ result: humanResult })
  const asr = createLocalAsr({ runner, scriptPath: REAL_SCRIPT })
  const dir = mkdtempSync(join(tmpdir(), 'fw-asr-sec-'))
  const audio = join(dir, 'a.m4a')
  writeFileSync(audio, 'x')
  await asr.transcribe(audio)

  const scriptCall = runner.calls.find((argv) => argv.includes('--audio'))
  assert.ok(scriptCall.includes('--max-seconds'))
  assert.equal(scriptCall[scriptCall.indexOf('--max-seconds') + 1], '300')
})

test('转写：音频不在就明说，不去起进程', async () => {
  const runner = fakeRunner({ result: humanResult })
  const asr = createLocalAsr({ runner, scriptPath: REAL_SCRIPT })
  const got = await asr.transcribe('C:/definitely/not/here.m4a')
  assert.equal(got.ok, false)
  assert.match(got.error, /音频文件不在/)
})
