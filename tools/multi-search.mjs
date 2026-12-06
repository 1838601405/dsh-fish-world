// 多平台搜索（2026-12-05 · 主人：「让它会使用多个平台的信源，而不是随便搜搜」）
//
// 干什么：一次查询，去 知乎 / B站 / 小红书 / 抖音 / 网页(Bing) 各抓 ≥10 条相关结果
// （标题 + 链接 + 摘要），交给模型交叉看，再决定要不要 web_fetch 深读。
//
// 怎么跑：
//   1) 先起一个带调试端口的 Edge（独立 profile，不碰主人日常浏览器）：
//      msedge --remote-debugging-port=9222 --user-data-dir=<临时目录> about:blank
//   2) node tools/multi-search.mjs --query "妹妹人生 兄妹关系" [--per 10] [--platforms zhihu,bili,xhs,douyin,web]
//
// 输出：文本（给人看）或 --json（给机器读）。
// 注意：小红书/抖音未登录时大多抓不到（登录墙/反爬）——如实标「未登录拿不到」，别编。
import http from 'node:http'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

// ★ A7（2026-12-06）：Edge 保活。检索前先探 127.0.0.1:9222；没起就用指定的已登录 profile
//   后台最小化拉起 Edge，再连。★ 拉不起来 ⇒ 明确报「通道未就绪」，绝不静默全空。
const PORT = Number(process.env.MULTI_SEARCH_PORT || 9222)
// 已登录知乎/小红书/抖音的专用 profile（主人 2026-12-06 指定）。
const PROFILE = process.env.MULTI_SEARCH_PROFILE || 'D:\\大肥鱼\\_edge-search-profile'
// 拉起后等调试端口就绪的上限（ms）。测试可调小。
const PROBE_MS = Math.max(500, Number(process.env.MULTI_SEARCH_PROBE_MS || 15000))
const CDP = process.env.MULTI_SEARCH_CDP || `http://127.0.0.1:${PORT}`

/**
 * 找 Edge（msedge.exe）。
 * ★ 显式覆盖（MULTI_SEARCH_EDGE）是「这台机器就用它」：给了就必须是它；不存在 → 如实返回空，
 *   **绝不回退**到机器上别的 Edge —— 否则「测拉不起来」会偷偷用真 Edge 去跑，profile 指到坏盘
 *   还会弹 Windows 原生模态框、留下残留进程。env 每次调用现读，方便单测。
 */
