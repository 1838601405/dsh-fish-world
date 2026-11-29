// 视频工具的外壳：不跑真 ffmpeg，只验「鱼世界额外加的那三层」——
// 沙箱、额度、串行，以及「没装就如实说没装」。
//
// 上游 dsh-ffmpeg 的工具实现用假 loadTools 代替：这里测的不是它怎么编 ffmpeg 参数
// （那是它的单测），而是我们有没有把参数原样透传、路径有没有先过沙箱。
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import fs, { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createSandbox } from '../lib/sandbox.mjs'
import { createMediaTools, createRunner, OUTPUT_FOLDER } from '../lib/media-tools.mjs'
import { normalizeConfig } from '../lib/config.mjs'

/** 与上游 tools.js 同名同参数的最小替身：只记录调用、返回约定好的形状。 */
const PROPERTIES = {
  probe: { input: { type: 'string' } },
  cut: { input: {}, start: {}, end: {}, duration: {}, output: {}, reencode: {} },
  concat: { inputs: { type: 'array' }, output: {}, reencode: {} },
  encode: { input: {}, preset: {}, crf: {}, fps: {}, scale: {}, output: {} },
  subtitle: { input: {}, subtitle: {}, output: {} },
  gif: { input: {}, start: {}, duration: {}, fps: {}, width: {}, output: {} },
  frames: { input: {}, every: {}, times: {}, maxFrames: {}, outputDir: {}, format: {} },
  adjust: { input: {}, speed: {}, volume: {}, mute: {}, rotate: {}, output: {} },
  health: {},
}

const TOOL_NAMES = {
  probe: 'ffmpeg_probe', cut: 'ffmpeg_cut', concat: 'ffmpeg_concat', encode: 'ffmpeg_encode',
  subtitle: 'ffmpeg_subtitle', gif: 'ffmpeg_gif', frames: 'ffmpeg_frames', adjust: 'ffmpeg_adjust',
  health: 'ffmpeg_health',
}

function fakeLoader({ calls = [], onExecute = null } = {}) {
  return {
    buildFfmpegTools(config) {
      return Object.entries(TOOL_NAMES).map(([op, name]) => ({
        name,
        description: '',
        parameters: { type: 'object', properties: PROPERTIES[op] },
        async execute(args) {
          calls.push({ op, args, config })
          if (onExecute) return await onExecute(op, args)
          if (op === 'health') {
            return { ok: true, plugin: 'dsh-ffmpeg', checks: [{ name: 'ffmpeg', ok: true, version: 'ffmpeg version test' }] }
          }
          if (op === 'probe') return { ok: true, input: args.input, summary: 'mp4，10 秒' }
          if (op === 'frames') {
            return { outputDir: args.outputDir, mode: 'every', every: 1, count: 2, files: ['frame-001.png', 'frame-002.png'] }
          }
          return { output: args.output, start: 0, duration: 1 }
        },
      }))
    },
  }
}

function setup({ media = {}, loader, locate, loadCalls = [], remoteSheet, asr } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'fw-media-'))
  const sandbox = createSandbox({ home: join(home, 'home') })
  sandbox.ensureRoot()
  const worldRoot = join(home, 'workspace', '鱼的世界')
  mkdirSync(worldRoot, { recursive: true })
  const calls = []
  const mediaTools = createMediaTools({
    sandbox,
    world: { root: () => worldRoot },
    config: () => ({ media }),
    locate: locate || (() => ({ found: true, path: join(home, 'fake-dsh-ffmpeg'), version: '0.4.5' })),
    loadTools: async (dir) => {
      loadCalls.push(dir)
      return loader || fakeLoader({ calls })
    },
    logger: { warn() {} },
    home,
    ...(remoteSheet ? { remoteSheet } : {}),
    ...(asr ? { asr } : {}),
    // ★ 抽音轨注入：单测不该去拉真实网络（实测踩过：会报 I/O error 而不是跑被测逻辑）。
    grabAudio: async ({ audio }) => { fs.writeFileSync(audio, 'fake-audio'); return { ok: true } },
  })
  return { home, sandbox, tankRoot: sandbox.root(), worldRoot, calls, media: mediaTools, loadCalls }
}

