// 心情内置（lib/mood.mjs）判据 1 / 2 / 4 + 断档可见。
//   判据 1：停掉 dsh-feiyu-mood 之后心情卡照常显示，且 decay / judge 真写文件；
//   判据 2：手灌 1000 条 → 文件 ≤200KB，最旧的被丢（N 天 / 每天 M 条 / 字节上限三条都守）；
//   判据 4：迁移后首次显示 = 停用前最后一次（best 选择口径与旧 collectMood 同源）；
//   断档可见（主人 2026-11-24 定）：心情.json 不存在 = 已停用，绝不拿 state.json 的冻结值充数。
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import {
  MOOD_FILE,
  MOOD_MAX_BYTES,
  MOOD_MIGRATE_DAYS,
  MOOD_PER_DAY_MAX,
  MOOD_TIMELINE_DAYS,
  blankMood,
  createMoodWriter,
  decay,
  migrateLegacyMood,
  readMoodFile,
  writeMoodFile,
} from '../lib/mood.mjs'
import { buildFishSnapshot } from '../lib/fish-snapshot.mjs'

const DIMS = ['happy', 'calm', 'sweet', 'heartache', 'worry', 'sad', 'jealous']
const DAY = 86400000

function tempWorld() {
  const root = mkdtempSync(join(tmpdir(), 'fw-mood-world-'))
  const dshHome = mkdtempSync(join(tmpdir(), 'fw-mood-home-'))
  const moodDir = join(root, '鱼的状态', '心理')
  mkdirSync(moodDir, { recursive: true })
  return { root, dshHome, moodDir }
}

/** 面板读数（走真快照，不走内部函数 —— 判的是面板拿到的那份）。 */
function panelMood(root, dshHome) {
  return buildFishSnapshot({ roots: [root], dshHome }).mood
}

