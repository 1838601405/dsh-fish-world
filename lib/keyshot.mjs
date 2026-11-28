// 取点策略：别只会「均匀切」，让每一帧都尽量是新的画面。
//
// ── 为什么要有这个 ──
// 纯均匀取点在幻灯片/轮播类素材上有硬伤。实测 BV1xTxh6FEtJ（387 秒，翻页讲解）：
//   纯均匀 6 帧 → 相邻差异均值 **0.031**，**2 对几乎一样**（同一张幻灯片翻两次页）
// 取到的画面等于没看：中间讲的内容一帧都没有。
//
// ── 三种策略的实测对比（同一条片，6 帧）──
//   A 纯均匀        差异均值 0.031  重复 2 对  时间 19/89/159/228/298/368
//   B 切点按索引取  差异均值 0.184  重复 0 对  时间 48/63/74/109/125/131  ← 全挤在前 131 秒
//   C 分窗取切点    差异均值 0.101  重复 1 对  时间 48/109/164/223/281/339 ← ★ 采用
// ★ B 的差异最好但**后 250 秒一帧都没有**：切点集中在开头时，按索引取会把整条片子的
//   后半段完全丢掉。「画面新」和「时间覆盖」必须同时成立，所以选 C。
//
// ── 判据是「能不能退回」 ──
// 切点量测有三种失败方式，每种都要退回纯均匀而不是出 0 帧：
//   ① 量测超时 / ffmpeg 报错；② 切点太少（< 帧数的一半）；③ 素材没有硬切（录屏常见）。
// 退回去**照样出满帧数** —— 「宁可不好看，不能少了」。
//
// ── 切点怎么拿（★ 一处踩过两次的坑）──
// `-vf "...metadata=print:file=E:/x/y.txt"` 里的 `file=`**不吃绝对盘符路径**，
// ffmpeg 直接 EINVAL 退出、不产出任何文件（退出码 4294967274）。
// 两个解法：传相对路径（要 chdir，影响进程全局）或**不带 file= 让它打到 stderr**。
// 这里用后者 —— 不 chdir、不改进程状态，解析 `pts_time:` 就行。
import { planTimes } from './video.mjs'

/** 切点判定阈值：越低越敏感。0.2 在实测的翻页讲解上给了 6 个真切点，在 MV 上给了 80 个。 */
export const SCENE_THRESHOLD = 0.2

/** 切点够不够用的门槛：不到帧数的一半就退回均匀（太少等于没有）。 */
export const MIN_CUTS_RATIO = 0.5

/** 量测的超时：213 秒的片实测 3.7 秒跑完，给足余量但仍要能失败。 */
const DEFAULT_SCENE_TIMEOUT_MS = 60000

/**
 * 从 ffmpeg 的 stderr 里抠切点时间。
 * 只认 `pts_time:`，别的日志行一律忽略 —— 不要把 URL 或输入信息当数据。
 *
 * @param {string} text
 * @returns {number[]} 升序、去重
 */
export function parseCutTimes(text) {
  const times = []
  for (const match of String(text || '').matchAll(/pts_time:\s*([0-9]+(?:\.[0-9]+)?)/g)) {
    const value = Number(match[1])
    if (Number.isFinite(value)) times.push(value)
  }
  const unique = [...new Set(times)].sort((a, b) => a - b)
  return unique
}

/**
 * 分窗取切点：把时长切成 count 个窗，每窗挑一个切点。
 *
 * 规则（按优先级）：
 *   1. 窗里有切点 → 取离窗中心最近的那个，再往后挪一点（切点本身常常是转场帧，画面是糊的）；
 *   2. 窗里没切点 → 用窗中心（保证时间覆盖，不因为「这窗没有硬切」就跳过）。
 *
 * @param {number} durationSec
 * @param {number} count
 * @param {number[]} cuts
 * @param {object} [options]
 * @param {number} [options.start] 片头留白比例
 * @param {number} [options.end]   片尾留白比例
 * @returns {number[]}
 */
