// transcribe 动作 · 单测（A13 第二批）
// 用假的 asr + 假的沙箱，不真跑 python / 模型。
import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, writeFileSync, existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createTranscribe } from '../lib/transcribe.mjs'

function mkSandbox(root) {
  return {
    root: () => root,
    resolveInside(text, opts = {}) {
      if (text.includes('..') || /^[A-Za-z]:/.test(text)) throw new Error('越界')
      const abs = join(root, text)
      if (opts.forWrite) return abs
      if (opts.mustExist && !existsSync(abs)) throw new Error('不存在')
      return abs
    },
  }
}

const OK_ASR = {
  status: async () => ({ found: true, python: 'py', version: '1.2.1', error: '' }),
  transcribe: async () => ({
    ok: true, usable: true, reason: '',
    lines: [{ from: 0, to: 2.5, text: '你好世界' }, { from: 2.5, to: 5.2, text: '这是测试' }],
    language: 'zh', model: 'small',
  }),
}

test('正常：给出带时间戳文本，落盘鱼箱「鱼的产出」，含预览/时长/分段数', async () => {
  const root = mkdtempSync(join(tmpdir(), 'tr-'))
  writeFileSync(join(root, 'a.wav'), 'x')
  const tr = createTranscribe({ sandbox: mkSandbox(root), world: { root: () => root }, asr: OK_ASR, now: () => 0 })
  const r = await tr.run({ input: 'a.wav' })
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.ok(existsSync(r.output), '要落盘')
  const txt = readFileSync(r.output, 'utf8')
  assert.match(txt, /\[00:00 --> 00:02\]|\[0:00 --> 0:02\]|--> 00:02/, '要带时间戳')
  assert.match(txt, /你好世界/)
  assert.ok(r.preview.includes('你好'), '预览')
  assert.equal(r.segments, 2)
  assert.ok(r.duration > 5)
})

test('缺 input ⇒ 明确报错（不假成功）', async () => {
  const root = mkdtempSync(join(tmpdir(), 'tr-'))
  const tr = createTranscribe({ sandbox: mkSandbox(root), world: { root: () => root }, asr: OK_ASR })
  const r = await tr.run({})
  assert.equal(r.ok, false)
  assert.match(r.error, /需要 input/)
})

test('非音频/视频扩展名 ⇒ 报错', async () => {
  const root = mkdtempSync(join(tmpdir(), 'tr-'))
  writeFileSync(join(root, 'a.txt'), 'x')
  const tr = createTranscribe({ sandbox: mkSandbox(root), world: { root: () => root }, asr: OK_ASR })
  const r = await tr.run({ input: 'a.txt' })
  assert.equal(r.ok, false)
  assert.match(r.error, /不是音频\/视频/)
})

test('缺 faster-whisper ⇒ 如实报缺（status.found=false）', async () => {
  const root = mkdtempSync(join(tmpdir(), 'tr-'))
  writeFileSync(join(root, 'a.wav'), 'x')
  const asr = { status: async () => ({ found: false, error: '没装 faster-whisper' }) }
  const tr = createTranscribe({ sandbox: mkSandbox(root), world: { root: () => root }, asr })
  const r = await tr.run({ input: 'a.wav' })
  assert.equal(r.ok, false)
  assert.match(r.error, /语音识别不可用|faster-whisper/)
})

test('转写不可信（usable=false）⇒ 报 reason，不落盘假文本', async () => {
  const root = mkdtempSync(join(tmpdir(), 'tr-'))
  writeFileSync(join(root, 'a.wav'), 'x')
  const asr = {
    status: async () => ({ found: true }),
    transcribe: async () => ({ ok: true, usable: false, reason: '重复幻觉', lines: [{ from: 0, to: 1, text: '啊' }] }),
  }
  const tr = createTranscribe({ sandbox: mkSandbox(root), world: { root: () => root }, asr })
  const r = await tr.run({ input: 'a.wav' })
  assert.equal(r.ok, false)
  assert.match(r.error, /不可信/)
})
