// 远程取帧（action=video, op=fetch）：解析、选流、两条取帧路径、兜底与错误。
//
// 全部用替身：不碰真网络、不碰真 ffmpeg、不碰真 sharp。
// ★ 真链路（B 站 → 480p 远程 seek → 宫格）在本机人工验过：
//   BV1uv411q7Mv 六帧 852×480、5.4 秒出图；这里只锁「哪条路、参数对不对、失败怎么说」。
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { absoluteMediaUrl, parseVideoLink, pickVideoStream, videoSheetFromRemote } from '../lib/media-url.mjs'

const SPRITE_BYTES = Buffer.alloc(64)

function jsonResponse(body) {
  return {
    ok: true,
    status: 200,
    headers: { get: () => null },
    url: '',
    json: async () => body,
    arrayBuffer: async () => Buffer.from(body),
    body: { cancel: async () => {} },
  }
}

function bufferResponse(buffer, url = '') {
  return {
    ok: true,
    status: 200,
    headers: { get: () => null },
    url,
    json: async () => { throw new Error('不是 JSON') },
    arrayBuffer: async () => buffer,
    body: { cancel: async () => {} },
  }
}

/** 假 sharp：雪碧图与单帧给不同尺寸（靠字节数区分，SPRITE_BYTES 是那张拼图）。 */
function fakeSharp() {
  return (buffer) => {
    const sprite = buffer.length === SPRITE_BYTES.length
    return {
      async metadata() {
        return sprite ? { width: 1600, height: 900, format: 'jpeg' } : { width: 640, height: 360, format: 'jpeg' }
      },
      extract() {
        return { png() { return { toBuffer: async () => Buffer.from('tile') } } }
      },
    }
  }
}

function fakeSheet() {
  return async (sharp, spec) => ({
    data: Buffer.from('sheet'),
    width: 100,
    height: 100,
    tiles: spec.tiles.length,
    header: spec.header,
    tileWidth: spec.tiles[0]?.width || 0,
  })
}

/** 抽帧用的 runner 替身：ffprobe 那次回 stdout，ffmpeg 那次按 argv 最后一项写文件。 */
function frameRunner({ exitCode = 0, stdout = '' } = {}) {
  const calls = []
  return {
    calls,
    run: async (argv) => {
      calls.push(argv)
      // ffprobe 那次永远成功（解析出片长），免得失败用例卡在读时长上
      if (argv.includes('-show_entries')) return { exitCode: 0, stdout: stdout || '42.5\r\n', stderr: '', durationMs: 1 }
      // ★ 只在「真的会产出文件」的那次调用里写 —— 切点量测那次最后一项是 `-`（输出到 null），
      //   旧写法会往当前目录写一个名叫 `-` 的文件，把仓库根弄脏（实测踩过）。
      const target = argv[argv.length - 1]
      if (exitCode === 0 && target && target !== '-' && /\.(jpg|png|txt)$/i.test(target)) {
        writeFileSync(target, Buffer.from('fake-frame'))
      }
      return { exitCode, stdout: '', stderr: exitCode === 0 ? '' : 'boom: 取不到', durationMs: 1 }
    },
  }
}

function biliView({ title = '测试片', duration = 120, pages = null, code = 0, message = '' } = {}) {
  return {
    code,
    message,
    data: {
      title,
      duration,
      pages: pages || [{ cid: 999, duration, part: '' }],
    },
  }
}

function biliPlay(url = 'https://cdn.example.com/v.m4s') {
  return { code: 0, message: '', data: { dash: { video: [{ height: 480, codecs: 'avc1.64001F', baseUrl: url }] } } }
}

