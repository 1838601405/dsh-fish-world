// 远程视频 → 一张宫格（action=video 的 op=fetch）。
//
// ── 为什么要有这条路 ──
// 鱼箱只认本地文件，模型手里通常只有一个链接（QQ 卡片、群聊转发的 B 站链接）。
// 原来的流程是「请主人把文件放进鱼箱」，那等于没有这个能力。
//
// ── 取帧的两条路，按质量排 ──
//   ① ffmpeg 远程 seek（默认）：playurl 拿 DASH 流，`-ss T -i URL -frames:v 1`
//      直接取帧，不下载整片。未登录上限 480p（登录态不代持），实测每帧 40–65 KB、
//      0.8–1.7 秒；比官方雪碧图清晰得多。
//   ② 官方雪碧图（兜底）：`x/player/videoshot` 一次给一张 10×10 的拼图。
//      ★ 实测单帧是 160×90（不是 480×270），看结构够、看小字不够；
//      好处是快（一次请求 + 一张图），DASH 取不到时用它。
//
// ── 为什么不复用 lib/video-frames.mjs 的 fromUrl ──
// 那条是「QQ 视频直链 → 整包下载 → 抽帧」，上限 40 MB；一条 4 分钟的 B 站 1080p
// 就超了，而且整包下载比远程 seek 慢一个量级。两者场景不同，不合并。
//
// ── ★ Windows 坑（实测，下一步做切点量测时会踩） ──
// ffmpeg 的 `-vf "metadata=print:file=E:/x/y.txt"` 直接 EINVAL 退出、不产出任何文件
// （退出码 4294967274），因为 filter 的 `file=` 不吃带盘符的绝对路径。
// 解法：传相对路径（写进 cwd），或用 `fontfile='C\:/x'` 式转义。
// 本条只记着，本次不做切点。
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildFilmstrip } from './core-plugins/read-animation/filmstrip.js'
import { loadSharp } from './core-plugins/read-animation/sharp.js'
import { validateLinkUrl } from './links.mjs'
import { chooseTimes, measureCuts } from './keyshot.mjs'

/** 请求 B 站接口时的身份：没有它视频流会被拒。 */
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

const BILI_BASE = 'https://api.bilibili.com'
const BILI_REFERER = 'https://www.bilibili.com/'

const BILI_HEADERS = Object.freeze({ 'User-Agent': UA, Referer: BILI_REFERER })

/** 认得的 B 站域名。长链用来解析 BV 号，短链要跟一次重定向。 */
const BILI_HOSTS = new Set(['bilibili.com', 'www.bilibili.com', 'm.bilibili.com', 'b23.tv', 'www.b23.tv'])

const BV_PATTERN = /BV[0-9A-Za-z]{10}/
const MAX_URL_LENGTH = 2048
const SPRITE_MAX_BYTES = 8 * 1024 * 1024
const DEFAULT_COUNT = 6
const MIN_COUNT = 1
const MAX_COUNT = 16
const DEFAULT_FRAME_TIMEOUT_MS = 30000
const API_TIMEOUT_MS = 15000
const PROBE_TIMEOUT_MS = 20000
const READ_TIMEOUT_US = 15000000

/** 切点量测的超时上限（实测 387 秒片 1.8 秒跑完，这里给足余量）。 */
const DEFAULT_SCENE_TIMEOUT_MS = 60000

function messageOf(error) {
  return String((error && error.message) || error)
}