export function planTimesByCuts(durationSec, count, cuts, { start = 0.05, end = 0.95 } = {}) {
  const total = Number(durationSec) || 0
  const n = Math.max(1, Math.min(Math.round(Number(count) || 6), 16))
  if (!total) return []
  const from = total * start
  const span = Math.max(0.001, total * end - from)
  const list = Array.isArray(cuts) ? cuts.filter((t) => Number.isFinite(t)) : []

  const times = []
  for (let index = 0; index < n; index += 1) {
    const windowStart = from + (span * index) / n
    const windowEnd = from + (span * (index + 1)) / n
    const center = (windowStart + windowEnd) / 2
    const inside = list.filter((time) => time >= windowStart && time < windowEnd)
    if (!inside.length) {
      times.push(Number(center.toFixed(3)))
      continue
    }
    const best = inside.reduce((a, b) => (Math.abs(b - center) < Math.abs(a - center) ? b : a))
    // 往后挪半秒：转场帧本身常常是叠化/黑场，新镜头在它之后。
    const shifted = Math.min(windowEnd - 0.2, best + 0.5)
    times.push(Number(Math.max(windowStart, shifted).toFixed(3)))
  }
  return times
}

/**
 * 决定用哪套取点。
 *
 * ★ 纯函数：给「片长 / 要几帧 / 切点」，回答「用哪些时间点、为什么」。
 *   是否真的跑量测由调用方决定（那一步要起 ffmpeg）。
 *
 * @param {object} options
 * @param {number} options.durationSec
 * @param {number} options.count
 * @param {number[]} [options.cuts] 量测到的切点；没量测就给空数组
 * @returns {{times:number[], strategy:'cuts'|'uniform', reason:string}}
 */
export function chooseTimes({ durationSec, count, cuts = [] } = {}) {
  const total = Number(durationSec) || 0
  const n = Math.max(1, Math.min(Math.round(Number(count) || 6), 16))
  const uniform = planTimes(total, n)

  if (!total) return { times: [], strategy: 'uniform', reason: '读不出片长' }
  const list = Array.isArray(cuts) ? cuts.filter((t) => Number.isFinite(t)) : []
  const need = Math.max(1, Math.ceil(n * MIN_CUTS_RATIO))
  if (list.length < need) {
    return {
      times: uniform,
      strategy: 'uniform',
      reason: '切点太少（' + list.length + ' 个 < ' + need + '），退回均匀取点',
    }
  }
  return {
    times: planTimesByCuts(total, n, list),
    strategy: 'cuts',
    reason: '按 ' + list.length + ' 个切点分窗取',
  }
}

/**
 * 真的去量一次切点。
 *
 * @param {object} options
 * @param {string} options.streamUrl
 * @param {object} options.runner     能跑子进程（要能拿 stderr）
 * @param {string} [options.ffmpegPath]
 * @param {number} [options.timeoutMs]
 * @param {object} [options.logger]
 * @returns {Promise<{ok:boolean, cuts:number[], error:string}>}
 */
export async function measureCuts({ streamUrl, runner, ffmpegPath = 'ffmpeg', timeoutMs = DEFAULT_SCENE_TIMEOUT_MS, threshold, logger } = {}) {
  // 阈值可由调用方（主人配置）覆盖；没给就用实测定下来的 0.2。
  // ★ 区间收在 0.15–0.4：0.1 会把噪声当镜头、0.5 会让翻页讲解只剩 1 个切点。
  const scene = Number.isFinite(Number(threshold)) ? Math.min(0.4, Math.max(0.15, Number(threshold))) : SCENE_THRESHOLD
  const url = String(streamUrl || '')
  if (!url) return { ok: false, cuts: [], error: '没有视频流地址' }
  if (!runner || typeof runner.run !== 'function') return { ok: false, cuts: [], error: '没有可用的 runner' }

  const argv = [
    ffmpegPath, '-hide_banner', '-loglevel', 'info',
    '-rw_timeout', '15000000',
    '-headers', 'Referer: https://www.bilibili.com/\r\nUser-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36\r\n',
    '-i', url,
    '-vf', "select='gt(scene," + scene + ")',metadata=print",
    '-an', '-f', 'null', '-',
  ]

  try {
    const result = await runner.run(argv, { timeoutMs })
    const cuts = parseCutTimes(result?.stderr || '')
    if (result?.exitCode !== 0) {
      // 量测失败不算错：调用方会退回均匀。这里把原因带上，方便主人追问。
      const last = String(result?.stderr || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(-1)[0] || ''
      return { ok: false, cuts, error: '切点量测失败（退出码 ' + (result?.exitCode ?? '空') + '）' + (last ? '：' + last.slice(0, 120) : '') }
    }
    logger?.info?.('fish-world: 切点量测 ' + cuts.length + ' 个')
    return { ok: true, cuts, error: '' }
  } catch (error) {
    return { ok: false, cuts: [], error: '切点量测出错：' + String(error?.message || error) }
  }
}

export const __test = { SCENE_THRESHOLD, MIN_CUTS_RATIO, DEFAULT_SCENE_TIMEOUT_MS }
