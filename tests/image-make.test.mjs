// make-image 判据（2026-12-05 主人「做个图」）。
// 真渲染：HTML → PNG，验证确实生成了 PNG（magic bytes），不是假成功。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { findEdge, renderHtmlToPng } from '../lib/image-make.mjs'

const EDGE = findEdge()
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47])

test('没有 HTML / 没有输出：如实报错，不假成功', async () => {
  assert.equal((await renderHtmlToPng({ html: '', outPath: 'x.png' })).ok, false)
  assert.equal((await renderHtmlToPng({ html: '<b>x</b>', outPath: '' })).ok, false)
})

test('真渲染：HTML → PNG 文件存在且是 PNG 魔数', { skip: EDGE ? false : '本机没 Edge' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'fw-mkimg-'))
  try {
    const out = join(dir, 'card.png')
    const html = '<!doctype html><html><head><meta charset="utf-8"><style>body{margin:0;width:400px;height:200px;background:#123;color:#fff}</style></head><body>测试</body></html>'
    const r = await renderHtmlToPng({ html, outPath: out, width: 400, height: 200 })
    assert.equal(r.ok, true, r.error || '')
    assert.equal(r.width, 400)
    assert.equal(r.height, 200)
    const buf = readFileSync(out)
    assert.ok(buf.length > 100, 'PNG 太小')
    assert.deepEqual(buf.subarray(0, 4), PNG_MAGIC, '不是 PNG 魔数')
  } finally {
    try { rmSync(dir, { recursive: true, force: true }) } catch {}
  }
})
