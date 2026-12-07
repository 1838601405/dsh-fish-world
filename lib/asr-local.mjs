// 本地 ASR 兜底：B 站没字幕时，自己把「说了什么」听出来。
//
// ── 为什么要有这一层 ──
// 字幕（lib/subtitles.mjs）是首选：零成本、100% 准。但字幕**不是每条都有**
// （UP 没开 AI 字幕、或 bili-whale 还没拉过）。没有兜底时，鱼对这类视频就只剩画面，
// 等于「看得见、听不懂」—— 这正是要补的缺口。
//
// ── 为什么不用 @ztr66/dsh-omni ──
// 它要求 `engines.dsh >= 0.2.0-rc.1 < 0.3.0-0`，而本机宿主是 0.1.6：
// 装了会被内核**静默跳过**（不报错，但也没生效）。所以这里直接调本机 python +
// faster-whisper —— 实测 1.2.1 / av 12.3.0 / small 模型 461MB，都已在本机。
//
// ── ★★ 判据是实测出来的，不是照抄的 ──
// 网上常见说法是「no_speech_prob ≥ 0.4 就当幻觉」。**在本机这个组合上不成立**：
//   真人声 21 段：13 段 no_speech=0.574，8 段 0.023，平均 0.364
//   纯 BGM  1 段：no_speech=0.642
// 两者只差 0.28，而且真人声里那 0.574 的一簇会把阈值顶穿（拿它当判据会误杀真人声）。
// 真正分得开的是**段数与文本多样性**：
//   真人声 21 段 / 21 种不同文本（唯一比 1.00）
//   纯 BGM  1 段 / 「字幕by索兰娅」（唯一比 1.00 但只有 1 段，且是模板句）
//   纯静音  0 段
// 所以：**先看段数（0 就没有），再看唯一文本比（<0.5 是模板刷屏），最后才参考 no_speech**。
// ★ no_speech 仍留在返回里给人看，但**不单独用来否决** —— 这条边界写清楚，免得后人改回去。
import { mkdtempSync, existsSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

/** whisper 里常被当作「模板幻觉」的句子（B 站字幕组署名那类是典型）。 */
const TEMPLATE_PATTERNS = [
  /^字幕\s*by\s*/i,
  /^字幕[:：]\s*/,
  /^谢谢观看$/,
  /^请不吝点赞/,
  /^订阅.*频道/,
]

/** 段数下限：低于这个就没什么好说的（1 段也可能是一句真话，所以按唯一比再判）。 */
const MIN_SEGMENTS = 1

/** 唯一文本比下限：低于它说明同一句话刷屏 —— 幻觉的典型形态。 */
const MIN_UNIQUE_RATIO = 0.5

/** 默认只转前多少秒（长片慢慢转会把会话拖死；要全片就显式给 maxSeconds）。 */
export const DEFAULT_MAX_SECONDS = 300

/** 单次转写的时间上限。CPU int8 实测约 25 秒/分钟音轨，留够余量。 */
const DEFAULT_TIMEOUT_MS = 10 * 60 * 1000

/** 定位 python 的超时：只是 import 一下，不该久。 */
const LOCATE_TIMEOUT_MS = 30000

const MISSING_PYTHON = '找不到可用的 Python（装法：winget install Python.Python.3.12，或把 python 放进 PATH）'

/**
 * 判定这次转写能不能信。
 *
 * ★ 纯函数：给「脚本交回来的统计」，回答「要不要把它当台词」。
 *   放在这里而不是 python 里，是因为**判据要测得到、改得动**。
 *
 * @param {{segment_count:number, text_count:number, unique_texts:number, unique_ratio:number,
 *          avg_no_speech:number, max_no_speech:number}} stats
 * @param {Array<{text:string, no_speech_prob:number}>} [segments]
 * @returns {{usable:boolean, reason:string}}
 */
export function judgeTranscription(stats, segments = []) {
  const count = Number(stats?.segment_count) || 0
  if (count < MIN_SEGMENTS) {
    return { usable: false, reason: '没听到人声（VAD 一段都没给）' }
  }

  const texts = segments.map((s) => String(s?.text || '').trim()).filter(Boolean)
  const unique = Number(stats?.unique_texts) || new Set(texts).size
  const ratio = texts.length ? unique / texts.length : 0

  // ① 模板句：整段就是「字幕 by xxx」这类，不管几段都不算台词。
  const template = texts.filter((text) => TEMPLATE_PATTERNS.some((pattern) => pattern.test(text)))
  if (template.length && template.length === texts.length) {
    return { usable: false, reason: '疑似幻觉：整段都是模板句（' + template[0].slice(0, 20) + '）' }
  }

  // ② 同一句刷屏：唯一比太低是幻觉最典型的形态。
  if (texts.length >= 3 && ratio < MIN_UNIQUE_RATIO) {
    return { usable: false, reason: '疑似幻觉：' + texts.length + ' 段只落在 ' + unique + ' 种文本上（唯一比 ' + ratio.toFixed(2) + '）' }
  }

  return { usable: true, reason: '' }
}

/**
 * 创建本地转写器。
 *
 * @param {object} options
 * @param {object} [options.runner]     能跑子进程（{ run(argv, {timeoutMs}) }）；测试注入
 * @param {string} [options.pythonPath] 覆盖 python 路径
 * @param {string} [options.scriptPath] transcribe.py 的位置（默认同目录）
 * @param {string} [options.model]      whisper 模型，默认 small
 * @param {number} [options.maxSeconds] 默认只转前 300 秒
 * @param {object} [options.logger]
 */
export function createLocalAsr({
  runner,
  pythonPath = '',
  scriptPath = '',
  model = 'small',
  maxSeconds = DEFAULT_MAX_SECONDS,
  logger,
  now = () => Date.now(),
} = {}) {
  // ★ 必须走 fileURLToPath：`new URL(...).pathname` 在 Windows 上会给出 `/E:/...`，
  //   带前导斜杠的路径 Python 打不开（实测踩过）。fileURLToPath 才是对的。
  const script = scriptPath || fileURLToPath(new URL('./asr-transcribe.py', import.meta.url))
  const run = runner || createSpawnRunner()
  let located = null

  /** 探一次有没有 python + faster_whisper；结果缓存（一轮内不会变）。 */
  async function locate() {
    if (located) return located
    const python = String(pythonPath || '').trim() || 'python'
    try {
      const out = await run.run([
        python, '-c',
        'import faster_whisper,av;print(faster_whisper.__version__ + " " + av.__version__)',
      ], { timeoutMs: LOCATE_TIMEOUT_MS })
      if (out?.exitCode === 0) {
        located = { found: true, python, version: String(out.stdout || '').trim(), error: '' }
      } else {
        const first = String(out?.stderr || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean)[0] || ''
        located = {
          found: false,
          python,
          version: '',
          error: first.includes('No module named')
            ? '本机 python 里没有 faster-whisper（装法：python -m pip install faster-whisper "av<19"）'
            : (first || '导入 faster_whisper 失败'),
        }
      }
    } catch (error) {
      const message = String(error?.message || error)
      located = {
        found: false,
        python,
        version: '',
        error: /ENOENT|not found|不是内部或外部命令/i.test(message) ? MISSING_PYTHON : message,
      }
    }
    return located
  }

  async function status() {
    const info = await locate()
    return { ...info, model, maxSeconds }
  }

  /**
   * 转一段音频。
   *
   * @param {string} audio  本地音频路径
   * @param {object} [options]
   * @param {number} [options.maxSeconds]
   * @returns {Promise<{ok:true, lines:Array<{from:number,to:number,text:string}>, stats:object, timing:object, reason:string}
   *   | {ok:false, error:string}>}
   */
  async function transcribe(audio, options = {}) {
    const file = String(audio || '').trim()
    if (!file) return { ok: false, error: '没给音频路径' }
    if (!existsSync(file)) return { ok: false, error: '音频文件不在：' + file }

    const info = await locate()
    if (!info.found) return { ok: false, error: info.error || MISSING_PYTHON }
    if (!existsSync(script)) {
      return { ok: false, error: '转写脚本没找到：' + script + '（包是不是没装全？）' }
    }

    const dir = mkdtempSync(join(tmpdir(), 'fw-asr-'))
    const outFile = join(dir, 'result.json')
    const seconds = Number(options.maxSeconds) > 0 ? Number(options.maxSeconds) : maxSeconds
    try {
      const startedAt = now()
      const argv = [info.python, script, '--audio', file, '--out', outFile, '--model', model]
      if (seconds > 0) argv.push('--max-seconds', String(seconds))
      if (options.lang) argv.push('--lang', String(options.lang))
      const result = await run.run(argv, { timeoutMs: DEFAULT_TIMEOUT_MS })
      const elapsed = now() - startedAt

      if (!existsSync(outFile)) {
        const first = String(result?.stderr || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(-1)[0] || ''
        return { ok: false, error: '转写脚本没产出结果（' + (first || ('退出码 ' + (result?.exitCode ?? '空'))) + '）' }
      }

      let payload
      try { payload = JSON.parse(readFileSync(outFile, 'utf8')) }
      catch (error) { return { ok: false, error: '转写结果不是 JSON：' + String(error?.message || error) } }

      if (payload?.ok !== true) {
        return { ok: false, error: String(payload?.error || '转写失败（脚本没给原因）') }
      }

      const segments = Array.isArray(payload.segments) ? payload.segments : []
      const stats = payload.stats || {}
      const verdict = judgeTranscription(stats, segments)

      const lines = verdict.usable
        ? segments.map((seg) => ({
          from: Number(seg.start) || 0,
          to: Number(seg.end) || Number(seg.start) || 0,
          text: String(seg.text || '').trim(),
        })).filter((line) => line.text)
        : []

      logger?.info?.('fish-world: 本地转写 ' + file + ' → ' + segments.length + ' 段，' + (verdict.usable ? '可用' : '判为不可用：' + verdict.reason) + '（' + Math.round(elapsed / 1000) + 's）')

      return {
        ok: true,
        lines,
        stats,
        timing: { ...(payload.timing || {}), totalMs: elapsed },
        language: payload.language || '',
        model,
        usable: verdict.usable,
        reason: verdict.reason,
      }
    } catch (error) {
      return { ok: false, error: '本地转写出错：' + String(error?.message || error) }
    } finally {
      try { rmSync(dir, { recursive: true, force: true }) } catch {}
    }
  }

  return { status, transcribe, locate }
}

/** 最小 runner：argv 数组、shell:false、超时杀掉。 */
function createSpawnRunner() {
  return {
    run(argv, options = {}) {
      const list = Array.isArray(argv) ? argv.map((item) => String(item)) : []
      if (!list.length) return Promise.reject(new Error('没有可执行的程序'))
      const timeoutMs = Number(options?.timeoutMs) > 0 ? Number(options.timeoutMs) : DEFAULT_TIMEOUT_MS
      return new Promise((resolvePromise, rejectPromise) => {
        let child
        try {
          child = spawn(list[0], list.slice(1), { shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
        } catch (error) {
          rejectPromise(new Error('启动 ' + list[0] + ' 失败：' + (error?.message || error)))
          return
        }
        const out = []
        const err = []
        let settled = false
        const timer = setTimeout(() => {
          try { child.kill('SIGKILL') } catch {}
          finish(new Error('转写超过 ' + Math.round(timeoutMs / 1000) + ' 秒还没跑完，已终止'))
        }, timeoutMs)
        timer.unref?.()
        function finish(error, value) {
          if (settled) return
          settled = true
          clearTimeout(timer)
          if (error) rejectPromise(error)
          else resolvePromise(value)
        }
        child.stdout?.on('data', (chunk) => out.push(chunk))
        child.stderr?.on('data', (chunk) => err.push(chunk))
        child.on('error', (error) => {
          finish(new Error(/ENOENT/.test(String(error?.code)) ? MISSING_PYTHON : ('启动 ' + list[0] + ' 失败：' + (error?.message || error))))
        })
        child.on('close', (exitCode) => {
          finish(null, {
            exitCode: typeof exitCode === 'number' ? exitCode : null,
            stdout: Buffer.concat(out).toString('utf8'),
            stderr: Buffer.concat(err).toString('utf8'),
          })
        })
      })
    },
  }
}

export const __test = { TEMPLATE_PATTERNS, MIN_SEGMENTS, MIN_UNIQUE_RATIO, DEFAULT_MAX_SECONDS, MISSING_PYTHON }
