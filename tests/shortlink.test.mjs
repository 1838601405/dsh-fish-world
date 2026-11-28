// 短链重定向的判据：注入假 fetch，测「302 → 落地点带 BV → 取出 BV」这段逻辑。
//
// ★ 为什么这条以前测不了：`resolveBvid` 直接用全局 `fetch`，
//   只能等一条真短码才能验。把 fetch 做成可注入后，逻辑本身就能单测，
//   剩下只有「真实短码长什么样」这一点非要样本。
import assert from 'node:assert/strict'
import test from 'node:test'
import { createGroupFrameGrabber } from '../lib/group-frames.mjs'

/** 造一个假 fetch：只回 url，body 可取消。 */
function fakeFetch({ landed, throws = false, calls = [] } = {}) {
  return async (url, options) => {
    calls.push({ url, options })
    if (throws) throw new Error('网络断了')
    return {
      url: landed,
      body: { cancel: async () => {} },
      ok: true,
      status: 200,
      json: async () => ({ code: 0, data: {} }),
    }
  }
}

function grabber(fetchImpl) {
  return createGroupFrameGrabber({
    fetchImpl,
    // runner 不会用到（只测抠 BV 这一步）
    runner: { run: async () => ({ exitCode: 1 }) },
  })
}

test('直链里已有 BV：不发起重定向', async () => {
  const calls = []
  const g = grabber(fakeFetch({ landed: 'x', calls }))
  const bv = await g.resolveBvid('https://www.bilibili.com/video/BV1GNxz6YE1B')
  assert.equal(bv, 'BV1GNxz6YE1B')
  assert.equal(calls.length, 0, '有 BV 就直接用，不该多打一次网络')
})

test('裸 BV 号也认', async () => {
  const g = grabber(fakeFetch({}))
  assert.equal(await g.resolveBvid('BV1GNxz6YE1B 这个不错'), 'BV1GNxz6YE1B')
})

test('★ 短链：跟一次重定向，从落地点抠 BV', async () => {
  const calls = []
  const landed = 'https://www.bilibili.com/video/BV1uv411q7Mv?spm=abc'
  const g = grabber(fakeFetch({ landed, calls }))
  const bv = await g.resolveBvid('https://b23.tv/abc123')
  assert.equal(bv, 'BV1uv411q7Mv')
  assert.equal(calls.length, 1)
  assert.equal(calls[0].options.redirect, 'follow', '要跟着重定向走')
  assert.match(String(calls[0].options.headers['User-Agent']), /Mozilla/, '要带 UA，否则 B 站拒')
})

test('短链落地点没有 BV → 返回空串（不猜）', async () => {
  const g = grabber(fakeFetch({ landed: 'https://www.bilibili.com/bangumi/play/ep123' }))
  assert.equal(await g.resolveBvid('https://b23.tv/xyz'), '')
})

test('重定向过程抛错 → 返回空串，不炸', async () => {
  const g = grabber(fakeFetch({ throws: true }))
  assert.equal(await g.resolveBvid('https://b23.tv/xyz'), '')
})

test('非 B 站链接不去跟重定向（白名单外的不该发请求）', async () => {
  const calls = []
  const g = grabber(fakeFetch({ landed: 'x', calls }))
  assert.equal(await g.resolveBvid('https://example.com/video/BV1gnxz6ye1b'.replace('BV1gnxz6ye1b', 'none')), '')
  assert.equal(calls.length, 0, '不是 B 站域名就不要发请求')
})
