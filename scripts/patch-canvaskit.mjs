// CanvasKit 本地化补丁（A22 · 2026-12-07）。
//
// 为什么要有它：`flutter build web` 生成的 flutter_bootstrap.js 默认让 CanvasKit
// 从 https://www.gstatic.com/flutter-canvaskit/<engine>/... 拉（每开一次面板两次外部
// 往返，大陆网络常年慢/被墙）。构建产物里本来就带本地 canvaskit/，这里改成相对
// base href 的 `canvaskit/`，只走本机。
//
// 为什么变体必须显式写 full：`scripts/release.mjs` 会 prune 掉 `canvaskit/chromium`，
// 只留 full 那一份。不写 full，Chromium 系浏览器（Chrome/Edge）会去请求
// `canvaskit/chromium/canvaskit.js` —— 那个文件被删了，面板直接白屏。
//
// 为什么还要动 Service Worker 的清单：老浏览器已经装了旧 SW，把旧
// flutter_bootstrap.js 缓存在 flutter-app-cache 里。只改 js 不改 SW，老 profile 永远
// 发缓存里那份（补丁等于没打）。把 RESOURCES 里 flutter_bootstrap.js 两处哈希换成
// 固定标记，浏览器就认为 SW 脚本变了 → 装新 SW → activate 时按 manifest 差异丢掉
// 旧 bootstrap → 从网络取打过补丁的那份。实测：老 profile 刷第 2 次起生效。
//
// ⚠ `flutter build web` / `node scripts/release.mjs` 会覆盖这两个文件 —— 重建之后
//   再跑一次本脚本：`npm run web:canvaskit`
import { readFileSync, writeFileSync } from 'node:fs'

const BOOTSTRAP = new URL('../ui/fishworld/flutter_bootstrap.js', import.meta.url)
const SERVICE_WORKER = new URL('../ui/fishworld/flutter_service_worker.js', import.meta.url)
const MARK = 'dshpatch-20261207-canvaskit-local'
const LOAD = '_flutter.loader.load({'
const CONFIG = "  config: { canvasKitBaseUrl: 'canvaskit/', canvasKitVariant: 'full' },"
const BOOTSTRAP_NOTE = [
  '// ★ dsh-fish-world 补丁（A22 · 2026-12-07）：本文件是 `flutter build web` 自动生成的，重建会覆盖。',
  '//   下面 loader 的 config 让 canvaskit 走本地 canvaskit/（不再从 gstatic 拉）。',
  '//   ⚠ 重建后跑 `npm run web:canvaskit` 重打。',
].join('\n')
const SW_NOTE = [
  '// ★ dsh-fish-world 补丁（A22 · 2026-12-07）：本文件是 `flutter build web` 自动生成的，重建会覆盖。',
  '//   下面 flutter_bootstrap.js 的哈希被换成固定标记，不是改产物内容 —— 是让「已经装过旧 SW 的',
  '//   浏览器」认出脚本变了 ⇒ 装新 SW ⇒ activate 时丢掉旧 bootstrap 缓存，重新取打过 canvaskit',
  '//   本地化的那份（否则老 profile 永远发旧缓存，补丁等于没打）。',
  '//   ⚠ 重建后跑 `npm run web:canvaskit` 重打。',
].join('\n')

const actions = []

// ---------- 1. flutter_bootstrap.js ----------
function patchBootstrap() {
  let s = readFileSync(BOOTSTRAP, 'utf8')
  const i = s.lastIndexOf(LOAD)
  if (i < 0) throw new Error('flutter_bootstrap.js: 找不到 ' + LOAD)
  const call = s.slice(i, s.indexOf('});', i) + 3)
  let changed = false
  if (!/canvasKitBaseUrl/.test(call)) {
    // 只加 config：loader.load 会拿它当 `config`，L() 里读 canvasKitBaseUrl。
    s = s.slice(0, i + LOAD.length) + '\n' + CONFIG + s.slice(i + LOAD.length)
    changed = true
  } else if (!/canvasKitVariant/.test(call)) {
    // 旧版补丁只加了 baseUrl：补上 full（否则 Chromium 请求被 prune 掉的 chromium 变体）。
    s = s.replace(/config:\s*\{\s*canvasKitBaseUrl:\s*['"]canvaskit\/['"]\s*\}/, "config: { canvasKitBaseUrl: 'canvaskit/', canvasKitVariant: 'full' }")
    changed = true
  }
  if (!s.startsWith('// ★ dsh-fish-world 补丁')) {
    s = BOOTSTRAP_NOTE + '\n' + s
    changed = true
  }
  if (changed) writeFileSync(BOOTSTRAP, s, 'utf8')
  actions.push(changed ? 'bootstrap: patched' : 'bootstrap: already patched')
}

// ---------- 2. flutter_service_worker.js ----------
function patchServiceWorker() {
  let s = readFileSync(SERVICE_WORKER, 'utf8')
  let changed = false
  if (!s.includes(MARK)) {
    const before = s
    s = s.replace(/"flutter_bootstrap\.js":\s*"[^"]*"/, '"flutter_bootstrap.js": "' + MARK + '"')
    s = s.replace(/"flutter_bootstrap\.js\.gz":\s*"[^"]*"/, '"flutter_bootstrap.js.gz": "' + MARK + '-gz"')
    if (s === before) throw new Error('flutter_service_worker.js: 找不到 flutter_bootstrap.js 清单项')
    changed = true
  }
  if (!s.startsWith('// ★ dsh-fish-world 补丁')) {
    s = SW_NOTE + '\n' + s
    changed = true
  }
  if (changed) writeFileSync(SERVICE_WORKER, s, 'utf8')
  actions.push(changed ? 'service worker: patched' : 'service worker: already patched')
}

patchBootstrap()
patchServiceWorker()
for (const line of actions) console.log(line)
