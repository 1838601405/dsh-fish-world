// B8 判据（2026-11-26 架构治理第一期）：区分「读不到主人 QQ」与「没绑主人」。
//
// 病根：读主人 QQ 用 try/catch 兜成空串 → shouldUseChatApi 里 `owner && u===owner`
// 不成立 → return true → **主人私聊也走 API**（没工具），而且没有任何痕迹。
// 表现像「她今天有点笨」，不会有人往权限上想。
//
// 三种情况必须分开：
//  ① 有 ownerQQ            → 正常判（绑了会话投会话，有手）
//  ② 没 ownerQQ 但绑了主人   → 异常，**必须留痕**（不许静默降级）
//  ③ 完全没绑主人           → 正常走 API，无痕
//
// 改红哪行会红：
//   · ownerRouteInfo 把「有会话没号」当正常 → ②红
//   · shouldUseChatApi 不认 ownerKnown → ②的路由红
//   · index.js 丢掉 activity 留痕 → 留痕断言红
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { shouldUseChatApi, ownerRouteInfo } from '../lib/chat-api.mjs'

const OWNER = '1838601405'

test('① 有 ownerQQ：主人私聊绑了会话 → 有手（不走 API）', () => {
  const info = ownerRouteInfo({ qqId: OWNER, sessionId: 'session-abc' })
  assert.equal(info.ownerQQ, OWNER)
  assert.equal(info.ownerKnown, true)
  assert.equal(info.issue, '', '正常情况不该有 issue')
  const api = shouldUseChatApi({
    kind: 'private', userId: OWNER, ownerQQ: info.ownerQQ,
    ownerSession: info.ownerSession, enabled: true, ownerKnown: info.ownerKnown,
  })
  assert.equal(api, false, '主人私聊绑了会话 → 投会话（有工具）')
})

test('① 有 ownerQQ：主人私聊没绑会话 → API 直回', () => {
  const info = ownerRouteInfo({ qqId: OWNER, sessionId: '' })
  assert.equal(info.ownerKnown, true)
  const api = shouldUseChatApi({
    kind: 'private', userId: OWNER, ownerQQ: info.ownerQQ,
    ownerSession: '', enabled: true, ownerKnown: info.ownerKnown,
  })
  assert.equal(api, true, '没绑会话 → API 直回')
})

test('② 读不到 ownerQQ 但有会话 → 判为异常并给 issue（必须留痕）', () => {
  const info = ownerRouteInfo({ qqId: '', sessionId: 'session-abc' })
  assert.equal(info.ownerKnown, false, '★ 有会话没号 = 读失败，不许当成正常')
  assert.match(info.issue, /读不到 QQ/, 'issue 要说清是读不到 QQ')
})

test('② listRelations 抛错 → 判为异常并带原文', () => {
  const info = ownerRouteInfo(null, 'EACCES people.json')
  assert.equal(info.ownerKnown, false)
  assert.match(info.issue, /抛错/)
  assert.match(info.issue, /EACCES/, '要带原文，别吞')
})

test('② 异常时路由走 API（无工具），不静默给手也不静默降级', () => {
  const info = ownerRouteInfo({ qqId: '', sessionId: 'session-abc' })
  const api = shouldUseChatApi({
    kind: 'private', userId: OWNER, ownerQQ: info.ownerQQ,
    ownerSession: info.ownerSession, enabled: true, ownerKnown: info.ownerKnown,
  })
  assert.equal(api, true, 'ownerKnown=false → 走无工具 API（调用方留痕）')
})

test('③ 完全没绑主人 → 正常走 API，且不算异常', () => {
  const info = ownerRouteInfo({ qqId: '', sessionId: '' })
  assert.equal(info.ownerKnown, true, '★ 没绑 ≠ 读失败，不该报异常')
  assert.equal(info.issue, '')
  const api = shouldUseChatApi({
    kind: 'private', userId: OWNER, ownerQQ: '', ownerSession: '',
    enabled: true, ownerKnown: info.ownerKnown,
  })
  assert.equal(api, true, '没绑主人 → API')
})

test('群聊永远不看 owner 三态（权限边界）', () => {
  const info = ownerRouteInfo(null, 'boom')
  assert.equal(shouldUseChatApi({
    kind: 'group', userId: OWNER, ownerQQ: '', ownerSession: '',
    enabled: true, ownerKnown: info.ownerKnown,
  }), true)
})

test('★ 留痕接线：index.js 异常时要写 activity（源码级）', () => {
  const src = readFileSync('lib/index.js', 'utf8')
  const i = src.indexOf('function shouldUseChatApi')
  assert.ok(i > 0)
  const body = src.slice(i, i + 1500)
  assert.match(body, /ownerRouteInfo\(/, '要经 ownerRouteInfo 判三态')
  assert.match(body, /activity\?\.append\?\.\(\{/, '★ 异常必须留痕到 activity，不许静默降级')
  assert.match(body, /kind: 'route'/, '留痕用 route 这一类，面板能区分')
  assert.match(body, /ownerKnown: info\.ownerKnown/, '三态要传进路由')
})