export function findEdge() {
  const override = String(process.env.MULTI_SEARCH_EDGE || '').trim()
  if (override) {
    try { return existsSync(override) ? override : '' } catch { return '' }
  }
  const cands = []
  const push = (p) => { if (p && !cands.includes(p)) cands.push(p) }
  const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)'
  const pf = process.env['ProgramFiles'] || 'C:\\Program Files'
  const local = process.env['LOCALAPPDATA'] || ''
  push(join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'))
  push(join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'))
  if (local) push(join(local, 'Microsoft', 'Edge', 'Application', 'msedge.exe'))
  for (const c of cands) { try { if (c && existsSync(c)) return c } catch {} }
  return ''
}

/**
 * 确保有一个可连的 CDP 端点：先探；探不到就后台最小化拉起 Edge，再轮询等它起来。
 * @returns {Promise<{version?:object, launched?:boolean, error?:string}>}
 */
async function ensureCDP() {
  const bases = [CDP, `http://127.0.0.1:${PORT}`]
  // 只有默认端口才补 [::1]/127.0.0.1 的 9222 兜底；测试用别的端口时不许被 9222 兜住（否则测试不隔离）。
  if (PORT === 9222) bases.push('http://[::1]:9222')
  const probe = async () => {
    for (const base of bases) {
      try { const v = await getJson(base + '/json/version'); if (v && v.webSocketDebuggerUrl) return v } catch {}
    }
    return null
  }
  let version = await probe()
  if (version) return { version, launched: false }

  // 没起 → 拉起 Edge（独立 profile、不碰日常浏览器、后台最小化）
  const edge = findEdge()
  if (!edge) {
    const ov = String(process.env.MULTI_SEARCH_EDGE || '').trim()
    return { error: '找不到 Edge（msedge.exe）' + (ov ? `：指定的 ${ov} 不存在` : '') }
  }
  try {
    const child = spawn(edge, [
      `--remote-debugging-port=${PORT}`,
      `--user-data-dir=${PROFILE}`,
      '--no-first-run', '--no-default-browser-check',
      '--start-minimized',
      'about:blank',
    ], { detached: true, stdio: 'ignore', windowsHide: true })
    child.on('error', () => {})
    child.unref()
  } catch (e) {
    return { error: `拉不起 Edge（profile=${PROFILE}）：` + String(e?.message || e) }
  }
  // 轮询等调试端口就绪
  const deadline = Date.now() + PROBE_MS
  while (Date.now() < deadline) {
    await sleep(400)
    version = await probe()
    if (version) return { version, launched: true }
  }
  return { error: `拉起后 ${Math.round(PROBE_MS / 1000)}s 内调试端口（127.0.0.1:${PORT}）没就绪（profile=${PROFILE}）` }
}

const PLATFORMS = {
  zhihu: {
    name: '知乎',
    url: (q) => `https://www.zhihu.com/search?type=content&q=${encodeURIComponent(q)}`,
    loginWalled: false,
  },
  bili: {
    name: 'B站',
    url: (q) => `https://search.bilibili.com/all?keyword=${encodeURIComponent(q)}`,
    loginWalled: false,
  },
  xhs: {
    name: '小红书',
    url: (q) => `https://www.xiaohongshu.com/search_result?keyword=${encodeURIComponent(q)}&source=web_explore_feed`,
    loginWalled: true,
  },
  douyin: {
    name: '抖音',
    url: (q) => `https://www.douyin.com/search/${encodeURIComponent(q)}`,
    loginWalled: true,
  },
  web: {
    name: '网页',
    url: (q) => `https://www.bing.com/search?q=${encodeURIComponent(q)}&count=20`,
    loginWalled: false,
  },
}

function getJson(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      let d = ''
      res.on('data', (c) => (d += c))
      res.on('end', () => { try { resolve(JSON.parse(d)) } catch (e) { reject(new Error('CDP 返回解析失败: ' + d.slice(0, 120))) } })
    }).on('error', reject)
  })
}

function parseArgs(argv) {
  const out = { query: '', per: 10, platforms: Object.keys(PLATFORMS), json: false }
  for (let i = 2; i < argv.length; i += 1) {
    const a = argv[i]
    if (a === '--query' || a === '-q') out.query = argv[++i] || ''
    else if (a === '--per') out.per = Math.max(1, Math.min(30, Number(argv[++i]) || 10))
    else if (a === '--platforms') out.platforms = String(argv[++i] || '').split(',').map((s) => s.trim()).filter(Boolean)
    else if (a === '--json') out.json = true
  }
  return out
}

/** 极简 CDP 会话：一个 tab 的 evaluate/navigate。 */
function connect(wsUrl) {
  const ws = new WebSocket(wsUrl)
  let nextId = 1
  const pending = new Map()
  const events = []
  const ready = new Promise((resolve, reject) => {
    ws.addEventListener('open', () => resolve())
    ws.addEventListener('error', (e) => reject(new Error('WebSocket 连接失败: ' + (e.message || 'error'))))
  })
  ws.addEventListener('message', (message) => {
    let msg
    try { msg = JSON.parse(message.data) } catch { return }
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id)
      pending.delete(msg.id)
      if (msg.error) reject(new Error(msg.error.message || 'CDP error'))
      else resolve(msg.result)
      return
    }
    events.push(msg)
  })
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const id = nextId++
    pending.set(id, { resolve, reject })
    ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }))
  })
  return { ws, send, events, ready }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** 在页面里跑一段表达式（runtime evaluate，await promise）。 */
async function evaluate(conn, sessionId, expression) {
  const result = await conn.send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true,
    timeout: 20000,
  }, sessionId)
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.text || '页面脚本报错')
  return result.result?.value
}

/**
 * 在页面里跑抽取。每个平台用专属选择器（通用 a 标签噪声太大：导航/热榜会被混进来）。
 * 返回 [{ title, url, snippet }]。
 */