function writeInput(tankRoot, name = 'source.mp4', bytes = 32) {
  const file = join(tankRoot, name)
  mkdirSync(join(file, '..'), { recursive: true })
  writeFileSync(file, Buffer.alloc(bytes, 1))
  return file
}

test('沙箱：绝对路径、盘符、.. 一律拒绝，输入与输出都过鱼箱', async () => {
  const { tankRoot, media, calls } = setup()
  writeInput(tankRoot)

  const absolute = await media.run({ op: 'probe', input: 'C:\\Windows\\win.ini' })
  assert.equal(absolute.ok, false)
  assert.match(absolute.error, /鱼箱|盘符|绝对路径/)

  const traversal = await media.run({ op: 'probe', input: '../outside.mp4' })
  assert.equal(traversal.ok, false)
  assert.match(traversal.error, /鱼箱|跳出/)

  const badOutput = await media.run({ op: 'cut', input: 'source.mp4', start: '0', duration: '1', output: 'C:/out.mp4' })
  assert.equal(badOutput.ok, false)
  assert.match(badOutput.error, /output 只能写在鱼箱里/)

  const escapingOutput = await media.run({ op: 'cut', input: 'source.mp4', start: '0', duration: '1', output: '..\\out.mp4' })
  assert.equal(escapingOutput.ok, false)
  assert.match(escapingOutput.error, /output 只能写在鱼箱里/)
  assert.equal(calls.length, 0, '路径没过沙箱就不该调用上游工具')
})

test('没给 output：统一写到 <世界>/鱼的产出，不回写输入同目录', async () => {
  const { tankRoot, worldRoot, media, calls } = setup()
  writeInput(tankRoot)

  const result = await media.run({ op: 'cut', input: 'source.mp4', start: '0', duration: '1' })
  assert.equal(result.ok, true, JSON.stringify(result))
  const expected = join(worldRoot, OUTPUT_FOLDER, 'source.cut.mp4')
  assert.equal(result.output, expected)
  assert.equal(result.op, 'cut')
  assert.equal(typeof result.durationMs, 'number')
  assert.match(result.content, /视频已处理好/)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].args.output, expected, '透传给上游的 output 也必须是这个绝对路径')
  assert.ok(existsSync(join(worldRoot, OUTPUT_FOLDER)), '产出目录要建出来')
})

test('frames：默认建 <世界>/鱼的产出/<名字>-frames；output 是 outputDir 的别名', async () => {
  const { tankRoot, worldRoot, media, calls } = setup()
  writeInput(tankRoot)

  const plain = await media.run({ op: 'frames', input: 'source.mp4', every: 2 })
  assert.equal(plain.ok, true, JSON.stringify(plain))
  assert.equal(plain.output, join(worldRoot, OUTPUT_FOLDER, 'source-frames'))
  assert.equal(plain.outputDir, plain.output)
  assert.equal(calls[0].args.outputDir, plain.output)

  const alias = await media.run({ op: 'frames', input: 'source.mp4', output: '抽帧结果' })
  assert.equal(alias.ok, true, JSON.stringify(alias))
  assert.equal(alias.output, join(tankRoot, '抽帧结果'), '模型显式给的 output 落在鱼箱里')
  assert.equal(calls[1].args.outputDir, alias.output)

  const both = await media.run({ op: 'frames', input: 'source.mp4', output: 'a', outputDir: 'b' })
  assert.equal(both.ok, false)
  assert.match(both.error, /只能给 output 或 outputDir/)
})

test('额度：输入超过 media.maxInputMB 直接拒绝，不启动任务', async () => {
  const { tankRoot, media, calls } = setup({ media: { maxInputMB: 1 } })
  writeInput(tankRoot, 'big.mp4', Math.round(1.5 * 1024 * 1024))

  const result = await media.run({ op: 'probe', input: 'big.mp4' })
  assert.equal(result.ok, false)
  assert.match(result.error, /太大/)
  assert.match(result.error, /1 MB/)
  assert.equal(calls.length, 0)
})

