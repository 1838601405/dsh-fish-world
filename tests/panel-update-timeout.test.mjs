// 「更新检查」按钮修复：点了立刻有反馈、带硬超时、不卡界面。
// 面板是浏览器文件不能 import，这里 ① 读源码验接线 ② 把 getJSONWithTimeout 抽出来真跑。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'

const ROOT = join(import.meta.dirname, '..')
const UI = readFileSync(join(ROOT, 'ui', 'panel.js'), 'utf8')

/** 按名字抽出一个函数（花括号配平），返回其源码。 */
function extractFn(src, name) {
  const start = src.indexOf('function ' + name + '(')
  assert.ok(start > 0, '源码里要有 ' + name)
  let i = src.indexOf('{', start)
  let depth = 0
  for (; i < src.length; i++) {
    if (src[i] === '{') depth++
    else if (src[i] === '}') { depth--; if (depth === 0) return src.slice(start, i + 1) }
  }
  throw new Error('没找到 ' + name + ' 的结尾')
}

test('更新检查按钮：用独立忙标记 + 带超时的请求 + 点了先亮进度', () => {
  const src = extractFn(UI, 'getJSONWithTimeout')
  assert.match(src, /AbortController/, '超时要能 abort')
  assert.match(src, /查询超时/, '超时要有明确文案')

  // 按钮那段：必须用 doctorUpdateBusy（别和依赖检查抢 doctorBusy）、走 getJSONWithTimeout、先亮进度
  const btn = UI.slice(UI.indexOf("quietButton(state.doctorUpdateBusy ? '检查中…'"), UI.indexOf("quietButton(state.doctorUpdateBusy ? '检查中…'") + 900)
  assert.match(btn, /state\.doctorUpdateBusy = true/, '点击先置忙')
  assert.match(btn, /正在联网查新版…/, '点了立刻要能看到进度，别干等')
  assert.match(btn, /getJSONWithTimeout\('\/dsh-fish-world\/doctor\/update\?force=1',\s*\d{4,5}\)/, '查新版要走带超时的请求')
  assert.doesNotMatch(btn, /state\.doctorBusy = true/, '不该再占用共享的 doctorBusy')
})

test('getJSONWithTimeout：请求一直不返回 ⇒ 超时 reject（不会无限转圈）', async () => {
  const factory = new Function('fetch', 'readError', extractFn(UI, 'getJSONWithTimeout') + '\nreturn getJSONWithTimeout')
  const never = () => new Promise(() => {}) // 永不 resolve，模拟卡死的网络
  const fn = factory(never, () => Promise.reject(new Error('x')))
  await assert.rejects(() => fn('/x', 80), /查询超时/, '超时要如实 reject')
})

test('getJSONWithTimeout：正常返回 ⇒ 拿到 json', async () => {
  const factory = new Function('fetch', 'readError', extractFn(UI, 'getJSONWithTimeout') + '\nreturn getJSONWithTimeout')
  const goodFetch = () => Promise.resolve({ ok: true, json: () => Promise.resolve({ ok: true, counts: { total: 3 } }) })
  const fn = factory(goodFetch, () => Promise.reject(new Error('x')))
  const d = await fn('/x', 5000)
  assert.equal(d.ok, true)
  assert.equal(d.counts.total, 3)
})

test('getJSONWithTimeout：HTTP 非 200 ⇒ 抛后端给的错（原文照抄）', async () => {
  const factory = new Function('fetch', 'readError', extractFn(UI, 'getJSONWithTimeout') + '\nreturn getJSONWithTimeout')
  const badFetch = () => Promise.resolve({ ok: false })
  const readError = () => Promise.resolve(new Error('后端 500：磁盘读不了'))
  const fn = factory(badFetch, readError)
  await assert.rejects(() => fn('/x', 5000), /后端 500/)
})
