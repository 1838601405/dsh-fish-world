// 群聊多模态组装层：`message.images` → userContent 数组的回归判据。
//
// ══ 为什么单开这条 ══
// 2026-11-28 验收指出：判据 4 的两条「真跑」测的是 `api.reply({messages:[手写多模态]})`，
// 那验的是「chat-api 收到数组后原样转发、且不带 tools」——
// **真正修的断点在 deliverViaChatApi 的组装层**（index.js 里 imageUrls → userContent），
// 那一层原先没有任何测试。谁以后动这段，帧会再次静默丢，而 28 条判据照样全绿。
//
// 做法照 deliver-channel.test.mjs：扫闭包源码。不启 DSH、不起服务。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const src = readFileSync('lib/index.js', 'utf8')

/** 取 `deliverViaChatApi` 的函数体（到下一个同缩进函数为止，自适长）。 */
function bodyOf(fnName) {
  const i = src.indexOf(`async function ${fnName}`)
  assert.ok(i > 0, `要能找到 ${fnName}`)
  const m = /\n  (?:async )?function /g
  m.lastIndex = i
  const nx = m.exec(src)
  return src.slice(i, nx ? nx.index : i + 16000)
}

const body = bodyOf('deliverViaChatApi')

test('断点存在：从 message.images 收集 data: URL', () => {
  assert.match(body, /message\.images/, '要读 message.images（帧从 qq-inbox 挂在这里）')
  // ★ 源码是 `/^data:image\//`，正则字面量里的反斜杠要一并匹配到
  assert.match(body, /\^data:image\\?\//, '只认 data:image/ 开头的（群聊帧就是 data URL）')
})

test('有图时 content 是数组，且含 image_url 块', () => {
  // 组装形态：text 块 + 若干 image_url 块
  assert.match(body, /type:\s*'text'/, '有图时要有 text 块')
  assert.match(body, /type:\s*'image_url'/, '有图时要有 image_url 块')
  assert.match(body, /image_url:\s*\{\s*url/, 'image_url 的形状要对（{ url }）')
})

test('无图时 content 保持纯字符串（原有行为一个字不能变）', () => {
  // 三元表达式：有图 → 数组；没图 → text 本身
  assert.match(body, /imageUrls\.length\s*\?/, '要有「有没有图」的分支')
  assert.match(body, /:\s*text\b/, '没图时回落成字符串 text')
})

test('★ 不许往请求里塞 tools（多模态不等于把手交出去）', () => {
  assert.doesNotMatch(body, /tools\s*:/, '群聊请求体里绝不能出现 tools 字段')
})

test('组装的 messages 仍然把 userContent 作为 user 的 content', () => {
  assert.match(body, /role:\s*'user'/, '要有 user 消息')
  assert.match(body, /content:\s*userContent/, 'user 的 content 必须是组装出来的那个')
})

test('本地路径的图仍被忽略（不因为要支持多模态就去读文件）', () => {
  // 边界：只处理 data: URL，本地路径那条路原来就只发纯文本，不算退步
  const filter = body.slice(body.indexOf('const imageUrls'), body.indexOf('const imageUrls') + 400)
  // ★ 源码里那行是 `/^data:image\//`，正则字面量带反斜杠 —— 匹配时要写成 \\/ 才对
  assert.match(filter, /data:image\\?\//, '过滤条件要写死 data: URL')
  assert.doesNotMatch(filter, /readFileSync|File\(/, '组装层不该读文件（页面层不许 I/O）')
})
