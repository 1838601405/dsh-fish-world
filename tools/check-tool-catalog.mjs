// A14 重启后自检（纯本地）
// 用法：node tools/check-tool-catalog.mjs [端口]
// 端口默认 56896；不带端口只做文件级检查，带上就顺带打一次 /world/tools。
import { readFileSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'

const root = fileURLToPath(new URL('..', import.meta.url))
const results = []
const ok = (name, pass, detail = '') => results.push({ name, pass, detail })

// ── 文件就位 ──
const catalogPath = join(root, 'data', '工具清单.json')
ok('data/工具清单.json 存在', existsSync(catalogPath))
let tools = []
if (existsSync(catalogPath)) {
  try {
    const j = JSON.parse(readFileSync(catalogPath, 'utf8'))
    tools = Array.isArray(j.tools) ? j.tools : []
    ok('清单能解析且有条目', tools.length > 0, `${tools.length} 条`)
    ok('每条都有 example（可照抄）', tools.every((t) => String(t.example || '').includes('fish_world action=')))
    const raw = readFileSync(catalogPath, 'utf8')
    ok('清单无本机绝对路径', !/[A-Za-z]:\\\\|[A-Za-z]:\//.test(raw))
  } catch (e) {
    ok('清单能解析', false, String(e?.message || e))
  }
}

// ── 代码接线 ──
const toolSrc = existsSync(join(root, 'lib', 'tool.mjs')) ? readFileSync(join(root, 'lib', 'tool.mjs'), 'utf8') : ''
ok('ACTIONS 有 tools/tool-info/tool-install',
  /'tools', 'tool-info', 'tool-install'/.test(toolSrc))
ok('有 cutout 分支', /action === 'cutout'/.test(toolSrc))

const httpSrc = existsSync(join(root, 'lib', 'http.mjs')) ? readFileSync(join(root, 'lib', 'http.mjs'), 'utf8') : ''
ok('有 /world/tools 路由', /path: `\$\{prefix\}\/tools`/.test(httpSrc))

const idxSrc = existsSync(join(root, 'lib', 'index.js')) ? readFileSync(join(root, 'lib', 'index.js'), 'utf8') : ''
ok('工具摘要进常驻系统提示（判据11）', /fish-world-tools/.test(idxSrc))

// ── 可选：真打一次 ──
const port = process.argv[2]
if (port) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/dsh-fish-world/world/tools`)
    const j = await res.json()
    ok(`GET /world/tools 通（${port}）`, j.ok === true, `items=${(j.items || []).length}`)
  } catch (e) {
    ok(`GET /world/tools 通（${port}）`, false, '连不上 —— DSH 还没重启？')
  }
}

let bad = 0
for (const r of results) {
  if (!r.pass) bad += 1
  console.log(`${r.pass ? '✓' : '✖'} ${r.name}${r.detail ? '  — ' + r.detail : ''}`)
}
console.log(`\n${results.length - bad}/${results.length} 绿`)
if (bad) process.exit(1)
if (!port) console.log('文件与接线都对。要验运行实例：node tools/check-tool-catalog.mjs <端口>（重启 DSH 后）')
