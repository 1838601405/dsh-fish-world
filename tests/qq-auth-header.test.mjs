// qq.call 的 Authorization 头（2026-12-04 · 工单「面板入口补齐」附：鱼日记停更排查）
//
// 真 bug：headers() 在模块顶层直接引用 `bridgePath`（那是 createQQ 里的 const），跨作用域取不到
// ⇒ ReferenceError 被 catch 吞 ⇒ 令牌永远读不到 ⇒ 对 NapCat(:3000) 全 401
// ⇒ qzone 日记/动态/点赞/评论、"鱼自己的 QQ 号" 全挂（鱼日记停更的根因）。
//
// 判据（能红）：桥配置里有「令牌」→ qq.call 请求必须带 `Authorization: Bearer <令牌>`；
//   去掉令牌 → 不带该头。用本地 HTTP 服务器抓 header，不碰外网。
import assert from 'node:assert/strict'
import test from 'node:test'
import { createServer } from 'node:http'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createQQ } from '../lib/qq.mjs'

/** 起一个迷你 OneBot：记下收到的 Authorization 头，回一个 ok 的 get_login_info。 */
async function withOneBot(fn) {
  const seen = []
  const server = createServer((req, res) => {
    seen.push(req.headers.authorization || '')
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ status: 'ok', retcode: 0, data: { user_id: 10086, nickname: '测试鱼' } }))
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const port = server.address().port
  try {
    return await fn({ port, seen })
  } finally {
    await new Promise((r) => server.close(r))
  }
}

function makeQQ(home, port) {
  return createQQ({
    home,
    config: () => ({ qq: { timeoutMs: 4000 } }),
    logger: { warn: () => {} },
    sandbox: null,
    astrbot: null,
    platforms: null,
  })
}

test('判据：桥配置有令牌 → qq.call 带 Authorization: Bearer <令牌>（能红：令牌读不到就 401）', async () => {
  delete process.env.DSH_ONEBOT_ACCESS_TOKEN // 别让环境变量掩盖 bug
  await withOneBot(async ({ port, seen }) => {
    const home = mkdtempSync(join(tmpdir(), 'qq-auth-'))
    try {
      writeFileSync(join(home, 'qq-bridge-config.json'), JSON.stringify({
        总开关: true, 试运行: false, NapCat: `http://127.0.0.1:${port}`, 令牌: 'tok-abc-123',
      }), 'utf8')
      const qq = makeQQ(home, port)
      const r = await qq.loginInfo()
      assert.equal(r.ok, true, '带令牌应能登录成功，实际：' + JSON.stringify(r))
      assert.equal(seen.length, 1)
      assert.equal(seen[0], 'Bearer tok-abc-123', '请求必须带 Authorization: Bearer <令牌>')
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  })
})

test('反例：桥配置没令牌 → 不带 Authorization（不该瞎加空头）', async () => {
  delete process.env.DSH_ONEBOT_ACCESS_TOKEN
  await withOneBot(async ({ port, seen }) => {
    const home = mkdtempSync(join(tmpdir(), 'qq-noauth-'))
    try {
      writeFileSync(join(home, 'qq-bridge-config.json'), JSON.stringify({
        总开关: true, 试运行: false, NapCat: `http://127.0.0.1:${port}`,
      }), 'utf8')
      const qq = makeQQ(home, port)
      await qq.loginInfo()
      assert.equal(seen[0], '', '没配令牌就不该带 Authorization 头')
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  })
})
