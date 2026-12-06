// cutout.mjs —— 抠图工具（A13 第一批 · 2026-12-07）
//
// 把「鱼自己 spawn python 跑 rembg」收成正式工具动作 `cutout`：
//   给 input（鱼箱内相对路径）→ 透明底 PNG 存到「鱼的产出」；model 默认 u2net。
//
// 边界（照工单）：
//   · input 必须过沙箱（resolveInside mustExist）；output 必须落在鱼箱里（forWrite）。
//   · 只处理鱼箱内已有文件；产出不自动回发。
//   · 找 python：配置 cutout.python → 环境 DSH_FISH_PYTHON → PATH 的 python；都没有 ⇒ 明确报，不静默。
//   · 模型缺失不自动下载（rembg 首次会拉 176MB）——检测不到 <home>/.u2net/<model>.onnx 直接报。
//   · 串行（同一时刻只跑一个）、超时 ≤120s、spawn+argv 绝不 shell。
import { spawn } from 'node:child_process'
import { existsSync, statSync, mkdirSync } from 'node:fs'
import { join, dirname, extname } from 'node:path'
import { homedir } from 'node:os'
import { execFileSync } from 'node:child_process'

const ALLOWED_MODELS = new Set(['u2net', 'u2netp', 'isnet-general-use', 'silueta'])
const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp', '.bmp'])
const OUTPUT_FOLDER = '鱼的产出'
const TIMEOUT_MS = 120000

const PY_SCRIPT = [
  'import sys, json',
  'from rembg import remove, new_session',
  'from PIL import Image',
  'inp, outp, model = sys.argv[1], sys.argv[2], sys.argv[3]',
  'im = Image.open(inp).convert("RGBA")',
  'out = remove(im, session=new_session(model))',
  'out.save(outp)',
  'w, h = out.size',
  'px = out.load()',
  'trans = 0',
  'for y in range(h):',
  '    for x in range(w):',
  '        if px[x, y][3] == 0:',
  '            trans += 1',
  'print(json.dumps({"w": w, "h": h, "transparentRatio": round(trans / (w * h), 4)}))',
].join('\n')

const pad = (n) => String(n).padStart(2, '0')
function stamp(ms) {
  const d = new Date(ms)
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
}

/** 找 python 解释器：配置 → 环境 → PATH。找不到返回 ''。 */
function findPython(configPython) {
  const explicit = String(configPython || '').trim() || String(process.env.DSH_FISH_PYTHON || '').trim()
  if (explicit) return existsSync(explicit) ? explicit : ''
  for (const name of ['python', 'python3']) {
    try {
      const out = execFileSync('where', [name], { encoding: 'utf8', windowsHide: true }).trim().split(/\r?\n/)[0]
      if (out) return out
    } catch {}
  }
  return ''
}

/**
 * @param {{ sandbox:any, world:any, config?:()=>any, logger?:any, home?:string, runPython?:Function, now?:()=>number }} deps
 */