test('未知 op 与未知参数都拒绝（不发明语义、不接受任意 ffmpeg 参数）', async () => {
  const { tankRoot, media, calls } = setup()
  writeInput(tankRoot)

  const unknownOp = await media.run({ op: 'extract', input: 'source.mp4' })
  assert.equal(unknownOp.ok, false)
  assert.match(unknownOp.error, /不认识的视频操作/)

  const emptyOp = await media.run({})
  assert.equal(emptyOp.ok, false)
  assert.match(emptyOp.error, /不认识的视频操作/)

  const unknownArg = await media.run({ op: 'probe', input: 'source.mp4', vf: '-vf scale=1:1' })
  assert.equal(unknownArg.ok, false)
  assert.match(unknownArg.error, /不认识的参数：vf/)
  assert.equal(calls.length, 0)
})

test('未安装 dsh-ffmpeg：如实报没装，不假装成功', async () => {
  const loadCalls = []
  const { media } = setup({ locate: () => ({ found: false, path: '', version: '' }), loadCalls })

  const result = await media.run({ op: 'health' })
  assert.equal(result.ok, false)
  assert.equal(result.error, 'dsh-ffmpeg 没装，视频工具不可用')
  assert.equal(loadCalls.length, 0, '没装就不要再尝试 import')

  const status = media.status()
  assert.equal(status.installed, false)
  assert.equal(status.ok, false)
  assert.equal(status.error, 'dsh-ffmpeg 没装，视频工具不可用')
})

test('status：装了就报版本、额度、产出目录', () => {
  const { media, worldRoot } = setup()
  const status = media.status()
  assert.equal(status.ok, true)
  assert.equal(status.installed, true)
  assert.equal(status.version, '0.4.5')
  assert.equal(status.maxInputMB, 500)
  assert.equal(status.timeoutMs, 300000)
  assert.equal(status.outputDir, join(worldRoot, OUTPUT_FOLDER))
  assert.ok(status.ops.includes('probe'))
  assert.ok(status.ops.includes('health'))
  assert.equal(status.busy, false)
})

test('上游 execute 抛错：转成中文 {ok:false,error}，不把异常甩给模型', async () => {
  const calls = []
  const loader = fakeLoader({
    calls,
    onExecute: () => { throw new Error('ffmpeg 剪辑失败（退出码 1）：Invalid data found') },
  })
  const { tankRoot, media } = setup({ loader })
  writeInput(tankRoot)

  const result = await media.run({ op: 'cut', input: 'source.mp4', start: '0', duration: '1' })
  assert.equal(result.ok, false)
  assert.match(result.error, /视频 cut 没做成/)
  assert.match(result.error, /Invalid data found/)
  assert.equal(result.op, 'cut')
})

test('串行：同时只跑一个 ffmpeg 任务，第二个立刻被拒绝（选择拒绝，不排队）', async () => {
  const calls = []
  let release = null
  const loader = fakeLoader({
    calls,
    onExecute: (op) => {
      if (op !== 'cut') return null
      return new Promise((resolvePromise) => {
        release = () => resolvePromise({ output: 'ok.mp4' })
      })
    },
  })
  const { tankRoot, media } = setup({ loader })
  writeInput(tankRoot)

  const first = media.run({ op: 'cut', input: 'source.mp4', start: '0', duration: '1' })
  // 第一个任务已经进入执行（await 上游前 busy 已置位），第二个必须被拒。
  const second = await media.run({ op: 'cut', input: 'source.mp4', start: '0', duration: '1' })
  assert.equal(second.ok, false)
  assert.match(second.error, /已经有一个视频任务在跑/)
  assert.equal(media.status().busy, true)

  // 等第一个真正走到上游 execute，拿到放行钩子。
  for (let i = 0; i < 20 && typeof release !== 'function'; i += 1) {
    await new Promise((next) => setImmediate(next))
  }
  assert.equal(typeof release, 'function')
  release()
  const done = await first
  assert.equal(done.ok, true)
  assert.equal(media.status().busy, false, '跑完要解锁，不能把后面的任务永远挡在外面')
})

