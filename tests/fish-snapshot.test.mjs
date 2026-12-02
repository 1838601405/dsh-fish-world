import assert from 'node:assert/strict'
import test from 'node:test'
import { buildFishSnapshot } from '../lib/fish-snapshot.mjs'

test('动态快照：DSH 面板拿到的是当前鱼世界，不是旧构建', () => {
  const snap = buildFishSnapshot()
  assert.equal(snap.ok, true)
  assert.ok(Array.isArray(snap.roots) && snap.roots.length > 0)
  assert.equal(typeof snap.diary, 'object')
  assert.equal(typeof snap.memory, 'object')
  assert.equal(typeof snap.qq, 'object')
  assert.ok(Number(snap.diary.total) >= 0)
})

// ── 2026-12-02：设定页「存储位置显示旧路径」根因修复 ─────────────────
import { WORLD_ROOT_DEFAULT, DSH_HOME_DEFAULT } from '../lib/fish-snapshot.mjs'
import { join } from 'node:path'

test('roots[0] 是真世界根（worldRoot 打头，不是旧的 DSH-home\\鱼的世界）', () => {
  // 必红：把 makeCtx 默认 roots 顺序改回 [join(dshHome,'鱼的世界'), worldRoot] ⇒ 本条红
  const s = buildFishSnapshot({ worldRoot: 'D:\\大肥鱼\\鱼的世界' })
  assert.equal(s.roots[0], 'D:\\大肥鱼\\鱼的世界')
  // 默认（不传 worldRoot）第一位也必须是真根，不是 DSH-home 旧路径
  const d = buildFishSnapshot()
  assert.equal(d.roots[0], WORLD_ROOT_DEFAULT)
  assert.notEqual(d.roots[0], join(DSH_HOME_DEFAULT, '鱼的世界'))
  // 旧路径仍留作兜底读取（不丢）
  assert.ok(d.roots.includes(join(DSH_HOME_DEFAULT, '鱼的世界')))
})
