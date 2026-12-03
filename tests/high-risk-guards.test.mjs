// 高危动作补守卫（2026-12-04 工单「面板入口补齐」项 3）
//
// 判据（能红）：
//   ① 不带 confirm → 428 needConfirm；
//   ② 带 confirm:<动作名> → 200 执行（qzone-comment / notes-delete 走真 handler）；
//   ③ security.confirmActions=false → 不拦、直接执行。
import assert from 'node:assert/strict'
import test from 'node:test'
import { buildRoutes } from '../lib/http.mjs'

function fakeRoles() {
  const current = { id: 'default', name: '鱼', avatar: '', hasImage: false }
  return { current: () => current, list: () => [current], summary: () => ({ current, roles: [current], count: 1 }) }
}
function response() {
  return {
    statusCode: 0, headers: {}, body: '',
    writeHead(code, headers) { this.statusCode = code; this.headers = headers },
    end(v) { this.body = String(v || '') },
    json() { return JSON.parse(this.body) },
  }
}
function request({ method = 'POST', url = '/', remoteAddress = '127.0.0.1', body = null } = {}) {
  return {
    method, url, socket: { remoteAddress },
    async *[Symbol.asyncIterator]() { if (body != null) yield Buffer.from(JSON.stringify(body)) },
  }
}

function build({ confirmActions = true, commentResult = { ok: true, content: '已评论' } } = {}) {
  const commented = []
  const removed = []
  const routes = buildRoutes({
    loader: { status: async () => ({}), list: () => [] },
    market: { links: async () => ({ ok: true, items: [] }), install: async () => ({ ok: true }) },
    qq: {}, roles: fakeRoles(),
    configStore: { getConfig: () => ({ qzone: { panelAct: true }, security: { confirmActions } }) },
    platforms: { gate: () => ({ ok: true }) },
    qzone: {
      like: async () => ({ ok: true, content: '已点赞' }),
      comment: async (p) => { commented.push(p); return commentResult },
    },
    notesStore: {
      list: () => [],
      save: (b) => ({ ok: true, id: b.id }),
      move: (b) => ({ ok: true }),
      remove: (b) => { removed.push(b.id); return { ok: true, removed: b.id } },
    },
    world: {},
  })
  const byPath = Object.fromEntries(routes.map((r) => [r.path, r]))
  return { byPath, commented, removed }
}

test('判据① 不带 confirm → 428 needConfirm（qzone-comment / notes-delete / 记忆 forget）', async () => {
  const { byPath } = build()
  const cases = [
    ['/dsh-fish-world/qzone/act', { action: 'comment', uin: '1', tid: '2', text: 'hi' }],
    ['/dsh-fish-world/fishworld/notes/delete', { id: 'n1' }],
    ['/dsh-fish-world/memory/action', { id: 'm1', action: 'forget' }],
  ]
  for (const [path, body] of cases) {
    const res = response()
    await byPath[path].handler(request({ url: path, body }), res)
    assert.equal(res.statusCode, 428, path + ' 不带 confirm 应 428')
    assert.equal(res.json().needConfirm, true, path + ' 应标 needConfirm')
  }
})

test('判据② 带 confirm:<动作名> → 200 执行（qzone-comment / notes-delete）', async () => {
  const { byPath, commented, removed } = build()
  const c = response()
  await byPath['/dsh-fish-world/qzone/act'].handler(request({
    url: '/dsh-fish-world/qzone/act',
    body: { action: 'comment', uin: '1', tid: '2', text: 'hi', confirm: 'qzone-comment' },
  }), c)
  assert.equal(c.statusCode, 200)
  assert.equal(commented.length, 1, '带 confirm 应真的评论')

  const n = response()
  await byPath['/dsh-fish-world/fishworld/notes/delete'].handler(request({
    url: '/dsh-fish-world/fishworld/notes/delete', body: { id: 'n1', confirm: 'data-delete' },
  }), n)
  assert.equal(n.statusCode, 200)
  assert.deepEqual(removed, ['n1'], '带 confirm 应真的删')
})

test('判据②补充 点赞不需要确认（qzone-like 不在默认集合）', async () => {
  const { byPath } = build()
  const res = response()
  await byPath['/dsh-fish-world/qzone/act'].handler(request({
    url: '/dsh-fish-world/qzone/act', body: { action: 'like', uin: '1', tid: '2' },
  }), res)
  assert.equal(res.statusCode, 200, '点赞不该被拦')
})

test('判据③ confirmActions=false → 不拦、直接执行', async () => {
  const { byPath, commented, removed } = build({ confirmActions: false })
  const c = response()
  await byPath['/dsh-fish-world/qzone/act'].handler(request({
    url: '/dsh-fish-world/qzone/act', body: { action: 'comment', uin: '1', tid: '2', text: 'hi' },
  }), c)
  assert.equal(c.statusCode, 200, '开关关掉时评论不该被拦')
  assert.equal(commented.length, 1)

  const n = response()
  await byPath['/dsh-fish-world/fishworld/notes/delete'].handler(request({
    url: '/dsh-fish-world/fishworld/notes/delete', body: { id: 'n1' },
  }), n)
  assert.equal(n.statusCode, 200, '开关关掉时删笔记不该被拦')
  assert.deepEqual(removed, ['n1'])
})