test('health 不需要媒体文件，跑完把自检结果带回来', async () => {
  const { media, calls } = setup()
  const result = await media.run({ op: 'health' })
  assert.equal(result.ok, true)
  assert.equal(result.op, 'health')
  assert.match(result.content, /自检/)
  assert.equal(calls[0].op, 'health')
  assert.deepEqual(calls[0].args, {}, 'health 不该收到 input 之类的东西')
})

test('ffmpeg 自检不通过时不当成功：说清是哪个可执行文件不行', async () => {
  const loader = fakeLoader({
    onExecute: (op) => (op === 'health'
      ? { ok: false, checks: [{ name: 'ffprobe', ok: false, detail: '找不到可执行文件 ffprobe' }] }
      : null),
  })
  const { media } = setup({ loader })
  const result = await media.run({ op: 'health' })
  assert.equal(result.ok, false)
  assert.match(result.error, /ffmpeg 自检没通过/)
  assert.match(result.error, /ffprobe/)
})

test('runner：argv 数组、shell:false，超时会杀进程并报中文超时', async () => {
  const captured = []
  const children = []
  const spawn = (bin, argv, options) => {
    const child = new EventEmitter()
    child.stdout = new EventEmitter()
    child.stderr = new EventEmitter()
    child.killed = false
    child.kill = () => { child.killed = true }
    captured.push({ bin, argv, options, child })
    children.push(child)
    return child
  }

  const runner = createRunner({ spawn })

  // 1) 正常跑完：argv 原样分开传，不经过 shell。
  const run = runner.run(['ffmpeg', '-version'], { timeoutMs: 1000 })
  const child = children[0]
  child.stdout.emit('data', Buffer.from('ffmpeg version test\n'))
  child.emit('close', 0, null)
  const result = await run
  assert.equal(result.exitCode, 0)
  assert.equal(result.stdout.trim(), 'ffmpeg version test')
  assert.equal(captured[0].bin, 'ffmpeg')
  assert.deepEqual(captured[0].argv, ['-version'])
  assert.equal(captured[0].options.shell, false, '绝不允许 shell:true')

  // 2) 超时：kill 被调用，Promise 以中文错误失败。
  const timed = runner.run(['ffmpeg', '-i', '慢任务.mp4'], { timeoutMs: 10 })
  await assert.rejects(timed, /秒还没跑完，已终止/)
  assert.equal(children[1].killed, true)
})

test('配置归一化：media 段有默认值，额度只许往小里调', () => {
  const cfg = normalizeConfig({
    media: { timeoutMs: 99999999, maxInputMB: 99999, outputDir: 'relative/dir', ffmpegPath: ' ffmpeg ' },
  })
  assert.equal(cfg.media.timeoutMs, 300000, '单次不能超过 5 分钟')
  assert.equal(cfg.media.maxInputMB, 500, '输入不能超过 500MB')
  assert.equal(cfg.media.outputDir, '', '相对路径不接受，退回默认产出目录')
  assert.equal(cfg.media.ffmpegPath, 'ffmpeg')
  assert.equal(cfg.media.ffprobePath, '')


  // 本地 ASR 的时长上限：登记进归一化，否则存了也不生效。
  assert.equal(normalizeConfig({}).media.asrMaxSeconds, 300, '默认只转前 300 秒')
  assert.equal(normalizeConfig({ media: { asrMaxSeconds: 120 } }).media.asrMaxSeconds, 120)
  assert.equal(normalizeConfig({ media: { asrMaxSeconds: 0 } }).media.asrMaxSeconds, 0, '0 = 全片，要放行')
  assert.equal(normalizeConfig({ media: { asrMaxSeconds: 99999 } }).media.asrMaxSeconds, 1800, '上限半小时')
  assert.equal(normalizeConfig({ media: { asrMaxSeconds: -5 } }).media.asrMaxSeconds, 0, '负数落到 0')

  const absolute = normalizeConfig({ media: { outputDir: 'X:/fish-output', timeoutMs: 60000 } })
  assert.equal(absolute.media.outputDir.replace(/\\/g, '/'), 'X:/fish-output')
  assert.equal(absolute.media.timeoutMs, 60000)

  const empty = normalizeConfig({})
  assert.equal(empty.media.timeoutMs, 300000)
  assert.equal(empty.media.maxInputMB, 500)
})