export function createCutout({ sandbox, world, config, logger, home, u2netDir, pythonPath, runPython, now = () => Date.now() } = {}) {
  const OUTPUT_ROOT = '鱼的产出'

  function outputDefault() {
    let base = ''
    try { base = String(world?.root?.() || world?.status?.().worldPath || '') } catch {}
    if (!base) { try { base = sandbox.root() } catch {} }
    if (!base) return ''
    return join(base, OUTPUT_FOLDER)
  }

  // 串行：同一时刻只跑一个 rembg。
  let chain = Promise.resolve()
  function serial(fn) {
    const p = chain.then(fn, fn)
    chain = p.then(() => {}, () => {})
    return p
  }

  function defaultRunPython(python, args) {
    return new Promise((resolve) => {
      let child
      try {
        child = spawn(python, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
      } catch (e) {
        return resolve({ code: -1, stdout: '', stderr: 'spawn 失败：' + String(e?.message || e) })
      }
      let out = ''
      let err = ''
      let done = false
      const finish = (v) => { if (done) return; done = true; clearTimeout(timer); resolve(v) }
      const timer = setTimeout(() => { try { child.kill() } catch {}; finish({ code: -2, stdout: out, stderr: '超时（' + TIMEOUT_MS / 1000 + 's）' }) }, TIMEOUT_MS)
      child.stdout.on('data', (d) => { out += d })
      child.stderr.on('data', (d) => { err += d })
      child.on('error', (e) => finish({ code: -3, stdout: out, stderr: String(e?.message || e) }))
      child.on('close', (code) => finish({ code, stdout: out, stderr: err }))
    })
  }

  async function doCutout(args = {}) {
    if (!sandbox || typeof sandbox.resolveInside !== 'function') {
      return { ok: false, error: '鱼箱未初始化，抠图不可用（重启 DSH 试试）' }
    }
    // input：鱼箱内现存文件
    const inputText = String(args.input || '').trim()
    if (!inputText) return { ok: false, error: 'cutout 需要 input（鱼箱内相对路径，例如 素材/图.png）' }
    let absIn = ''
    try { absIn = sandbox.resolveInside(inputText, { mustExist: true }) }
    catch (e) { return { ok: false, error: 'input 只能放鱼箱里：' + String(e?.message || e) } }
    if (!existsSync(absIn) || !statSync(absIn).isFile()) return { ok: false, error: 'input 文件不存在：' + inputText }
    if (!IMAGE_EXT.has(extname(absIn).toLowerCase())) return { ok: false, error: 'input 不是图片（支持 png/jpg/jpeg/webp/bmp）' }

    // model 白名单
    const model = String(args.model || 'u2net').trim() || 'u2net'
    if (!ALLOWED_MODELS.has(model)) return { ok: false, error: 'model 只支持：' + [...ALLOWED_MODELS].join(' / ') }

    // output：落在鱼箱；没给就写「鱼的产出/抠图-时间戳.png」
    let absOut = ''
    const outText = String(args.output || '').trim()
    if (outText) {
      try { absOut = sandbox.resolveInside(outText, { forWrite: true }) }
      catch (e) { return { ok: false, error: 'output 只能写在鱼箱里：' + String(e?.message || e) } }
    } else {
      const base = outputDefault()
      if (!base) return { ok: false, error: '没有世界根，找不到「鱼的产出」目录' }
      absOut = join(base, '抠图-' + stamp(now()) + '.png')
    }
    try { mkdirSync(dirname(absOut), { recursive: true }) } catch {}

    // 找 python：没有就明确报（不静默）
    const cfg = (() => { try { return config ? config() : {} } catch { return {} } })()
    const python = pythonPath || findPython(cfg?.cutout?.python)
    if (!python) {
      return { ok: false, error: '没找到 Python（抠图要 rembg）。设置 → 鱼的世界 → 抠图 里填 python 路径，或设环境变量 DSH_FISH_PYTHON。' }
    }
    // 模型缺失不自动下载。rembg 不同版本放不同位置：优先 u2netDir 覆盖（测试用），
    // 否则查 U2NET_HOME / ~/.u2net（旧）/ ~/.rembg/models/<model>/<model>.onnx（rembg 2.x 新）。
    const candidates = u2netDir
      ? [join(u2netDir, model + '.onnx')]
      : [
          ...(process.env.U2NET_HOME ? [join(process.env.U2NET_HOME, model + '.onnx')] : []),
          join(homedir(), '.u2net', model + '.onnx'),
          join(homedir(), '.rembg', 'models', model, model + '.onnx'),
          join(homedir(), '.rembg', 'models', model + '.onnx'),
        ]
    const modelFile = candidates.find((p) => { try { return existsSync(p) } catch { return false } })
    if (!modelFile) {
      return { ok: false, error: `没有模型 ${model}.onnx（rembg 首次会联网拉 176MB，这里不自动下）。先准备：放到 ${candidates.join(' 或 ')}` }
    }

    const run = typeof runPython === 'function' ? runPython : defaultRunPython
    const res = await run(python, ['-c', PY_SCRIPT, absIn, absOut, model])
    if (res.code !== 0) {
      return { ok: false, error: 'rembg 失败（退出码 ' + res.code + '）：' + String(res.stderr || res.stdout || '').trim().slice(-400) }
    }
    let info = {}
    try {
      const i = String(res.stdout || '').indexOf('{')
      if (i >= 0) info = JSON.parse(String(res.stdout).slice(i))
    } catch {}
    if (!existsSync(absOut) || statSync(absOut).size <= 0) {
      return { ok: false, error: '没生成图片（rembg 退出码 0 但产物不存在）' }
    }
    return {
      ok: true,
      output: absOut,
      size: statSync(absOut).size,
      transparentRatio: info.transparentRatio ?? null,
      model,
    }
  }

  return {
    run: (args) => serial(() => doCutout(args)),
  }
}
