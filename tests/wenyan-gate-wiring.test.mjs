// 判据⑤：文言成品仍走现有出口闸 + ai-echo（2026-12-01 工单）
//
// 这条最容易被写成「我说它过闸了」——所以这里**真读代码**证明：
//   1. deliverViaChatApi 的发送用的是 qq.send / qq.sendTextBatch；
//   2. 这两个函数在 index.js 里被 outboundGate.wrap 包过；
//   3. 我的 tryWenyanRelay 只返回文本，不自己发消息（不含 qq.send 调用）。
// 三条都是**源码级断言**，任何一条被改掉就会红。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const SRC = readFileSync(join(HERE, '..', 'lib', 'index.js'), 'utf8')

test('判据⑤-1：发送走 qq.send / qq.sendTextBatch（不是自建 HTTP）', () => {
  assert.ok(/await qq\.sendTextBatch\(chatKey, parts\)/.test(SRC), '找不到 sendTextBatch 调用')
  assert.ok(/await qq\.send\(chatKey, \[\{ type: 'text', text: parts\[0\] \}\]\)/.test(SRC), '找不到 send 调用')
})

test('判据⑤-2：这两个函数被 outboundGate.wrap 包过', () => {
  assert.ok(
    /qq\.send = outboundGate\.wrap\(qq\.send\.bind\(qq\)\)/.test(SRC),
    'qq.send 没被出口闸包住 —— 成品会绕过闸',
  )
  assert.ok(
    /qq\.sendTextBatch = outboundGate\.wrap\(qq\.sendTextBatch\.bind/.test(SRC),
    'qq.sendTextBatch 没被出口闸包住',
  )
})

test('判据⑤-3：tryWenyanRelay 只产文本，不自己发消息', () => {
  const start = SRC.indexOf('async function tryWenyanRelay')
  assert.ok(start > 0, '找不到 tryWenyanRelay')
  // 取到下一个顶层函数定义为止
  const end = SRC.indexOf('async function deliverViaChatApi', start)
  assert.ok(end > start, '找不到函数结束位置')
  const body = SRC.slice(start, end)
  assert.ok(!/qq\.send\b/.test(body), 'tryWenyanRelay 里直接调了 qq.send —— 绕过了出口闸')
  assert.ok(!/qq\.sendTextBatch\b/.test(body), 'tryWenyanRelay 里直接调了 sendTextBatch')
  assert.ok(/return finished/.test(body), '正常路径应当返回成品文本，交给调用方去发')
})

test('判据⑤-4：ai-echo 在链路内先拦一道（返回 null，不发）', () => {
  const start = SRC.indexOf('async function tryWenyanRelay')
  const end = SRC.indexOf('async function deliverViaChatApi', start)
  const body = SRC.slice(start, end)
  assert.ok(/detectAiEcho\(finished\)/.test(body), '链路里没有 ai-echo 判定')
  assert.ok(/echo\.hit\)\s*return 回退\('ai-echo'/.test(body), 'ai-echo 命中后没有回退（会照发）')
})

test('判据⑥：所有失败分支都返回 null（绝不返回文言稿）', () => {
  const start = SRC.indexOf('async function tryWenyanRelay')
  const end = SRC.indexOf('async function deliverViaChatApi', start)
  const body = SRC.slice(start, end)
  // 回退函数本身返回 null
  assert.ok(/const 回退 = \(step, why\) => \{[\s\S]*?return null[\s\S]*?\}/.test(body), '回退函数不返回 null')
  // 关键断言：**没有任何一条 return 直接吐出文言稿变量**。
  // （比「数 return 个数」稳：回退闭包里也有 return null，数个数会误伤。）
  assert.ok(!/return\s+wenyan\b/.test(body), '把文言稿直接 return 出去了 —— 工单三·6 明令禁止')
  assert.ok(!/return\s+String\(draft\.text/.test(body), '把第一段原文直接返回了')
  // 正常路径只返回成品
  assert.ok(/return finished\b/.test(body), '正常路径应当返回成品')
  // 每个校验点后面都要能落到回退
  for (const step of ['保真①', '保真②', '风格', 'ai-echo']) {
    assert.ok(body.includes(`回退('${step}'`), `缺少 ${step} 的回退分支`)
  }
})

test('判据⑧：开关每次现读配置（热生效，不用重启）', () => {
  const start = SRC.indexOf('function shouldRelayThis')
  const end = SRC.indexOf('async function tryWenyanRelay', start)
  const body = SRC.slice(start, end)
  assert.ok(/configStore\.getConfig\(\)\?\.qq\?\.outbound\?\.wenyanRelay/.test(body), '开关不是现读配置')
  // 不能缓存到模块级变量
  assert.ok(!/^let\s+.*wenyanRelay/m.test(body), '开关被缓存成模块变量 ⇒ 不会热生效')
})
