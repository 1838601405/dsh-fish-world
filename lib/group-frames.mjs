// 群聊取帧：返回「给群的 frame 列表」而不是宫格图。
//
// 宫格 vs 单帧的区别：
//   · 主人私聊走 DSH 会话，能 read_image 打开一张图 → 宫格合适（省调用次数）；
//   · 群聊走 chat-api 多模态，直接塞 image_url → **单帧更合适**（每帧都是独立图，模型能逐张看）。
//   实测群聊网关接受 data URL 且能正确识别（1×1 红点 → 答「红」），所以这条路走得通。
//
// 复用而不重造：
//   · 切点选帧用 lib/keyshot.mjs（已完成，含三条退回路径）；
//   · 取流/鉴权/挑音轨用 lib/media-url.mjs 里已经写好的那套；
//   · 这里只加「按时间点取单帧 + 转 data URL」这一层。
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chooseTimes, measureCuts } from './keyshot.mjs'

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

/** 单帧最长边：群聊看的是「发生了什么」，480 够用，再大只是烧 token。 */
const FRAME_MAX_EDGE = 480

/** 一张帧的字节上限：超过就降质，别把请求体撑爆。 */
const MAX_FRAME_BYTES = 400 * 1024

/**
 * 建一个「B 站链接 → 若干单帧」的取帧器。
 *
 * @param {object} options
 * @param {object} options.runner       能跑 ffmpeg（{ run(argv, {timeoutMs}) }）
 * @param {Function} [options.biliJson] 取 B 站接口（测试注入）
 * @param {string} [options.ffmpegPath]
 * @param {object} [options.logger]
 */
