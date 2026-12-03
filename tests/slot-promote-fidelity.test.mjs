// 待审转正保真 · 能红的测试（2026-12-03 · 工单「语料与自我改进闭环」P1）
//
// 这条盯的是一个真缺陷：promotePending 原来只把 semantic/tags 传给 makeSlotAsync，
// candidate 里的 trigger / response / publicTopic 全丢了 ⇒
//   · 转正后「该怎么说」是空串（说法槽变哑巴）
//   · publicTopic 默认 false ⇒ 私聊被 privacy 硬过滤掉，槽永远召不回
// 判据：待审候选带着这些字段 → 转正后 K 表里的槽必须原样带上。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createSlotStore } from '../lib/slots.mjs'
import { promotePending } from '../lib/slot-propose.mjs'
import { fallbackEncoder } from '../lib/slot-encoder.mjs'

const ENC = fallbackEncoder() // 只验字段保真，向量用兜底即可（不走真模型）

test('转正保真：trigger/response/publicTopic 不能丢', async () => {
  const root = mkdtempSync(join(tmpdir(), 'promote-'))
  try {
    const store = createSlotStore({ rootDir: root })
    store.addPending({
      vId: 'corpus-说累',
      kind: '事实',
      semantic: '主人说累时怎么接',
      trigger: ['好累', '累死'],
      response: '今天辛苦了，就趁着现在好好放松一下吧。',
      tags: { 场景: '累' },
      source: '语料-二创台词',
      person: '',
      at: '2026-12-03T00:00:00.000Z',
      publicTopic: true,
    })
    const got = await promotePending({ store, vIds: ['corpus-说累'], encoder: ENC })
    assert.equal(got.promoted.length, 1, '应该转正 1 条：' + got.skipped.join('；'))

    const slots = store.loadK()
    assert.equal(slots.length, 1)
    const s = slots[0]
    assert.equal(s.response, '今天辛苦了，就趁着现在好好放松一下吧。', 'response 丢了 ⇒ 说法槽变哑巴')
    assert.deepEqual(s.trigger, ['好累', '累死'], 'trigger 丢了 ⇒ 字面通道命中不了')
    assert.equal(s.publicTopic, true, 'publicTopic 丢了 ⇒ 私聊被隐私过滤，槽永远召不回')
    assert.equal(s.semantic, '主人说累时怎么接')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