test('输入上限的判据是磁盘上的真实大小，不是模型说的数字', async () => {
  const { tankRoot, media } = setup({ media: { maxInputMB: 1 } })
  const file = writeInput(tankRoot, 'exact.mp4', 1024 * 1024)
  assert.equal(statSync(file).size, 1024 * 1024)
  const ok = await media.run({ op: 'probe', input: 'exact.mp4' })
  assert.equal(ok.ok, true, '刚好等于上限要放行')
})

test('video op=fetch：给链接直接出宫格，不碰鱼箱里的文件', async () => {
  const seen = []
  const { worldRoot, media } = setup({
    remoteSheet: async (url, options) => {
      seen.push({ url, options })
      return {
        data: Buffer.from('PNG-BYTES'),
        width: 320,
        height: 180,
        frames: 5,
        durationSec: 90,
        title: '某条视频',
        platform: 'bilibili',
        quality: 'stream',
        qualityText: 'B站远程取帧 640×360',
      }
    },
  })

  const result = await media.run({ op: 'fetch', url: 'https://www.bilibili.com/video/BV1uv411q7Mv', count: 5 })
  assert.equal(result.ok, true)
  assert.equal(result.op, 'fetch')
  assert.equal(result.frames, 5)
  assert.equal(result.quality, 'stream')
  assert.match(result.content, /B站远程取帧/)
  assert.ok(existsSync(result.output), '宫格要真的落盘')
  assert.equal(readFileSync(result.output).toString(), 'PNG-BYTES')
  assert.ok(result.output.startsWith(join(worldRoot, OUTPUT_FOLDER)), '默认落「鱼的产出」')
  assert.equal(seen.length, 1)
  assert.equal(seen[0].options.count, 5)
})

test('video op=fetch：缺 url、多带参数都明说，不去猜', async () => {
  const { media } = setup({ remoteSheet: async () => { throw new Error('不该被调用') } })
  const missing = await media.run({ op: 'fetch' })
  assert.equal(missing.ok, false)
  assert.match(missing.error, /url/)

  const extra = await media.run({ op: 'fetch', url: 'https://example.com/a.mp4', input: 'x.mp4' })
  assert.equal(extra.ok, false)
  assert.match(extra.error, /不认识的参数/)
})

test('video op=fetch：取帧失败如实报原因，不返回半个文件', async () => {
  const { media } = setup({ remoteSheet: async () => { throw new Error('B 站接口拒绝了：啥都木有') } })
  const result = await media.run({ op: 'fetch', url: 'BV1GJ411x7h7' })
  assert.equal(result.ok, false)
  assert.match(result.error, /啥都木有/)
  assert.equal(result.output, undefined)
})

test('video op=fetch：bili-whale 拉过字幕就带回带时间戳的台词', async () => {
  const remote = {
    data: Buffer.from('PNG'), width: 320, height: 180, frames: 4, durationSec: 100,
    title: '某条视频', platform: 'bilibili', quality: 'stream',
    qualityText: 'B站远程取帧 640×360', bvid: 'BV1fetchsub1',
  }
  const { home, media } = setup({ remoteSheet: async () => remote })
  // 造一份字幕缓存（格式与 bili-whale 落盘的一致）
  const subsDir = join(home, 'shots', 'subs')
  mkdirSync(subsDir, { recursive: true })
  writeFileSync(join(subsDir, 'BV1fetchsub1-ai-zh.json'), JSON.stringify({
    lang: 'zh',
    body: [
      { from: 0.5, to: 3, content: '第一句台词' },
      { from: 40, to: 45, content: '第二句台词' },
    ],
  }))

  const result = await media.run({ op: 'fetch', url: 'https://www.bilibili.com/video/BV1fetchsub1' })
  assert.equal(result.ok, true)
  assert.match(result.content, /【台词】/, '有字幕就该带时间轴')
  assert.match(result.content, /\[00:00\] 第一句台词/)
  assert.match(result.content, /\[00:40\] 第二句台词/)
  assert.match(result.transcript, /【台词】/)
})

