// A14 工具目录 —— 判据 1/2/3/4/7/9/5（清单/探测/安装注入，不真 pip）
import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { createToolCatalog, tokenize } from '../lib/tool-catalog.mjs'

const CATALOG = {
  version: 1,
  tools: [
    { id: 'builtin-x', name: 'X', summary: 's', kind: 'builtin', needs: [], use: { action: 'x', params: [] }, example: 'fish_world action=x' },
    { id: 'cutout', name: '抠图', summary: '抠图', kind: 'python', needs: [{ type: 'python-pkg', name: 'rembg' }], install: { windows: 'python -m pip install --user rembg' }, use: { action: 'cutout', params: ['input'] }, example: 'fish_world action=cutout input="素材/图.png"', docs: 'docs/工具/cutout.md' },
  ],
}
function tmpCatalog(obj) {
  const d = mkdtempSync(join(tmpdir(), 'a14-'))
  const p = join(d, 'c.json')
  writeFileSync(p, typeof obj === 'string' ? obj : JSON.stringify(obj))
  return { d, p }
}

test('判据1：列出全部条目，每条带状态', () => {
  const { d, p } = tmpCatalog(CATALOG)
  try {
    const probe = (n) => (n.name === 'rembg' ? { ok: false, detail: '缺 python 包 rembg' } : { ok: true, detail: '' })
    const c = createToolCatalog({ catalogPath: p, probe })
    const r = c.list()
    assert.equal(r.items.length, 2)
    assert.equal(r.items.find((x) => x.id === 'builtin-x').status, '可用')
    assert.equal(r.items.find((x) => x.id === 'cutout').status, '缺依赖')
  } finally { rmSync(d, { recursive: true, force: true }) }
})

test('判据2/3：缺依赖写「缺什么」；tool-info 有安装命令/参数/示例/docs', () => {
  const { d, p } = tmpCatalog(CATALOG)
  try {
    const probe = () => ({ ok: false, detail: '缺 python 包 rembg' })
    const c = createToolCatalog({ catalogPath: p, probe })
    const info = c.info('cutout')
    assert.equal(info.ok, true)
    assert.equal(info.ready, false)
    assert.match(info.missing[0].detail, /rembg/)
    assert.equal(info.install.windows, 'python -m pip install --user rembg')
    assert.deepEqual(info.use.params, ['input'])
    assert.match(info.example, /fish_world action=cutout/)
    assert.equal(info.docs, 'docs/工具/cutout.md')
  } finally { rmSync(d, { recursive: true, force: true }) }
})

test('判据4：安装失败原文照抄，不假成功；需 confirm', async () => {
  const { d, p } = tmpCatalog(CATALOG)
  try {
    const c = createToolCatalog({ catalogPath: p, probe: () => ({ ok: true, detail: '' }), runInstall: async () => ({ code: 2, stdout: '', stderr: 'ERROR: No matching distribution' }) })
    const noConfirm = await c.install('cutout')
    assert.equal(noConfirm.ok, false)
    assert.equal(noConfirm.needConfirm, true)
    const fail = await c.install('cutout', { confirm: true })
    assert.equal(fail.ok, false)
    assert.match(fail.error, /No matching distribution/)
    assert.match(fail.error, /退出码 2/)
  } finally { rmSync(d, { recursive: true, force: true }) }
})

test('判据7：清单缺失/损坏 → 空列表+说明，不崩', () => {
  const goodPath = join(mkdtempSync(join(tmpdir(), 'a14-')), 'nope.json')
  const c1 = createToolCatalog({ catalogPath: goodPath, probe: () => ({ ok: true }) })
  const r1 = c1.list()
  assert.equal(r1.ok, true)
  assert.deepEqual(r1.items, [])
  assert.match(r1.error, /读不到|清单/)

  const { d, p } = tmpCatalog('{ not json ')
  try {
    const c2 = createToolCatalog({ catalogPath: p, probe: () => ({ ok: true }) })
    const r2 = c2.list()
    assert.equal(r2.ok, true)
    assert.deepEqual(r2.items, [])
    assert.match(r2.error, /JSON/)
  } finally { rmSync(d, { recursive: true, force: true }) }
})

test('判据9：每条都有可照抄示例', () => {
  const { d, p } = tmpCatalog(CATALOG)
  try {
    const c = createToolCatalog({ catalogPath: p, probe: () => ({ ok: true }) })
    for (const it of c.list().items) assert.match(it.example, /fish_world action=/, it.id + ' 缺示例')
  } finally { rmSync(d, { recursive: true, force: true }) }
})

test('判据5：真清单 data/工具清单.json 无本机绝对路径', () => {
  const real = fileURLToPath(new URL('../data/工具清单.json', import.meta.url))
  const text = readFileSync(real, 'utf8')
  assert.doesNotMatch(text, /[A-Za-z]:\\\\|[A-Za-z]:\//, '不许出现盘符绝对路径')
  assert.doesNotMatch(text, /\/Users\/|\/home\//, '不许出现 unix 家目录绝对路径')
  // 用真实清单能 load 通
  const c = createToolCatalog({ catalogPath: real, probe: () => ({ ok: true }) })
  assert.ok(c.list().items.length >= 3)
})

test('tokenize：尊重引号，不按空格硬切', () => {
  assert.deepEqual(tokenize('python -m pip install --user "rembg[cpu]"'), ['python', '-m', 'pip', 'install', '--user', 'rembg[cpu]'])
})

test('判据11：summaryLine 列出工具名，空清单返回空串（不改既有 prompt）', () => {
  const { d, p } = tmpCatalog(CATALOG)
  try {
    const c = createToolCatalog({ catalogPath: p, probe: () => ({ ok: true }) })
    const line = c.summaryLine()
    assert.match(line, /你可以用这些工具/)
    assert.match(line, /抠图\(cutout\)/)
    assert.match(line, /action=tools/)
  } finally { rmSync(d, { recursive: true, force: true }) }
  // 清单坏 → 空串
  const c2 = createToolCatalog({ catalogPath: join(tmpdir(), 'nope-none.json'), probe: () => ({ ok: true }) })
  assert.equal(c2.summaryLine(), '')
})

test('判据12：摘要带「听到什么用哪个」的触发表（冷启动能找到 cutout）', () => {
  const withTrigger = {
    version: 1,
    tools: [
      { id: 'cutout', name: '抠图', summary: 's', kind: 'python', needs: [], trigger: '抠图/去背景', example: 'fish_world action=cutout' },
    ],
  }
  const { d, p } = tmpCatalog(withTrigger)
  try {
    const c = createToolCatalog({ catalogPath: p, probe: () => ({ ok: true }) })
    const line = c.summaryLine()
    // 反例：把 triggers 那段删掉 ⇒ 找不到「听到这些就用对应工具」，本 test 红
    assert.match(line, /听到这些就用对应工具/, '要有触发场景段')
    assert.match(line, /抠图\/去背景→cutout/, '说法要映射到动作名')
  } finally { rmSync(d, { recursive: true, force: true }) }
})

test('判据12：真实清单里 cutout 带 trigger（她能对上「帮我抠这张图」）', () => {
  const real = fileURLToPath(new URL('../data/工具清单.json', import.meta.url))
  const j = JSON.parse(readFileSync(real, 'utf8'))
  const cutout = j.tools.find((t) => t.id === 'cutout')
  assert.ok(cutout, '清单里要有 cutout')
  assert.match(String(cutout.trigger || ''), /抠图/, 'cutout 要带「抠图」触发词')
})