test('解析：B 站长链 / 短链 / 裸 BV / 直链，以及该拒的', () => {
  assert.deepEqual(parseVideoLink('https://www.bilibili.com/video/BV1uv411q7Mv?spm_id_from=333'), { ok: true, kind: 'bilibili', bvid: 'BV1uv411q7Mv', page: 1 })
  assert.deepEqual(parseVideoLink('https://www.bilibili.com/video/BV1uv411q7Mv?p=3'), { ok: true, kind: 'bilibili', bvid: 'BV1uv411q7Mv', page: 3 })
  assert.deepEqual(parseVideoLink('BV1GJ411x7h7'), { ok: true, kind: 'bilibili', bvid: 'BV1GJ411x7h7', page: 1 })
  assert.equal(parseVideoLink('https://b23.tv/abc').kind, 'bili-short')
  assert.deepEqual(parseVideoLink('https://example.com/a.mp4'), { ok: true, kind: 'direct', url: 'https://example.com/a.mp4' })

  // 安全：http 不收、本机/内网不收、奇怪协议不收
  assert.match(parseVideoLink('http://example.com/a.mp4').error, /https/)
  assert.match(parseVideoLink('http://127.0.0.1:8080/a.mp4').error, /本机/)
  assert.match(parseVideoLink('http://192.168.1.5/a.mp4').error, /内网/)
  assert.match(parseVideoLink('ftp://example.com/a.mp4').error, /http\(s\)/)
  assert.match(parseVideoLink('').error, /没给链接/)

  // 认不出的 B 站页面要明说，别当成直链去 ffprobe
  assert.match(parseVideoLink('https://www.bilibili.com/bangumi/play/ep1').error, /番剧/)
})

test('解析：协议相对的图床地址补成 https', () => {
  assert.equal(absoluteMediaUrl('//i0.hdslb.com/bfs/videoshot/1.jpg'), 'https://i0.hdslb.com/bfs/videoshot/1.jpg')
  assert.equal(absoluteMediaUrl('https://i0.hdslb.com/x.jpg'), 'https://i0.hdslb.com/x.jpg')
  assert.equal(absoluteMediaUrl(''), '')
})

test('选流：高的优先，同高优先 avc', () => {
  const picked = pickVideoStream({
    video: [
      { height: 360, codecs: 'avc1', baseUrl: 'a' },
      { height: 480, codecs: 'hev1', baseUrl: 'b' },
      { height: 480, codecs: 'avc1', baseUrl: 'c' },
    ],
  })
  assert.deepEqual(picked, { url: 'c', height: 480, codecs: 'avc1' })
  assert.equal(pickVideoStream({}), null)
  assert.equal(pickVideoStream({ video: [{ height: 480, codecs: 'avc1' }] }), null, '没有地址就不算一条流')
})

test('B 站：远程 seek 取帧，每帧一次 ffmpeg，时间点避开片头片尾', async () => {
  const runner = frameRunner()
  const requests = []
  const fetchImpl = async (url) => {
    requests.push(url)
    if (url.includes('/x/web-interface/view')) return jsonResponse(biliView({ title: '片子', duration: 120 }))
    if (url.includes('/x/player/playurl')) return jsonResponse(biliPlay())
    throw new Error('不该再请求：' + url)
  }

  const sheet = await videoSheetFromRemote('https://www.bilibili.com/video/BV1uv411q7Mv', {
    runner,
    fetchImpl,
    sharpLoader: fakeSharp,
    buildSheet: fakeSheet(),
    count: 4,
    logger: { info() {}, warn() {} },
  })

  assert.equal(sheet.frames, 4)
  assert.equal(sheet.quality, 'stream')
  assert.equal(sheet.durationSec, 120)
  assert.equal(sheet.platform, 'bilibili')
  assert.match(sheet.qualityText, /远程取帧 640×360/)
  assert.equal(requests.length, 2, '只该问 view + playurl 两下')
  // ★ 语义变了（2026-11-28）：加了切点量测，所以调用数不再是「帧数」而是「帧数 + 1 次量测」。
  //   这条按仓库规矩同批改断言，并且在这里写清楚为什么 —— 不是为了让测试变绿。
  const frameCalls = runner.calls.filter((argv) => argv.includes('-ss'))
  const sceneCalls = runner.calls.filter((argv) => argv.some((arg) => String(arg).includes('gt(scene')))
  assert.equal(frameCalls.length, 4, '四帧就是四次取帧')
  assert.equal(sceneCalls.length, 1, '外加一次切点量测')

  const times = frameCalls.map((argv) => Number(argv[argv.indexOf('-ss') + 1]))
  assert.ok(times[0] > 0 && times[times.length - 1] < 120, '别从 0 开始、别贴着片尾')
  assert.deepEqual(times, times.slice().sort((a, b) => a - b), '时间点要递增')
  assert.ok(frameCalls.every((argv) => String(argv[argv.indexOf('-headers') + 1]).includes('Referer: https://www.bilibili.com/')))
})