test('video op=fetch：没有字幕就明说只有画面，不装读过', async () => {
  const { media } = setup({
    remoteSheet: async () => ({
      data: Buffer.from('PNG'), width: 320, height: 180, frames: 3, durationSec: 60,
      title: '没字幕的片', platform: 'bilibili', quality: 'stream',
      qualityText: 'B站远程取帧 640×360', bvid: 'BV1nosub1234',
    }),
  })
  const result = await media.run({ op: 'fetch', url: 'https://www.bilibili.com/video/BV1nosub1234' })
  assert.equal(result.ok, true)
  assert.match(result.content, /这次没有台词/, '缺字幕要说出来')
  assert.doesNotMatch(result.content, /【台词】/, '别给空时间轴')
})

test('video op=fetch：直链没有字幕这回事，不该乱报缺字幕', async () => {
  const { media } = setup({
    remoteSheet: async () => ({
      data: Buffer.from('PNG'), width: 320, height: 180, frames: 2, durationSec: 30,
      title: 'clip.mp4', platform: 'direct', quality: 'stream',
      qualityText: '直链远程取帧 640×360', bvid: '',
    }),
  })
  const result = await media.run({ op: 'fetch', url: 'https://example.com/clip.mp4' })
  assert.equal(result.ok, true)
  assert.doesNotMatch(result.content, /这次没有台词/, '非 B 站没有字幕概念')
  assert.doesNotMatch(result.content, /【台词】/)
})


test('video op=fetch：没字幕就自动走本地 ASR 兜底', async () => {
  const asrCalls = []
  const { media } = setup({
    remoteSheet: async () => ({
      data: Buffer.from('PNG'), width: 320, height: 180, frames: 3, durationSec: 60,
      title: '某条视频', platform: 'bilibili', quality: 'stream',
      qualityText: 'B站远程取帧 640×360', bvid: 'BV1asrfall1', audioUrl: 'https://cdn.example.com/a.m4s',
    }),
    asr: {
      status: async () => ({ found: true, python: 'python', version: '1.2.1 12.3.0', error: '' }),
      transcribe: async (input, options) => {
        asrCalls.push({ input, options })
        return {
          ok: true,
          lines: [{ from: 1, to: 3, text: '这是听出来的台词' }],
          stats: { segment_count: 1, unique_texts: 1, unique_ratio: 1 },
          usable: true,
          reason: '',
        }
      },
    },
  })

  const result = await media.run({ op: 'fetch', url: 'https://www.bilibili.com/video/BV1asrfall1' })
  assert.equal(result.ok, true)
  assert.equal(result.transcriptSource, 'asr', '没有字幕就该走 ASR')
  assert.match(result.content, /这是听出来的台词/)
  assert.match(result.content, /语音识别听出来的/, '必须标注是听来的，可能有同音字错')
  assert.equal(asrCalls.length, 1)
})

test('video op=fetch：有字幕就不启动 ASR（省钱省时间）', async () => {
  const asrCalls = []
  const { home, media } = setup({
    remoteSheet: async () => ({
      data: Buffer.from('PNG'), width: 320, height: 180, frames: 3, durationSec: 60,
      title: '某条视频', platform: 'bilibili', quality: 'stream',
      qualityText: 'B站远程取帧 640×360', bvid: 'BV1sublocal1', audioUrl: 'https://cdn.example.com/a.m4s',
    }),
    asr: {
      status: async () => ({ found: true, python: 'python', version: '', error: '' }),
      transcribe: async () => { asrCalls.push(1); return { ok: true, lines: [], usable: false } },
    },
  })
  const subsDir = join(home, 'shots', 'subs')
  mkdirSync(subsDir, { recursive: true })
  writeFileSync(join(subsDir, 'BV1sublocal1-ai-zh.json'), JSON.stringify({
    lang: 'zh', body: [{ from: 0.5, to: 3, content: '官方字幕这句' }],
  }))

  const result = await media.run({ op: 'fetch', url: 'https://www.bilibili.com/video/BV1sublocal1' })
  assert.equal(result.transcriptSource, 'subtitle')
  assert.match(result.content, /官方字幕这句/)
  assert.equal(asrCalls.length, 0, '有字幕就不该再花几十秒转写')
})

