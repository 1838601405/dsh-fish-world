// 文言中转与「图片/多模态上下文」的边界（2026-12-01）
//
// ★ 实测发现的风险：deliverViaChatApi 里 userContent 在有图时是**多模态数组**
//   （text + image_url）。但 tryWenyanRelay 的第一段只把 `text` 送进去 ⇒
//   开着文言中转时，**这一轮的图看不到**，成品会答非所问。
//
// 判断：这是真实退化。处理方式（不扩大改动面）——
//   有图 ⇒ 不走文言中转（回退单段），保住图。
//   理由：工单要的是「换一种说法」，不是「换掉能不能看到图」。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const SRC = readFileSync(join(HERE, '..', 'lib', 'index.js'), 'utf8')

function 去注释(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^[ \t]*\/\/.*$/gm, '')
    .replace(/([^:])\/\/.*$/gm, '$1')
}

test('有图时不走文言中转（否则图丢了，成品答非所问）', () => {
  const start = SRC.indexOf('let reply = ')
  const end = SRC.indexOf('if (!reply)', start)
  assert.ok(start > 0 && end > start, '找不到 relay 分支')
  const branch = 去注释(SRC.slice(start, end))

  // 必须能看见 imageUrls（说明判断放在图片解析之后）
  assert.ok(
    /imageUrls\.length/.test(branch) || /!imageUrls\.length/.test(branch),
    'relay 分支没检查 imageUrls ⇒ 有图也会走两段，图会丢',
  )
})

test('imageUrls 在 relay 分支之前就已算出（顺序对）', () => {
  const imgPos = SRC.indexOf('const imageUrls =')
  const relayPos = SRC.indexOf('let reply = ')
  assert.ok(imgPos > 0 && relayPos > imgPos, 'imageUrls 必须在 relay 分支之前定义，否则判断不了')
})

test('单段那条仍然拿到完整 messages（含图）', () => {
  const start = SRC.indexOf('if (!reply)')
  const end = SRC.indexOf('if (!result.ok)', start)
  const block = 去注释(SRC.slice(start, end))
  assert.ok(/messages,/.test(block), '单段调用必须原样传 messages（里面有 userContent 的图）')
})