function extractorScript(platform, per) {
  const scrollAndWait = `
    const wait = (ms) => new Promise(r => setTimeout(r, ms));
    for (let i = 0; i < 2; i++) { window.scrollBy(0, 900); await wait(700); }
    const norm = (s) => String(s || '').replace(/\\s+/g, ' ').trim();
    const uniq = [];
    const seen = new Set();
    const push = (title, url, snippet) => {
      title = norm(title); snippet = norm(snippet);
      if (!title || title.length < 3 || !url || seen.has(url)) return;
      seen.add(url);
      uniq.push({ title: title.slice(0, 140), url, snippet: snippet.slice(0, 200) });
    };
  `
  if (platform === 'zhihu') {
    return `(async () => {
      ${scrollAndWait}
      // 未登录时知乎搜索页会懒渲染；先抓问题/专栏正文链接
      for (const a of document.querySelectorAll('a[href*="/question/"], a[href*="zhuanlan.zhihu.com/p/"], a[href*="/answer/"]')) {
        const href = a.href || '';
        if (!/zhihu\\.com\\/(question|answer)\\/|zhuanlan\\.zhihu\\.com\\/p\\//i.test(href)) continue;
        if (/\\/(question|answer)\\/(\\d+)\\/?$/.test(href) === false && !/zhuanlan/i.test(href)) continue;
        const box = a.closest('div, li, section, article') || a;
        push(a.title || a.innerText || a.textContent, href, box.innerText || '');
      }
      return uniq.slice(0, ${per * 3});
    })()`
  }
  if (platform === 'bili') {
    return `(async () => {
      ${scrollAndWait}
      for (const card of document.querySelectorAll('.bili-video-card, .video-list-item, .bili-video-card__wrap')) {
        const a = card.querySelector('a[href*="/video/"]');
        if (!a) continue;
        const tit = card.querySelector('.bili-video-card__info--tit, .video-name, .bili-video-card__info--tit a, h3');
        const desc = card.querySelector('.bili-video-card__info--desc, .bili-video-card__stats, .bili-video-card__info--author');
        push((tit && tit.innerText) || a.title || a.innerText, a.href, (desc && desc.innerText) || '');
      }
      return uniq.slice(0, ${per * 3});
    })()`
  }
  if (platform === 'web') {
    return `(async () => {
      ${scrollAndWait}
      for (const li of document.querySelectorAll('#b_results > li.b_algo')) {
        const a = li.querySelector('h2 a, h2');
        const p = li.querySelector('.b_caption p, .b_algoSlug, p');
        if (!a) continue;
        push(a.innerText || a.textContent, a.href || '', (p && p.innerText) || '');
      }
      return uniq.slice(0, ${per * 3});
    })()`
  }
  // xhs / douyin：未登录时按通用规则尽量抓，抓不到就由调用方如实报登录墙
  const filterRule = platform === 'xhs' ? 'xiaohongshu\\\\.com\\\\/(explore|discovery\\\\/item)' : 'douyin\\\\.com\\\\/(video|note)'
  return `(async () => {
    ${scrollAndWait}
    for (const a of document.querySelectorAll('a[href]')) {
      if (!new RegExp('${filterRule}', 'i').test(a.href || '')) continue;
      const box = a.closest('div, li, section, article') || a;
      push(a.title || a.innerText || a.textContent, a.href, box.innerText || '');
    }
    return uniq.slice(0, ${per * 3});
  })()`
}

const PLATFORM_FILTERS = {
  zhihu: (u) => /zhihu\.com\/(question|p|answer|search|zhuanlan|hot)/i.test(u),
  bili: (u) => /(bilibili\.com\/video|bilibili\.com\/read|search\.bilibili\.com\/(video|all))/i.test(u) || /^https:\/\/www\.bilibili\.com\/video\//i.test(u),
  xhs: (u) => /xiaohongshu\.com\/(explore|search_result|discovery\/item)/i.test(u),
  douyin: (u) => /douyin\.com\/(video|search|user|note)/i.test(u),
  web: (u) => /^https?:\/\//i.test(u) && !/bing\.com|microsoft\.com|msn\.com/i.test(u),
}