test('video op=fetch：ASR 判为幻觉时不给台词，如实说明', async () => {
  const { media } = setup({
    remoteSheet: async () => ({
      data: Buffer.from('PNG'), width: 320, height: 180, frames: 3, durationSec: 60,
      title: '某条视频', platform: 'bilibili', quality: 'stream',
      qualityText: 'B站远程取帧 640×360', bvid: 'BV1asrhallu1', audioUrl: 'https://cdn.example.com/a.m4s',
    }),
    asr: {
      status: async () => ({ found: true, python: 'python', version: '', error: '' }),
      transcribe: async () => ({ ok: true, lines: [], usable: false, reason: '疑似幻觉：整段都是模板句（字幕by某某）' }),
    },
  })

  const result = await media.run({ op: 'fetch', url: 'https://www.bilibili.com/video/BV1asrhallu1' })
  assert.equal(result.ok, true)
  assert.equal(result.transcriptSource, '', '幻觉不能当台词')
  assert.match(result.content, /本地转写也没成：疑似幻觉/)
  assert.doesNotMatch(result.content, /【台词】/)
})

test('video op=fetch：本机没有 ASR 能力时，明说缺什么', async () => {
  const { media } = setup({
    remoteSheet: async () => ({
      data: Buffer.from('PNG'), width: 320, height: 180, frames: 3, durationSec: 60,
      title: '某条视频', platform: 'bilibili', quality: 'stream',
      qualityText: 'B站远程取帧 640×360', bvid: 'BV1noasr123', audioUrl: 'https://cdn.example.com/a.m4s',
    }),
    asr: {
      status: async () => ({ found: false, python: 'python', version: '', error: '本机 python 里没有 faster-whisper（装法：python -m pip install faster-whisper av>19）' }),
      transcribe: async () => { throw new Error('不该被调用') },
    },
  })

  const result = await media.run({ op: 'fetch', url: 'https://www.bilibili.com/video/BV1noasr123' })
  assert.equal(result.ok, true, '取帧是成功的，缺 ASR 不算整体失败')
  assert.match(result.content, /faster-whisper/, '要说清楚缺什么、怎么装')
})

test('video op=fetch：asr=false 时明确不转写', async () => {
  const asrCalls = []
  const { media } = setup({
    remoteSheet: async () => ({
      data: Buffer.from('PNG'), width: 320, height: 180, frames: 3, durationSec: 60,
      title: '某条视频', platform: 'bilibili', quality: 'stream',
      qualityText: 'B站远程取帧 640×360', bvid: 'BV1asroff11', audioUrl: 'https://cdn.example.com/a.m4s',
    }),
    asr: {
      status: async () => ({ found: true, python: 'python', version: '', error: '' }),
      transcribe: async () => { asrCalls.push(1); return { ok: true, lines: [], usable: false } },
    },
  })

  const result = await media.run({ op: 'fetch', url: 'https://www.bilibili.com/video/BV1asroff11', asr: false })
  assert.equal(result.ok, true, 'asr 该被白名单认，不能报「不认识的参数」')
  assert.equal(asrCalls.length, 0)
  assert.match(result.content, /这次没有台词/)
})

test('video op=fetch 也占单任务锁，两个远程任务不会叠着跑', async () => {
  let release
  const gate = new Promise((resolve) => { release = resolve })
  const { media } = setup({
    remoteSheet: async () => {
      await gate
      return { data: Buffer.from('PNG'), width: 10, height: 10, frames: 1, durationSec: 5, title: 't', platform: 'direct', quality: 'stream', qualityText: '直链远程取帧 10×10' }
    },
  })
  const first = media.run({ op: 'fetch', url: 'https://example.com/a.mp4' })
  const second = await media.run({ op: 'fetch', url: 'https://example.com/b.mp4' })
  assert.equal(second.ok, false)
  assert.match(second.error, /已经有一个视频任务/)
  release()
  assert.equal((await first).ok, true)
})
