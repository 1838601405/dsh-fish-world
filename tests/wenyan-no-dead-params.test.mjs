// 文言链路：不留「看起来有用其实没用」的参数（2026-12-01）
//
// ★ 为什么有这条：tryWenyanRelay 原来收 messages / cardRaw / chatKey，
//   但函数体里**一次都没用到**。留着会让人以为「第一段能看见聊天历史和图片」，
//   实际看不见 —— 这类假接口比缺功能更难查（看签名会以为接上了）。
//
// 判据：签名里出现的每个参数，函数体里都得真用到。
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

test('tryWenyanRelay 的每个参数都真被用到', () => {
  const start = SRC.indexOf('async function tryWenyanRelay(')
  const sigEnd = SRC.indexOf(') {', start)
  assert.ok(start > 0 && sigEnd > start, '找不到函数签名')

  const sig = 去注释(SRC.slice(start, sigEnd))
  const inner = sig.slice(sig.indexOf('{') + 1)
  const params = inner
    .split(',')
    .map((s) => s.trim().split(/[=\s]/)[0])
    .filter((s) => /^[a-zA-Z_$][\w$]*$/.test(s))
  assert.ok(params.length >= 3, `参数解析异常，只拿到 ${params.length} 个`)

  const bodyStart = sigEnd + 3
  const bodyEnd = SRC.indexOf('async function deliverViaChatApi', bodyStart)
  const body = 去注释(SRC.slice(bodyStart, bodyEnd))

  for (const p of params) {
    const uses = (body.match(new RegExp(`\\b${p}\\b`, 'g')) || []).length
    assert.ok(uses > 0, `参数 ${p} 在函数体里一次都没用到 —— 假接口，容易让人误以为接上了`)
  }
})

test('不再收 messages / cardRaw（它们会让人以为第一段看得到历史和图）', () => {
  const start = SRC.indexOf('async function tryWenyanRelay(')
  const sigEnd = SRC.indexOf(') {', start)
  const sig = 去注释(SRC.slice(start, sigEnd))
  assert.ok(!/\bmessages\b/.test(sig), '签名里还有 messages —— 它没被用，但会误导「历史接上了」')
  assert.ok(!/\bcardRaw\b/.test(sig), '签名里还有 cardRaw —— 同理')
})

test('调用点只传签名允许的参数', () => {
  const callStart = SRC.indexOf('await tryWenyanRelay({')
  assert.ok(callStart > 0, '找不到调用点')
  const callEnd = SRC.indexOf('})', callStart)
  const call = 去注释(SRC.slice(callStart, callEnd))
  for (const bad of ['messages', 'cardRaw', 'chatKey', 'kind']) {
    assert.ok(!new RegExp(`\\b${bad}\\b`).test(call), `调用点还在传 ${bad}（函数已不收，传了也是白传）`)
  }
})