async function searchOne(conn, platformId, query, per) {
  const cfg = PLATFORMS[platformId]
  const info = { platform: platformId, name: cfg.name, ok: false, error: '', items: [] }
  let targetId = ''
  try {
    const target = await conn.send('Target.createTarget', { url: 'about:blank' })
    targetId = target.targetId
    const attached = await conn.send('Target.attachToTarget', { targetId, flatten: true })
    const sid = attached.sessionId
    await conn.send('Page.enable', {}, sid)
    await conn.send('Runtime.enable', {}, sid)
    await conn.send('Page.navigate', { url: cfg.url(query) }, sid)
    // 等页面把结果渲染出来：最多 12 秒，每 1.5 秒探一次 a 数量或登录墙
    let raw = []
    const deadline = Date.now() + 12000
    while (Date.now() < deadline) {
      await sleep(1500)
      try {
        raw = await evaluate(conn, sid, extractorScript(platformId, per))
      } catch { raw = [] }
      if (Array.isArray(raw) && raw.length >= 3) break
    }
    const filter = PLATFORM_FILTERS[platformId] || (() => true)
    const seen = new Set()
    for (const item of Array.isArray(raw) ? raw : []) {
      if (!item || !item.url || !filter(item.url)) continue
      if (seen.has(item.url)) continue
      seen.add(item.url)
      info.items.push(item)
      if (info.items.length >= per) break
    }
    info.ok = info.items.length > 0
    if (!info.ok) {
      const body = await evaluate(conn, sid, 'document.body ? document.body.innerText.slice(0, 300) : ""').catch(() => '')
      info.error = cfg.loginWalled ? `未登录/登录墙（页面开头：${String(body || '').slice(0, 80).replace(/\n/g, ' ')}）` : '没抽到结果（页面结构可能变了）'
    }
  } catch (error) {
    info.error = String(error.message || error).slice(0, 200)
  } finally {
    if (targetId) { try { await conn.send('Target.closeTarget', { targetId }) } catch {} }
  }
  return info
}

async function main() {
  const args = parseArgs(process.argv)
  if (!args.query) {
    console.error('用法: node tools/multi-search.mjs --query "关键词" [--per 10] [--platforms zhihu,bili,xhs,douyin,web] [--json]')
    process.exit(2)
  }
  // ★ A7：确保检索通道就绪（探 9222 → 没起就后台拉起已登录 profile 的 Edge，再连）
  const ready = await ensureCDP()
  if (!ready.version) {
    const msg = '通道未就绪：' + (ready.error || '连不上调试端口')
    if (args.json) {
      console.log(JSON.stringify({ query: args.query, per: args.per, ok: false, error: msg, results: [] }, null, 2))
      return
    }
    console.error(msg)
    process.exit(1)
  }
  const version = ready.version
  console.error('[CDP] ' + (version.Browser || 'Edge') + (ready.launched ? '（已自动拉起）' : ''))
  // 直接用 CDP 返回的 ws 地址（Edge 可能监听 [::1] 或 127.0.0.1，别自己改协议串）
  const wsUrl = String(version.webSocketDebuggerUrl || '')
  const conn = connect(wsUrl)
  await conn.ready

  const results = []
  for (const id of args.platforms) {
    if (!PLATFORMS[id]) continue
    process.stderr.write(`[${PLATFORMS[id].name}] 搜索中… `)
    const one = await searchOne(conn, id, args.query, args.per)
    // ★ 进度一律走 stderr：--json 的 stdout 必须是纯净 JSON，否则调用方（插件 index.js）解析不了。
    console.error(one.ok ? `拿到 ${one.items.length} 条` : `失败：${one.error}`)
    results.push(one)
  }
  try { conn.ws.close() } catch {}

  if (args.json) {
    console.log(JSON.stringify({ query: args.query, per: args.per, results }, null, 2))
    return
  }
  console.log('')
  for (const one of results) {
    console.log(`===== ${one.name}（${one.items.length} 条）=====`)
    if (!one.ok) { console.log(`  ✗ ${one.error}`); continue }
    one.items.forEach((item, i) => {
      console.log(`${i + 1}. ${item.title}`)
      console.log(`   ${item.url}`)
      if (item.snippet) console.log(`   ${item.snippet.slice(0, 120)}`)
    })
  }
}

// 只有「直接当脚本跑」才执行 main；被 import（单测拿 findEdge）时不跑。
const __isMain = (() => {
  try { return import.meta.url === pathToFileURL(process.argv[1] || '').href } catch { return false }
})()
if (__isMain) {
  main().catch((error) => { console.error('multi-search 失败:', error.message || error); process.exit(1) })
}