/** 假宿主：session/event + interval + llm，模型吐固定的判断结果。 */
function fakeHost(delta) {
  const handlers = new Map()
  let timer = null
  const llm = {
    stream: async function* () {
      yield { type: 'text-delta', text: JSON.stringify(delta) }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  }
  return {
    llm,
    get: (name) => (name === 'llm' ? llm : undefined),
    on: (name, fn) => {
      handlers.set(name, [...(handlers.get(name) || []), fn])
      return () => handlers.set(name, (handlers.get(name) || []).filter((f) => f !== fn))
    },
    interval: (fn, ms) => {
      timer = { fn, ms }
      return () => { timer = null }
    },
    emit: (name, ...args) => { for (const fn of handlers.get(name) || []) fn(...args) },
    timer: () => timer,
  }
}

const OWNER_SESSION = {
  id: 'sess-owner',
  requestHeader: () => ({ config: { provider: 'fake-provider', model: 'fake-model' } }),
}

function firstSentence(text) {
  const s = String(text || '').trim()
  return (s.match(/^.*?[。！？]/) || [s])[0].trim()
}

/* ── 判据 1 ─────────────────────────────────────────────────── */

test('判据1：心情卡读得到新文件，decay 与 judge 都真写进去', async () => {
  const { root, dshHome, moodDir } = tempWorld()
  const now = Date.now()

  const seed = blankMood(now)
  seed.mood = 60
  seed.dims.heartache = 30
  seed.dims.worry = 25
  seed.lastReason = '主人半天没理我，我心里有点沉。'
  seed.updatedAt = now
  seed.timeline.push({ at: now, mood: 60, delta: -2, reason: seed.lastReason, kind: '' })
  writeMoodFile(moodDir, seed, now)

  // ① 显示：形状逐字段与旧 collectMood 一致，且 disabled=false
  const view = panelMood(root, dshHome)
  assert.deepEqual(
    Object.keys(view),
    ['disabled', 'value', 'dims', 'reason', 'updatedAt', 'timeline', 'events'],
    '返回形状只许多一个 disabled，其余字段一个都不能变',
  )
  assert.equal(view.disabled, false)
  assert.equal(view.value, 60)
  assert.equal(view.dims.heartache, 30)
  assert.equal(view.reason, '主人半天没理我，我心里有点沉。')
  assert.equal(view.updatedAt, now)
  assert.deepEqual(Object.keys(view.timeline[0]), ['at', 'mood', 'delta'])
  assert.deepEqual(Object.keys(view.events[0]), ['at', 'delta', 'reason'])

  // ② decay：隔 6 小时（半衰期 12h）心情往基线走，并且落回文件
  const later = now + 6 * 3600000
  const state = readMoodFile(moodDir)
  decay(state, later)
  writeMoodFile(moodDir, state, later)
  assert.ok(state.mood > 60 && state.mood < 70, `6 小时后应回落到 60~70 之间，实际 ${state.mood}`)
  const afterDecay = panelMood(root, dshHome)
  assert.equal(afterDecay.value, state.mood, '面板读到的必须是刚写进去的值')
  assert.notEqual(afterDecay.value, 60)

  // ③ judge：走真实装配（session/event → 串行判断 → 写文件），模型是假的、结果固定
  const host = fakeHost({
    moodDelta: 9,
    dims: { happy: 6, calm: 2 },
    reason: '主人夸我那句，我当时尾巴就没忍住。',
    confidence: 90,
  })
  const world = { paths: () => ({ mood: moodDir }), ownerSession: () => 'sess-owner' }
  const writer = createMoodWriter({ ctx: host, world, logger: null })
  try {
    const before = readMoodFile(moodDir).mood
    host.emit('session/event', OWNER_SESSION, {
      type: 'user/message',
      data: { content: [{ type: 'text', text: '宝宝今天真棒' }], source: { kind: 'user' } },
    })
    host.emit('session/event', OWNER_SESSION, {
      type: 'assistant/message',
      data: { message: { content: [{ type: 'text', text: '哼，才不是特意帮你呢' }] } },
    })
    host.emit('session/event', OWNER_SESSION, {
      type: 'turn/end',
      data: { turn: 1, reason: { kind: 'completed' } },
    })
    await writer.drain()
    const judged = readMoodFile(moodDir)
    assert.ok(judged.mood > before, `judge 后心情要真涨（${before} → ${judged.mood}）`)
    assert.ok(
      judged.timeline.some((e) => String(e.reason).includes('尾巴')),
      '判断出来的那条要进时间线',
    )
    assert.equal(host.timer().ms > 0, true, '定时衰减要挂上（timer 已注入）')
    const shown = panelMood(root, dshHome)
    assert.equal(shown.value, judged.mood)
    assert.ok(shown.events.length >= 1)
  } finally {
    writer.dispose()
  }
})

/* ── 判据 2 ─────────────────────────────────────────────────── */

test('判据2：手灌 1000 条 → 文件 ≤200KB 且最旧被丢', () => {
  const { moodDir } = tempWorld()
  const now = Date.now()
  const oldestAt = now - 40 * DAY
  const state = blankMood(now)
  for (let i = 0; i < 1000; i += 1) {
    const at = oldestAt + Math.round((i * 40 * DAY) / 1000)
    state.timeline.push({
      at,
      mood: 50 + (i % 30),
      delta: (i % 5) - 2,
      reason: `第 ${i} 条：主人说了一句话，我当时心里动了一下，把这句原话记在这里，长度照抄真实记录的样子。`,
      kind: '',
    })
  }
  const written = writeMoodFile(moodDir, state, now)
  const size = statSync(join(moodDir, MOOD_FILE)).size
  assert.ok(size <= MOOD_MAX_BYTES, `文件 ${size}B 必须 ≤ ${MOOD_MAX_BYTES}B`)
  assert.equal(written.bytes, size)

  const back = JSON.parse(readFileSync(join(moodDir, MOOD_FILE), 'utf8'))
  assert.ok(back.timeline.length < 1000, `必须丢掉一批（剩 ${back.timeline.length}）`)
  assert.ok(back.timeline[0].at > oldestAt, '最旧的那条要被丢掉')
  assert.ok(back.timeline[0].at >= now - MOOD_TIMELINE_DAYS * DAY, '只留最近 N 天')
  const perDay = {}
  for (const e of back.timeline) {
    const key = new Date(e.at + 8 * 3600000).toISOString().slice(0, 10)
    perDay[key] = (perDay[key] || 0) + 1
  }
  for (const [day, n] of Object.entries(perDay)) {
    assert.ok(n <= MOOD_PER_DAY_MAX, `${day} 有 ${n} 条，超过每天上限 ${MOOD_PER_DAY_MAX}`)
  }
  // 窗口是「最近 N 天」，按日历切会跨到 N+1 个日（首尾各半个日），所以天花板是 (N+1)×M。
  assert.ok(back.timeline.length <= (MOOD_TIMELINE_DAYS + 1) * MOOD_PER_DAY_MAX, '总量不得超过 (N+1)×M')
})

test('判据2（字节上限单独生效）：天数与条数都合法时，200KB 仍要把最旧的挤出去', () => {
  const { moodDir } = tempWorld()
  const now = Date.now()
  const state = blankMood(now)
  // 一天 24 条、跨 14 天：按天数与条数一条都不该丢，但 reason 拉满后体积必然超标
  const total = MOOD_TIMELINE_DAYS * MOOD_PER_DAY_MAX
  for (let i = 0; i < total; i += 1) {
    const at = now - (total - i) * (DAY / MOOD_PER_DAY_MAX)
    state.timeline.push({ at, mood: 60, delta: 1, reason: '心情'.repeat(150), kind: '' })
  }
  writeMoodFile(moodDir, state, now)
  const size = statSync(join(moodDir, MOOD_FILE)).size
  assert.ok(size <= MOOD_MAX_BYTES, `文件 ${size}B 必须 ≤ ${MOOD_MAX_BYTES}B`)
  const back = JSON.parse(readFileSync(join(moodDir, MOOD_FILE), 'utf8'))
  assert.ok(
    back.timeline.length < total,
    `字节上限必须真的在裁（${back.timeline.length}/${total}），否则 200KB 这条是摆设`,
  )
})

/* ── 断档可见 ───────────────────────────────────────────────── */

test('断档可见：没有 心情.json 就是「已停用」，旧 state.json 一个值都不借', () => {
  const { root, dshHome, moodDir } = tempWorld()
  const now = Date.now()
  // 旧文件还在（上游已停、迁移还没跑）：面板必须说停用，不能显示冻结值
  writeFileSync(join(moodDir, 'state.json'), JSON.stringify({
    version: 2,
    moods: { __default__: { mood: 42, dims: { sad: 50 }, lastReason: '旧文件里的旧心情。', timeline: [{ at: now, mood: 42, delta: -1 }] } },
    lastActive: '__default__',
  }), 'utf8')

  const before = panelMood(root, dshHome)
  assert.equal(before.disabled, true)
  assert.equal(before.value, null)
  assert.deepEqual(before.dims, {})
  assert.equal(before.reason, '')
  assert.deepEqual(before.timeline, [])
  assert.deepEqual(before.events, [])

  // 迁移一落地就自动恢复显示
  assert.equal(migrateLegacyMood(moodDir, { now }).migrated, true)
  const after = panelMood(root, dshHome)
  assert.equal(after.disabled, false)
  assert.equal(after.value, 42)
})

/* ── 判据 4 ─────────────────────────────────────────────────── */

test('判据4：迁移后首次显示 = 停用前最后一次（备份留痕 + 幂等 + 只搬 7 天）', () => {
  const { root, dshHome, moodDir } = tempWorld()
  const now = Date.now()

  // 停用前面板显示的那条：有分维、时间线最长（旧 collectMood 的选择口径）
  const best = {
    mood: 63,
    dims: { happy: 40, calm: 12, sweet: 8, heartache: 20, worry: 15, sad: 5, jealous: 2 },
    lastReason: '主人刚哄完我，我心里还热着。',
    lastConfidence: 88,
    injectedFor: 0,
    lastNotedMood: 63,
    minor: false,
    kind: '',
    updatedAt: now - 60000,
    lastDecayAt: now - 60000,
    timeline: [
      { at: now - 10 * DAY, mood: 70, delta: 0, reason: '十天前那条，不该被搬过来。', dims: {} },
      { at: now - 3 * DAY, mood: 58, delta: -3, reason: '三天前主人加班到很晚。', dims: {} },
      { at: now - 3600000, mood: 63, delta: +3, reason: '主人刚才哄了我一句。', dims: {} },
    ],
  }
  const legacy = {
    version: 2,
    moods: {
      __default__: best,
      // 另一份全零但时间线更长的：不该被选中（避免挑到衰减记录）
      'other-session': { mood: 70, dims: { happy: 0, calm: 0, sweet: 0, heartache: 0, worry: 0, sad: 0, jealous: 0 }, lastReason: '', timeline: Array.from({ length: 9 }, (_, i) => ({ at: now - i * 1000, mood: 70, delta: 0 })) },
    },
    lastActive: '__default__',
  }
  writeFileSync(join(moodDir, 'state.json'), JSON.stringify(legacy), 'utf8')

  // 「停用前最后一次」用旧 collectMood 的选择逻辑在测试里独立算一遍（不用实现里那份）
  function oldCollectBest(raw) {
    const moods = raw && raw.moods && typeof raw.moods === 'object' ? raw.moods : {}
    let picked = null
    let score = -1
    for (const v of Object.values(moods)) {
      if (!v || typeof v !== 'object') continue
      const dsum = DIMS.reduce((sum, k) => sum + (Number(v.dims && v.dims[k]) || 0), 0)
      const len = Array.isArray(v.timeline) ? v.timeline.length : 0
      const s = dsum > 0 ? 100000 + len : len + (String(v.lastReason || '').trim() ? 1000 : 0)
      if (s > score) { score = s; picked = v }
    }
    return picked
  }
  const expected = oldCollectBest(legacy)
  assert.equal(expected.mood, 63, '测试选中的「停用前最后一次」必须是那份有分维的')

  // 迁移前：断档可见（disabled），不显示冻结值
  assert.equal(panelMood(root, dshHome).disabled, true)

  const result = migrateLegacyMood(moodDir, { now })
  assert.equal(result.ok, true)
  assert.equal(result.migrated, true)
  assert.equal(result.value, expected.mood)
  // 备份：带时间戳后缀，内容与旧文件逐字节一致
  assert.match(result.backup, /state\.json\.bak-\d{8}-\d{6}$/)
  assert.ok(existsSync(result.backup), '备份必须真的落盘')
  assert.equal(readFileSync(result.backup, 'utf8'), JSON.stringify(legacy))
  assert.ok(existsSync(join(moodDir, 'state.json')), '旧文件原样留着，迁移不删它')

  // 迁移后首次显示 = 停用前最后一次
  const after = panelMood(root, dshHome)
  assert.equal(after.disabled, false)
  assert.equal(after.value, expected.mood, '判据 4：数值必须一个不差')
  assert.equal(after.updatedAt, expected.updatedAt)
  assert.equal(after.reason, firstSentence(expected.lastReason))
  assert.equal(after.dims.heartache, 20)

  // 只搬最近 7 天：十天前那条丢掉，三天前与一小时前的留下
  const ages = after.timeline.map((e) => now - e.at)
  assert.equal(after.timeline.length, 2, `应只剩 7 天内的两条，实际 ${after.timeline.length}`)
  assert.ok(Math.max(...ages) <= MOOD_MIGRATE_DAYS * DAY + 60000, '最旧的那条（10 天前）必须被丢掉')

  // 衰减计时从迁移那一刻重新起算：刚迁完就跑 decay 不许把值抹回基线，
  // 否则「迁移后首次显示 = 停用前最后一次」当场作废（实测踩过：27 天的旧计时一进来直接归 70）。
  const migrated = readMoodFile(moodDir)
  decay(migrated, now + 60000)
  assert.equal(migrated.mood, expected.mood, '迁移后 1 分钟内的 decay 不许动数值')

  // 幂等：再跑一次直接跳过，文件一个字节都不动
  const textBefore = readFileSync(join(moodDir, MOOD_FILE), 'utf8')
  const again = migrateLegacyMood(moodDir, { now: now + 5000 })
  assert.equal(again.skipped, true)
  assert.equal(again.reason, 'already')
  assert.equal(readFileSync(join(moodDir, MOOD_FILE), 'utf8'), textBefore, '幂等：重复迁移不改文件')
})