test('B 站：DASH 取帧失败就退雪碧图，并如实标成预览图', async () => {
  const runner = frameRunner({ exitCode: 1 })
  const fetchImpl = async (url) => {
    if (url.includes('/x/web-interface/view')) return jsonResponse(biliView({ duration: 60 }))
    if (url.includes('/x/player/playurl')) return jsonResponse(biliPlay())
    if (url.includes('/x/player/videoshot')) {
      return jsonResponse({ code: 0, data: { image: ['//i0.hdslb.com/sprite.jpg'], img_x_len: 10, img_y_len: 10, img_x_size: 160, img_y_size: 90, index: [0, 10, 20, 30, 40, 50] } })
    }
    if (url === 'https://i0.hdslb.com/sprite.jpg') return bufferResponse(SPRITE_BYTES)
    throw new Error('不该再请求：' + url)
  }

  const sheet = await videoSheetFromRemote('BV1GJ411x7h7', {
    runner,
    fetchImpl,
    sharpLoader: fakeSharp,
    buildSheet: fakeSheet(),
    count: 3,
    logger: { info() {}, warn() {} },
  })

  assert.equal(sheet.quality, 'sprite')
  assert.equal(sheet.frames, 3)
  assert.match(sheet.qualityText, /雪碧图预览 160×90/)
})

test('直链：ffprobe 读时长 → 抽帧；取不到就报错，不瞎找雪碧图', async () => {
  const runner = frameRunner({ stdout: '42.5\r\n' })
  const fetchImpl = async () => { throw new Error('直链不该打 B 站接口') }
  const sheet = await videoSheetFromRemote('https://example.com/clip.mp4', {
    runner,
    fetchImpl,
    sharpLoader: fakeSharp,
    buildSheet: fakeSheet(),
    count: 2,
    logger: { info() {}, warn() {} },
  })
  assert.equal(sheet.durationSec, 42.5)
  assert.equal(sheet.platform, 'direct')
  assert.equal(sheet.quality, 'stream')

  const failing = frameRunner({ exitCode: 1 })
  await assert.rejects(
    () => videoSheetFromRemote('https://example.com/clip.mp4', {
      runner: failing,
      fetchImpl,
      sharpLoader: fakeSharp,
      buildSheet: fakeSheet(),
      count: 2,
    }),
    /第 [0-9.]+s 那一帧没取到/,
  )
})

test('B 站接口拒绝时，把它的原话带给模型', async () => {
  const fetchImpl = async () => jsonResponse({ code: -404, message: '啥都木有', data: null })
  await assert.rejects(
    () => videoSheetFromRemote('BV1GJ411x7h7', {
      runner: frameRunner(),
      fetchImpl,
      sharpLoader: fakeSharp,
      buildSheet: fakeSheet(),
      count: 2,
    }),
    /B 站接口拒绝了：啥都木有/,
  )
})

test('短链：跟一次重定向拿到 BV 再取帧', async () => {
  const runner = frameRunner()
  const fetchImpl = async (url) => {
    if (url === 'https://b23.tv/abc') return { ...jsonResponse(null), url: 'https://www.bilibili.com/video/BV1uv411q7Mv?p=1' }
    if (url.includes('/x/web-interface/view')) return jsonResponse(biliView({ duration: 30 }))
    if (url.includes('/x/player/playurl')) return jsonResponse(biliPlay())
    throw new Error('不该再请求：' + url)
  }
  const sheet = await videoSheetFromRemote('https://b23.tv/abc', {
    runner,
    fetchImpl,
    sharpLoader: fakeSharp,
    buildSheet: fakeSheet(),
    count: 2,
    logger: { info() {}, warn() {} },
  })
  assert.equal(sheet.frames, 2)
  assert.equal(sheet.quality, 'stream')
})

test('没有 runner 就明确说缺什么，别装作能取', async () => {
  await assert.rejects(
    () => videoSheetFromRemote('BV1GJ411x7h7', { fetchImpl: async () => jsonResponse({}) }),
    /runner/,
  )
})
