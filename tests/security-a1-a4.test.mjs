// 安全同类问题二 · A1 隐私脱敏 + A4 秘密扫描（2026-12-02，判据能红）
import assert from 'node:assert/strict'
import test from 'node:test'
import { buildCloudBody } from '../lib/model-api.mjs'
import { redactForCloud, privacyHits } from '../lib/privacy-redact.mjs'
import { scanText } from '../lib/secret-scan.mjs'

test('A1：发云端 body 默认脱敏（手机/QQ 被打码，原文不出现）', () => {
  const body = buildCloudBody({
    model: 'deepseek-chat',
    system: '你是鱼',
    messages: [{ role: 'user', content: '我的手机号 13812345678，QQ: 123456789' }],
  })
  const blob = JSON.stringify(body)
  assert.ok(!blob.includes('13812345678'), '手机号泄漏进云端 payload')
  assert.ok(!blob.includes('123456789'), 'QQ号泄漏进云端 payload')
  assert.ok(blob.includes('[手机号]') && blob.includes('[QQ号]'), '应替换成占位标记')
})
test('A1：redactCloud=false 才放原文（开关可关，默认开）', () => {
  const one = buildCloudBody({ messages: [{ role: 'user', content: '手机 13812345678' }], redact: false })
  assert.ok(JSON.stringify(one).includes('13812345678'), '关掉时应保留原文')
})
test('A1：redactForCloud 打码 + privacyHits 报告命中类型', () => {
  assert.equal(redactForCloud('邮箱 a@b.com 电话 13900001111'), '邮箱 [邮箱] 电话 [手机号]')
  assert.ok(privacyHits('身份证 110101199001011234').includes('[身份证]'))
  assert.deepEqual(privacyHits('今天天气不错'), [])
})

test('A4：秘密扫描命中假 key / 手机号，干净文本放行，占位例外放行', () => {
  assert.ok(scanText('const apiKey = "sk-abcdefghijklmnopqrstuvwx"').length > 0, '假 key 应命中')
  assert.ok(scanText('联系电话 13812345678').length > 0, '手机号应命中')
  assert.equal(scanText('const x = 1').length, 0, '干净文本不该命中')
  assert.equal(scanText('apiKey = "your_key_here"').length, 0, '占位例外应放行')
})
