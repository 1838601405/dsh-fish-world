// 日志脱敏 · 单测（安全同类二 A2）
import test from 'node:test'
import assert from 'node:assert/strict'
import { redactLogText, redactLogEntry, redactSummary } from '../lib/log-sanitize.mjs'

test('手机号/邮箱/身份证/卡号/带标签 QQ 号都打码', () => {
  assert.equal(redactLogText('电话 13812345678'), '电话 [手机号]')
  assert.equal(redactLogText('邮箱 a.b@qq.com'), '邮箱 [邮箱]')
  assert.equal(redactLogText('证件 110101199001011234'), '证件 [身份证]')
  assert.equal(redactLogText('卡 6222 0202 0000 1234 567'), '卡 [卡号]')
  assert.equal(redactLogText('QQ号:123456789'), '[QQ号]')
  assert.equal(redactLogText('qq=457310173'), '[QQ号]')
})

test('正常数字/计数不误伤（裸 5-12 位数字不算 QQ 号）', () => {
  assert.equal(redactLogText('今天 12345 条消息'), '今天 12345 条消息')
  assert.equal(redactLogText('价格 9999 元'), '价格 9999 元')
  assert.equal(redactLogText('2026-12-03T00:00:00Z'), '2026-12-03T00:00:00Z')
})

test('redactLogEntry 只改指定字段、不改原对象', () => {
  const rec = { text: '电话 13800001111', url: 'https://x.com/a', count: 12, note: 'qq=12345678' }
  const out = redactLogEntry(rec)
  assert.equal(out.text, '电话 [手机号]')
  assert.equal(out.note, '[QQ号]')
  assert.equal(out.count, 12)
  assert.equal(rec.text, '电话 13800001111', '原对象被改了')
})

test('redactSummary 报命中类型', () => {
  const s = redactSummary('手机 13800001111，邮箱 a@b.com')
  assert.deepEqual(s.text, '手机 [手机号]，邮箱 [邮箱]')
  assert.equal(s.hits['[手机号]'], 1)
  assert.equal(s.hits['[邮箱]'], 1)
})