export function createGroupFrameGrabber({
  runner,
  ffmpegPath = 'ffmpeg',
  logger,
  apiTimeoutMs = 15000,
  frameTimeoutMs = 30000,
  // ★ 可注入：短链那段是「跟一次重定向、从落地点抠 BV」，
  //   用全局 fetch 的话没法单测（只能等一条真短码）。注入后就能用假响应测逻辑本身。
  fetchImpl,
} = {}) {
  const doFetch = typeof fetchImpl === 'function' ? fetchImpl : fetch
  function headers() {
    return `Referer: https://www.bilibili.com/\r\nUser-Agent: ${UA}\r\n`
  }

  /**
   * 从链接里拿 BV 号；b23.tv 短链要先跟一次重定向。
   *
   * ★ 为什么不复用 `media-url.mjs` 的 `resolveShortLink`（那里已经有同一个逻辑）：
   *   那个模块的 import 会把 `sharp` / `filmstrip` / `links.mjs` 整棵依赖树拉进来
   *   （它是给宫格渲染用的）。而这里跑在**群聊消息热路径**上、只要一个重定向，
   *   拉那套进来是纯浪费。所以这里只写这几行 —— 是「同一件事的最小实现」，
   *   不是重新发明取流逻辑。
   */
  async function resolveBvid(rawUrl) {
    const text = String(rawUrl || '')
    const direct = text.match(/BV[0-9A-Za-z]{10}/)
    if (direct) return direct[0]
    // 没有 BV：只可能是 b23 短链（白名单已经在 group-video 那边过了）
    if (!/b23\.tv/i.test(text)) return ''
    try {
      const res = await doFetch(text, {
        headers: { 'User-Agent': UA, Referer: 'https://www.bilibili.com/' },
        redirect: 'follow',
        signal: AbortSignal.timeout(apiTimeoutMs),
      })
      try { await res.body?.cancel?.() } catch {}
      const landed = String(res.url || '')
      const m = landed.match(/BV[0-9A-Za-z]{10}/)
      return m ? m[0] : ''
    } catch {
      return ''
    }
  }

  async function api(path) {
    let res
    try {
      res = await doFetch('https://api.bilibili.com' + path, {
        headers: { 'User-Agent': UA, Referer: 'https://www.bilibili.com/' },
        signal: AbortSignal.timeout(apiTimeoutMs),
      })
    } catch (error) {
      throw new Error('连不上 B 站接口：' + String(error?.message || error))
    }
    if (!res.ok) throw new Error('B 站接口 HTTP ' + res.status)
    const body = await res.json().catch(() => null)
    if (!body || body.code !== 0) throw new Error('B 站接口拒绝了：' + (body?.message || ('code ' + body?.code)))
    return body.data
  }

  /**
   * @param {string} url  B 站链接（或裸 BV）
   * @param {object} [options]
   * @param {number} [options.count]      要几帧（4–9）
   * @param {number} [options.maxSeconds] 只看前多少秒
   * @returns {Promise<{ok:true, title:string, durationSec:number, times:number[], frames:Array<{dataUrl:string,time:number}>, strategy:string, fallbackReason:string, framesDir:string}
   *   | {ok:false, error:string}>}
   */
  async function grab(url, { count = 6, maxSeconds = 0 } = {}) {
    if (!runner || typeof runner.run !== 'function') return { ok: false, error: '没有可用的 runner' }

    // ① 从链接里取 BV（b23 短链里没有 BV，要先跟一次重定向拿落地地址）
    const bvid = await resolveBvid(url)
    if (!bvid) return { ok: false, error: '这条链接里没有 BV 号（短链也没解析出视频地址）' }

    // ② 元信息 + 流地址
    let data, play
    try {
      data = await api('/x/web-interface/view?bvid=' + encodeURIComponent(bvid))
      const cid = Number(data?.pages?.[0]?.cid) || Number(data?.cid) || 0
      if (!cid) return { ok: false, error: '这条视频没拿到 cid（可能已删或需要登录）' }
      play = await api('/x/player/playurl?bvid=' + encodeURIComponent(bvid) + '&cid=' + cid + '&qn=80&fnval=16&fourk=0')
    } catch (error) {
      return { ok: false, error: String(error?.message || error) }
    }

    const videos = Array.isArray(play?.dash?.video) ? play.dash.video : []
    const best = videos.slice().sort((a, b) => (Number(b?.height) || 0) - (Number(a?.height) || 0))[0]
    const streamUrl = String(best?.baseUrl || best?.base_url || '')
    if (!streamUrl) return { ok: false, error: '这条视频拿不到画面流（可能要大会员 / 地区限制）' }

    const durationSec = Number(data?.pages?.[0]?.duration) || Number(data?.duration) || 0
    const usableSec = maxSeconds > 0 ? Math.min(durationSec, maxSeconds) : durationSec
    const clipped = maxSeconds > 0 && durationSec > maxSeconds

    // ③ 切点选帧（用已完成的那套；失败自然退回均匀）
    let cuts = []
    try {
      const measured = await measureCuts({ streamUrl, runner, ffmpegPath, timeoutMs: frameTimeoutMs * 2, logger })
      if (measured.ok) cuts = measured.cuts
    } catch {}
    const planned = chooseTimes({ durationSec: usableSec, count, cuts })

    // ④ 按时间点取单帧
    const dir = mkdtempSync(join(tmpdir(), 'fw-group-frames-'))
    const frames = []
    for (const time of planned.times) {
      const file = join(dir, 'f-' + frames.length + '.jpg')
      const argv = [
        ffmpegPath, '-hide_banner', '-loglevel', 'error', '-y',
        '-rw_timeout', '15000000',
        '-headers', headers(),
        '-ss', String(time),
        '-i', streamUrl,
        '-frames:v', '1',
        '-vf', 'scale=' + FRAME_MAX_EDGE + ':-2',
        '-q:v', '4',
        file,
      ]
      const result = await runner.run(argv, { timeoutMs: frameTimeoutMs }).catch((error) => ({ exitCode: -1, stderr: String(error?.message || error) }))
      if (result?.exitCode !== 0) continue
      let bytes
      try { bytes = readFileSync(file) } catch { continue }
      if (!bytes.length || bytes.length > MAX_FRAME_BYTES) continue
      frames.push({ dataUrl: 'data:image/jpeg;base64,' + bytes.toString('base64'), time: Number(time) })
    }

    if (!frames.length) {
      try { rmSync(dir, { recursive: true, force: true }) } catch {}
      return { ok: false, error: '一帧都没取出来' }
    }

    return {
      ok: true,
      title: String(data?.title || ''),
      durationSec,
      times: frames.map((f) => f.time),
      frames,
      strategy: planned.strategy,
      fallbackReason: planned.strategy === 'cuts' ? '' : (planned.reason || ''),
      clipped,
      framesDir: dir,
    }
  }

  return { grab, resolveBvid }
}

export const __test = { FRAME_MAX_EDGE, MAX_FRAME_BYTES }