/** stderr 最后一条非空行：ffmpeg 的真正原因通常在最后。 */
function lastLine(text) {
  const lines = String(text || '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
  return lines.length ? lines[lines.length - 1].slice(0, 200) : ''
}

/** ffmpeg/ffprobe 的 `-headers` 只认 `\r\n` 分隔，末尾也必须有一个。 */
function headerBlock(headers) {
  return Object.entries(headers).map(([key, value]) => `${key}: ${value}`).join('\r\n') + '\r\n'
}

/**
 * 解析一条用户给的链接。
 *
 * @returns {{ok:true, kind:'bilibili', bvid:string, page:number}
 *   | {ok:true, kind:'bili-short', url:string}
 *   | {ok:true, kind:'direct', url:string}
 *   | {ok:false, error:string}}
 */
export function parseVideoLink(raw) {
  const text = String(raw || '').trim()
  if (!text) return { ok: false, error: '没给链接' }
  if (text.length > MAX_URL_LENGTH) return { ok: false, error: '链接太长' }

  // 模型有时直接给 BV 号（没有域名），这也该认。
  if (/^BV[0-9A-Za-z]{10}$/.test(text)) return { ok: true, kind: 'bilibili', bvid: text, page: 1 }

  const checked = validateLinkUrl(text)
  if (!checked.ok) return checked

  let url
  try { url = new URL(checked.url) } catch { return { ok: false, error: '网址格式不对' } }
  // 媒体流只走 https：http 的 CDN 地址没法保证内容没被换过。
  if (url.protocol !== 'https:') return { ok: false, error: '只接受 https 链接' }

  const host = url.hostname.toLowerCase()
  if (host === 'b23.tv' || host === 'www.b23.tv') return { ok: true, kind: 'bili-short', url: url.href }
  if (!BILI_HOSTS.has(host)) return { ok: true, kind: 'direct', url: url.href }

  const bv = url.pathname.match(BV_PATTERN)
  if (bv) {
    const page = Math.max(1, Number(url.searchParams.get('p')) || 1)
    return { ok: true, kind: 'bilibili', bvid: bv[0], page }
  }
  if (/^\/video\/av\d+/i.test(url.pathname)) {
    return { ok: false, error: 'av 号还不认，请换成 BV 号链接（页面右上角能复制）' }
  }
  return { ok: false, error: '这条 B 站链接不是普通投稿视频（番剧 / 直播 / 空间还没接）；给 /video/BV… 这种链接' }
}

/** B 站接口的 `image` 字段是协议相对地址（`//i0.hdslb.com/…`），要补 https。 */
export function absoluteMediaUrl(raw) {
  const text = String(raw || '').trim()
  if (!text) return ''
  if (text.startsWith('//')) return 'https:' + text
  return text
}

/**
 * 从 DASH 里挑一条流：高的优先，同高优先 avc（ffmpeg 解 avc 最稳）。
 * @returns {{url:string, height:number, codecs:string}|null}
 */
/**
 * 从 DASH 里挑一条音轨：码率最高的。没有音轨（纯音乐/无声片）就返回 null。
 * @returns {{url:string, bandwidth:number}|null}
 */
export function pickAudioStream(dash) {
  const list = Array.isArray(dash?.audio) ? dash.audio : []
  if (!list.length) return null
  const best = list.slice().sort((a, b) => (Number(b?.bandwidth) || 0) - (Number(a?.bandwidth) || 0))[0]
  const url = String(best?.baseUrl || best?.base_url || best?.url || '')
  if (!url) return null
  return { url, bandwidth: Number(best?.bandwidth) || 0 }
}

export function pickVideoStream(dash) {
  const list = Array.isArray(dash?.video) ? dash.video : []
  if (!list.length) return null
  const score = (item) => {
    const height = Number(item?.height) || 0
    const avc = String(item?.codecs || '').toLowerCase().startsWith('avc') ? 1 : 0
    return height * 100 + avc * 10
  }
  const best = list.slice().sort((a, b) => score(b) - score(a))[0]
  const url = String(best?.baseUrl || best?.base_url || best?.url || '')
  if (!url) return null
  return { url, height: Number(best?.height) || 0, codecs: String(best?.codecs || '') }
}

/** 一个带超时的 JSON 请求；失败给中文原因（含 B 站自己的 message）。 */
async function biliJson(path, { fetchImpl = globalThis.fetch, timeoutMs = API_TIMEOUT_MS } = {}) {
  let response
  try {
    response = await fetchImpl(BILI_BASE + path, {
      headers: BILI_HEADERS,
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch (error) {
    throw new Error('连不上 B 站接口：' + messageOf(error))
  }
  if (!response?.ok) throw new Error('B 站接口 HTTP ' + (response?.status || '无响应'))
  let body
  try { body = await response.json() } catch { throw new Error('B 站接口回的不是 JSON') }
  if (!body || typeof body !== 'object') throw new Error('B 站接口回了个空壳')
  if (body.code !== 0) throw new Error('B 站接口拒绝了：' + (body.message || 'code ' + body.code))
  return body.data
}

/** b23.tv 短链：跟一次重定向，拿到真正的 /video/BV… 地址。 */
async function resolveShortLink(shortUrl, { fetchImpl = globalThis.fetch, timeoutMs = API_TIMEOUT_MS } = {}) {
  let response
  try {
    response = await fetchImpl(shortUrl, {
      headers: BILI_HEADERS,
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch (error) {
    throw new Error('短链打不开：' + messageOf(error))
  }
  try { await response?.body?.cancel?.() } catch {}
  const finalUrl = String(response?.url || '')
  if (!finalUrl || finalUrl === shortUrl) throw new Error('这条短链没解析出视频地址（可能过期了）')
  return parseVideoLink(finalUrl)
}

/** 视频标题：主标题 +（多 P 时）这一 P 的名字。 */
function pageTitle(data, pageInfo, page) {
  const main = String(data?.title || '').trim()
  const pages = Array.isArray(data?.pages) ? data.pages : []
  if (pages.length > 1 && pageInfo) {
    const part = String(pageInfo.part || '').trim()
    return [main, `P${page}${part ? ' ' + part : ''}`].filter(Boolean).join(' · ')
  }
  return main
}

/**
 * B 站投稿 → { streamUrl, durationSec, title, bvid, cid, canSprite }。
 * 取不到 DASH 时退回 durl（老式单文件），再不行才抛。
 */
async function resolveBilibili(target, { fetchImpl, apiTimeoutMs = API_TIMEOUT_MS }) {
  const api = { fetchImpl, timeoutMs: apiTimeoutMs }
  const data = await biliJson('/x/web-interface/view?bvid=' + encodeURIComponent(target.bvid), api)
  const pages = Array.isArray(data?.pages) ? data.pages : []
  const page = Math.max(1, Number(target.page) || 1)
  const pageInfo = pages[Math.min(page, pages.length) - 1] || pages[0] || null
  const cid = Number(pageInfo?.cid) || 0
  if (!cid) throw new Error('这条视频没拿到 cid（可能被删了或需要登录）')
  const durationSec = Number(pageInfo?.duration) || Number(data?.duration) || 0

  const play = await biliJson(
    '/x/player/playurl?bvid=' + encodeURIComponent(target.bvid) + '&cid=' + cid + '&qn=80&fnval=16&fourk=0',
    api,
  )
  const stream = pickVideoStream(play?.dash)
  // 音轨：没有字幕时本地 ASR 要用（挑码率最高的那条）
  const audio = pickAudioStream(play?.dash)
  if (stream) {
    return {
      streamUrl: stream.url,
      height: stream.height,
      codecs: stream.codecs,
      durationSec,
      title: pageTitle(data, pageInfo, page),
      bvid: target.bvid,
      cid,
      audioUrl: audio ? audio.url : '',
      canSprite: true,
    }
  }
  const durl = Array.isArray(play?.durl) ? play.durl[0] : null
  const fallbackUrl = String(durl?.url || '')
  if (!fallbackUrl) throw new Error('这条视频拿不到播放地址（可能要大会员 / 港澳台限制）')
  return {
    streamUrl: fallbackUrl,
    height: Number(durl?.height) || 0,
    codecs: '',
    durationSec,
    title: pageTitle(data, pageInfo, page),
    bvid: target.bvid,
    cid,
    canSprite: true,
  }
}

/** 普通视频直链：用 ffprobe 读时长（ffmpeg 抽帧必须有片长才能取点）。 */
async function resolveDirect(url, { runner, ffprobePath, probeTimeoutMs = PROBE_TIMEOUT_MS }) {
  const argv = [
    '-v', 'error',
    '-rw_timeout', String(READ_TIMEOUT_US),
    '-headers', headerBlock(BILI_HEADERS),
    '-show_entries', 'format=duration',
    '-of', 'default=nw=1:nk=1',
    url,
  ]
  const result = await runner.run([ffprobePath, ...argv], { timeoutMs: probeTimeoutMs })
  const durationSec = Number(String(result?.stdout || '').trim().split(/\r?\n/).pop())
  if (result?.exitCode !== 0 || !Number.isFinite(durationSec) || durationSec <= 0) {
    throw new Error('读不出这条直链的时长（不是视频，或地址需要登录）：' + (lastLine(result?.stderr) || 'ffprobe 没给结果'))
  }
  let name = ''
  try { name = decodeURIComponent(new URL(url).pathname.split('/').pop() || '') } catch {}
  return { streamUrl: url, height: 0, codecs: '', durationSec, title: name, canSprite: false }
}

/**
 * 远程 seek 取帧。
 *
 * ★ 每帧单独起一次 ffmpeg：`-ss` 放在 `-i` 前是输入 seek，HTTP 上只要几 KB 头，
 *   一帧 1 秒上下；用一条命令抽多帧得从头解码，长片反而慢。
 */
async function grabFrames({ source, times, dir, ffmpegPath, runner, frameTimeoutMs, sharp, onFrame, logger }) {
  const headers = headerBlock(BILI_HEADERS)
  const tiles = []
  for (const time of times) {
    const file = join(dir, 'frame-' + (tiles.length + 1) + '.jpg')
    const argv = [
      '-hide_banner', '-loglevel', 'error',
      '-rw_timeout', String(READ_TIMEOUT_US),
      '-headers', headers,
      '-ss', String(time),
      '-i', source.streamUrl,
      '-frames:v', '1',
      '-q:v', '2',
      '-y', file,
    ]
    const result = await runner.run([ffmpegPath, ...argv], { timeoutMs: frameTimeoutMs })
    if (result?.exitCode !== 0) {
      throw new Error('第 ' + time + 's 那一帧没取到：' + (lastLine(result?.stderr) || ('ffmpeg 退出码 ' + (result?.exitCode ?? '空'))))
    }
    let data
    try { data = readFileSync(file) } catch { throw new Error('ffmpeg 说取到了，但文件不在：第 ' + time + 's') }
    const meta = await sharp(data).metadata()
    if (!meta?.width || !meta?.height) continue
    tiles.push({
      data,
      width: meta.width,
      height: meta.height,
      frame: { index: tiles.length + 1, timeMs: Math.round(time * 1000) },
    })
    logger?.info?.('fish-world: 远程取帧 ' + time + 's（' + meta.width + '×' + meta.height + '）')
    onFrame?.(tiles.length, times.length)
  }
  if (!tiles.length) throw new Error('一帧都没取出来')
  return tiles
}

/**
 * 雪碧图兜底：官方 videoshot 的 10×10 拼图，按目标时间挑最近的格。
 *
 * ★ 帧数是 `data.index.length`（实测 314 秒的片只有 33 帧），不是 100；
 *   网格归网格，空着的格子是黑的，别按 100 算。
 */
async function spriteTiles({ source, times, sharp, fetchImpl, apiTimeoutMs, logger }) {
  const data = await biliJson(
    '/x/player/videoshot?bvid=' + encodeURIComponent(source.bvid) + '&cid=' + source.cid + '&index=1',
    { fetchImpl, timeoutMs: apiTimeoutMs },
  )
  const raw = Array.isArray(data?.image) ? data.image[0] : data?.image
  const url = absoluteMediaUrl(raw)
  if (!url) throw new Error('B 站没给雪碧图地址')

  let response
  try {
    response = await fetchImpl(url, { headers: BILI_HEADERS, signal: AbortSignal.timeout(apiTimeoutMs) })
  } catch (error) {
    throw new Error('雪碧图下不下来：' + messageOf(error))
  }
  if (!response?.ok) throw new Error('雪碧图 HTTP ' + (response?.status || '无响应'))
  const declared = Number(response.headers?.get?.('content-length') || 0)
  if (declared && declared > SPRITE_MAX_BYTES) throw new Error('雪碧图太大（' + Math.round(declared / 1048576) + 'MB），不取')
  const sprite = Buffer.from(await response.arrayBuffer())
  if (sprite.length > SPRITE_MAX_BYTES) throw new Error('雪碧图太大，不取')

  const meta = await sharp(sprite).metadata()
  const cols = Math.max(1, Number(data?.img_x_len) || 10)
  const rows = Math.max(1, Number(data?.img_y_len) || 10)
  if (!meta?.width || !meta?.height) throw new Error('雪碧图读不出尺寸')
  const tileWidth = Math.floor(meta.width / cols)
  const tileHeight = Math.floor(meta.height / rows)
  if (!tileWidth || !tileHeight) throw new Error('雪碧图切不出单帧（' + meta.width + '×' + meta.height + ' / ' + cols + '×' + rows + '）')

  const stamps = (Array.isArray(data?.index) ? data.index : []).map((value) => Number(value)).filter((value) => Number.isFinite(value))
  const tiles = []
  for (const time of times) {
    let cell = 0
    if (stamps.length) {
      cell = 0
      for (let index = 1; index < stamps.length; index++) {
        if (Math.abs(stamps[index] - time) < Math.abs(stamps[cell] - time)) cell = index
      }
    } else {
      // 没有时间轴就按片长比例摊到格子上；宁可位置粗，也别一片空白。
      const total = cols * rows
      cell = Math.min(total - 1, Math.max(0, Math.round((Number(time) / Math.max(1, source.durationSec)) * (total - 1))))
    }
    const left = (cell % cols) * tileWidth
    const top = Math.floor(cell / cols) * tileHeight
    const data2 = await sharp(sprite).extract({ left, top, width: tileWidth, height: tileHeight }).png().toBuffer()
    tiles.push({
      data: data2,
      width: tileWidth,
      height: tileHeight,
      frame: { index: tiles.length + 1, timeMs: Math.round(Number(stamps[cell] ?? time) * 1000) },
    })
  }
  if (!tiles.length) throw new Error('雪碧图切出来是空的')
  logger?.info?.('fish-world: 走雪碧图兜底（' + tileWidth + '×' + tileHeight + ' × ' + tiles.length + '）')
  return tiles
}

function qualityText(quality, tiles) {
  const first = tiles[0]
  const size = first ? first.width + '×' + first.height : ''
  if (quality === 'sprite') return 'B站雪碧图预览 ' + size
  if (quality === 'stream') return 'B站远程取帧 ' + size
  return '直链远程取帧 ' + size
}

/**
 * 主入口：一条链接 → 一张带时间戳的宫格。
 *
 * @param {string} rawUrl  B 站投稿链接 / b23 短链 / 视频直链
 * @param {object} options
 * @param {object} options.runner          能跑 ffmpeg 的 runner（{ run(argv, {timeoutMs}) }）
 * @param {string} [options.ffmpegPath]
 * @param {string} [options.ffprobePath]
 * @param {number} [options.count]         取几帧（1–16，默认 6）
 * @param {number} [options.maxEdge]       单帧最长边
 * @param {number} [options.maxBytes]      成图大小预算
 * @param {number} [options.maxDimension]  成图最长边预算
 * @param {Function} [options.fetchImpl]
 * @param {Function} [options.sharpLoader]
 * @param {object} [options.logger]
 * @returns {Promise<{data:Buffer, width:number, height:number, durationSec:number, frames:number,
 *   title:string, platform:string, quality:string, qualityText:string}>}
 */
export async function videoSheetFromRemote(rawUrl, options = {}) {
  const {
    runner,
    ffmpegPath = 'ffmpeg',
    ffprobePath = 'ffprobe',
    count = DEFAULT_COUNT,
    maxEdge = 640,
    maxBytes = 4 * 1024 * 1024,
    maxDimension = 2000,
    fetchImpl = globalThis.fetch,
    sharpLoader = loadSharp,
    buildSheet = buildFilmstrip,
    logger,
    apiTimeoutMs = API_TIMEOUT_MS,
    frameTimeoutMs = DEFAULT_FRAME_TIMEOUT_MS,
    sceneThreshold,
  } = options

  if (!runner || typeof runner.run !== 'function') throw new Error('远程取帧要一个能跑 ffmpeg 的 runner')
  if (typeof fetchImpl !== 'function') throw new Error('没有可用的 fetch')

  const parsed = parseVideoLink(rawUrl)
  if (!parsed.ok) throw new Error(parsed.error)

  const wanted = Math.max(MIN_COUNT, Math.min(MAX_COUNT, Math.round(Number(count) || DEFAULT_COUNT)))
  const sharp = sharpLoader()

  let source
  let platform = 'direct'
  if (parsed.kind === 'bilibili') {
    source = await resolveBilibili(parsed, { fetchImpl, apiTimeoutMs })
    platform = 'bilibili'
  } else if (parsed.kind === 'bili-short') {
    const target = await resolveShortLink(parsed.url, { fetchImpl, timeoutMs: apiTimeoutMs })
    if (!target.ok) throw new Error('短链解析失败：' + target.error)
    if (target.kind !== 'bilibili') throw new Error('这条短链指向的不是投稿视频')
    source = await resolveBilibili(target, { fetchImpl, apiTimeoutMs })
    platform = 'bilibili'
  } else {
    source = await resolveDirect(parsed.url, { runner, ffprobePath })
  }

  // 取点：先量切点（零 token，实测 1.8 秒/387 秒片），够密就按切点分窗取；
  // 量测失败 / 切点太少 / 素材无硬切，一律**退回均匀**并照样出满帧 —— 宁可不好看，不能少了。
  // ★ 切点量测只对 B 站 DASH 流做（直链没有对应媒体流协议，跳过）。
  let cuts = []
  let cutNote = ''
  if (source.canSprite && source.streamUrl) {
    const measured = await measureCuts({
      streamUrl: source.streamUrl,
      runner,
      ffmpegPath,
      timeoutMs: Math.min(frameTimeoutMs * 2, DEFAULT_SCENE_TIMEOUT_MS),
      threshold: sceneThreshold,
      logger,
    })
    if (measured.ok) cuts = measured.cuts
    else cutNote = measured.error || '切点量测没成'
  }
  const planned = chooseTimes({ durationSec: source.durationSec, count: wanted, cuts })
  const times = planned.times
  if (!times.length) throw new Error('读不出片长，没法取点')
  // 退回均匀时的原因：优先报「量测失败」，其次报「切点太少」。
  // ★ 这个原因必须传出去 —— 不传的话，主人看到 strategy=uniform 也不知道是素材没有硬切、
  //   还是阈值调太高、还是量测根本没跑起来。
  const fallbackReason = planned.strategy === 'cuts' ? '' : (cutNote || planned.reason || '')
  logger?.info?.('fish-world: 取点策略 ' + planned.strategy + (cutNote ? '（' + cutNote + '）' : ''))

  const dir = mkdtempSync(join(tmpdir(), 'fw-remote-'))
  try {
    let tiles
    let quality = 'stream'
    try {
      tiles = await grabFrames({ source, times, dir, ffmpegPath, runner, frameTimeoutMs, sharp, logger })
    } catch (error) {
      // 直链没有雪碧图可退；B 站才退。
      if (!source.canSprite) throw error
      logger?.warn?.('fish-world: 远程取帧失败，改用雪碧图：' + messageOf(error))
      tiles = await spriteTiles({ source, times, sharp, fetchImpl, apiTimeoutMs, logger })
      quality = 'sprite'
    }

    const label = qualityText(quality, tiles) + (planned.strategy === 'cuts' ? ' · 按镜头切点选帧' : '')
    const header = [
      '视频：' + (source.title || source.streamUrl.slice(0, 60)),
      '时长 ' + Number(source.durationSec).toFixed(1) + 's · 抽了 ' + tiles.length + ' 帧（' + label + '）',
    ].join('\n')

    const sheet = await buildSheet(sharp, {
      tiles,
      header,
      maxBytes,
      maxDimension,
      tileMaxWidth: maxEdge,
      tileMaxHeight: maxEdge,
    })

    return {
      ...sheet,
      durationSec: source.durationSec,
      frames: tiles.length,
      title: source.title || '',
      platform,
      quality,
      qualityText: label,
      bvid: String(source.bvid || ''),
      audioUrl: String(source.audioUrl || ''),
      strategy: planned.strategy,
      cuts: cuts.length,
      fallbackReason,
      sourceUrl: String(rawUrl || ''),
    }
  } finally {
    try { rmSync(dir, { recursive: true, force: true }) } catch {}
  }
}

export const __test = { biliJson, headerBlock, lastLine, BILI_HEADERS, DEFAULT_COUNT, MAX_COUNT }
