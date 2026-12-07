// transcribe.mjs —— 长音频/视频转写工具（A13 第二批 · 2026-12-07）
//
// 把「鱼自己 spawn python 跑 ASR」收成正式工具动作 `transcribe`：
//   给 input（鱼箱内相对路径，音频或视频）→ 带时间戳的文本存到「鱼的产出」。
//
// 复用优先：底层直接用已有的 lib/asr-local.mjs（faster-whisper + av），不另造识别。
// 边界（照工单）：
//   · input 必须过沙箱（mustExist）；output 必须落鱼箱（forWrite）。
//   · 依赖探测：缺 python/faster-whisper ⇒ 如实报缺哪个（沿用 asr-local 的口径），✗ 不静默。
//   · 长度：默认全片（maxSeconds=0）；>30 分钟由 asr-local 的 maxSeconds 兜（传大值即可全片）。
//   · 只有「可信」转写才落盘（asr-local 的 judgeTranscription 判过），不可信如实报 reason。
import { existsSync, statSync, mkdirSync, writeFileSync } from 'node:fs'
import { join, basename, extname, dirname } from 'node:path'
import { createLocalAsr } from './asr-local.mjs'

const OUTPUT_FOLDER = '鱼的产出'
const AUDIO_EXT = new Set(['.wav', '.mp3', '.m4a', '.aac', '.flac', '.ogg', '.opus', '.amr', '.wma'])
const VIDEO_EXT = new Set(['.mp4', '.mkv', '.mov', '.avi', '.webm', '.flv', '.ts', '.m4v', '.wmv'])
const MEDIA_EXT = new Set([...AUDIO_EXT, ...VIDEO_EXT])

const pad = (n) => String(n).padStart(2, '0')
function stamp(ms) {
  const d = new Date(ms)
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
}
function fmt(sec) {
  const s = Math.max(0, Number(sec) || 0)
  const hh = Math.floor(s / 3600)
  const mm = Math.floor((s % 3600) / 60)
  const ss = Math.floor(s % 60)
  return (hh ? pad(hh) + ':' : '') + pad(mm) + ':' + pad(ss)
}

/**
 * @param {{ sandbox:any, world:any, config?:()=>any, logger?:any, asr?:any, now?:()=>number }} deps
 */
export function createTranscribe({ sandbox, world, config, logger, asr, now = () => Date.now() } = {}) {
  const localAsr = asr || createLocalAsr({ logger })

  function outputDefault() {
    let base = ''
    try { base = String(world?.root?.() || world?.status?.().worldPath || '') } catch {}
    if (!base) { try { base = sandbox.root() } catch {} }
    if (!base) return ''
    return join(base, OUTPUT_FOLDER)
  }

  async function run(args = {}) {
    if (!sandbox || typeof sandbox.resolveInside !== 'function') {
      return { ok: false, error: '鱼箱未初始化，转写不可用（重启 DSH 试试）' }
    }
    const inputText = String(args.input || '').trim()
    if (!inputText) return { ok: false, error: 'transcribe 需要 input（鱼箱内相对路径，音频或视频）' }
    let absIn = ''
    try { absIn = sandbox.resolveInside(inputText, { mustExist: true }) }
    catch (e) { return { ok: false, error: 'input 只能放鱼箱里：' + String(e?.message || e) } }
    if (!existsSync(absIn) || !statSync(absIn).isFile()) return { ok: false, error: 'input 文件不存在：' + inputText }
    const ext = extname(absIn).toLowerCase()
    if (!MEDIA_EXT.has(ext)) {
      return { ok: false, error: 'input 不是音频/视频（支持 ' + [...AUDIO_EXT, ...VIDEO_EXT].join('/') + '）' }
    }

    // 依赖探测：如实报缺哪个（别「装上了但调不动」）
    let st
    try { st = await localAsr.status() } catch (e) { return { ok: false, error: '探测语音识别出错：' + String(e?.message || e) } }
    if (!st || st.found !== true) {
      return { ok: false, error: '本机语音识别不可用：' + ((st && st.error) || '缺 faster-whisper（装法：python -m pip install faster-whisper "av<19"）') }
    }

    const lang = String(args.lang || 'zh').trim() || 'zh'
    const seconds = Number(args.maxSeconds) > 0 ? Number(args.maxSeconds) : 0 // 0 = 全片
    const result = await localAsr.transcribe(absIn, { maxSeconds: seconds, lang })
    if (result.ok !== true) return { ok: false, error: result.error || '转写失败' }
    if (result.usable !== true) return { ok: false, error: '转写内容不可信：' + (result.reason || '（没给原因）') }

    const lines = Array.isArray(result.lines) ? result.lines : []
    if (!lines.length) return { ok: false, error: '转写没出任何文字（可能整段没人声）' }
    const text = lines.map((l) => `[${fmt(l.from)} --> ${fmt(l.to)}] ${l.text}`).join('\n')
    const preview = lines.map((l) => l.text).join(' ').trim().slice(0, 120)
    const duration = lines[lines.length - 1].to || 0

    // 落盘：鱼箱内
    let absOut = ''
    const outText = String(args.output || '').trim()
    if (outText) {
      try { absOut = sandbox.resolveInside(outText, { forWrite: true }) }
      catch (e) { return { ok: false, error: 'output 只能写在鱼箱里：' + String(e?.message || e) } }
    } else {
      const base = outputDefault()
      if (!base) return { ok: false, error: '没有世界根，找不到「鱼的产出」目录' }
      absOut = join(base, basename(absIn, ext) + '-转写-' + stamp(now()) + '.txt')
    }
    try { mkdirSync(dirname(absOut), { recursive: true }) } catch {}
    try { writeFileSync(absOut, text + '\n', 'utf8') }
    catch (e) { return { ok: false, error: '写产出入盘失败：' + String(e?.message || e) } }
    if (!existsSync(absOut) || statSync(absOut).size <= 0) return { ok: false, error: '转写文本没写成（产物不存在）' }

    const out = {
      ok: true,
      output: absOut,
      preview,
      duration,
      segments: lines.length,
      language: result.language || '',
      model: result.model || '',
    }
    if (args.segments !== false) out.lines = lines
    return out
  }

  return { run, status: () => localAsr.status() }
}
