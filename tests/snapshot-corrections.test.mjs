// 快照必须带上 growth.corrections / growth.stages（2026-12-04 修）
//
// 真 bug：collectGrowth 算了 corrections / stages，但 buildFishSnapshot 组装最终对象时漏掉
// ⇒ 面板「改口」卡永远 0（FishGrowth.fromJson 读的就是 growth.corrections）。
// 判据（能红）：纠正记录文件里有 2 条 → 快照 growth.corrections.total == 2；stages 非空。
import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { buildFishSnapshot } from '../lib/fish-snapshot.mjs'

function worldWithCorrections(rows) {
  const root = mkdtempSync(join(tmpdir(), 'snap-corr-'))
  const dir = join(root, '鱼的成长', '纠正记录')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'corrections.jsonl'), rows.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8')
  return root
}

test('判据：快照 growth.corrections 带出纠正记录（能红：组装漏字段 → 0）', () => {
  const root = worldWithCorrections([
    { type: 'entry', id: 'c1', at: '2026-12-03T09:00:00.000Z', day: '2026-12-03', scene: '看到别人嘴硬时', saidWrong: '这嘴硬得我有点想学', sayInstead: '行，你赢了。', count: 1, status: 'active' },
    { type: 'entry', id: 'c2', at: '2026-12-03T09:00:01.000Z', day: '2026-12-03', scene: '夸/评别人的梗时', saidWrong: '这梗玩得比我自己还顺', sayInstead: '比我会玩。', count: 1, status: 'active' },
  ])
  try {
    const s = buildFishSnapshot({ worldRoot: root })
    assert.ok(s.growth, '快照要有 growth 段')
    assert.equal(s.growth.corrections?.total, 2, 'growth.corrections 必须带出 2 条（漏了就是面板改口卡恒 0）')
    assert.equal(s.growth.corrections.items.length, 2)
    assert.equal(s.growth.corrections.items[0].sayInstead.length > 0, true, '该怎么说要带出来')
    assert.ok(Array.isArray(s.growth.stages) && s.growth.stages.length > 0, 'growth.stages 也要带出')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('反例：没有纠正记录文件 → corrections.total 0（不是崩）', () => {
  const root = mkdtempSync(join(tmpdir(), 'snap-empty-'))
  try {
    const s = buildFishSnapshot({ worldRoot: root })
    assert.equal(s.growth?.corrections?.total ?? 0, 0)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
