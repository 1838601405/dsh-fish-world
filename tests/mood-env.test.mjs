// 心情内置的依赖降级（判据 3）与两个「停用可见」信号。
//   判据 3：env 体检不再报缺 dsh-feiyu-mood、不给安装提示；
//   断档显式（lead 2026-11-24 补）：dsh-fish-memory 还没内置，缺了照旧报；
//   信号：snapshot.memory.fishMemoryInstalled —— 面板「群友印象写入已停用」用。
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { DEPENDENCIES, checkEnvironment } from '../lib/env.mjs'
import { COMPANIONS } from '../lib/install.mjs'
import { MODPACK, SCOPE } from '../lib/hub.mjs'
import { buildFishSnapshot } from '../lib/fish-snapshot.mjs'

/** 一个什么都没装的干净 home。 */
function bareHome() {
  const home = mkdtempSync(join(tmpdir(), 'fw-mood-env-'))
  mkdirSync(join(home, 'profiles', 'desktop', 'node_modules'), { recursive: true })
  writeFileSync(
    join(home, 'profiles', 'desktop', 'package.json'),
    JSON.stringify({ name: 'desktop', dependencies: {} }),
    'utf8',
  )
  return home
}

test('判据3：env 体检不再报缺 dsh-feiyu-mood，也不提示安装它', () => {
  const home = bareHome()
  try {
    const env = checkEnvironment({ home, profile: 'desktop' })
    assert.equal(env.missing.includes('dsh-feiyu-mood'), false, '已内置，不该算缺失')
    assert.ok(!env.hints.some((hint) => String(hint.command || '').includes('feiyu-mood')), '不该给安装命令')
    assert.ok(!env.warnings.some((line) => String(line).includes('dsh-feiyu-mood')), '警告里不该点它的名')

    const mood = env.packages.find((item) => item.name === 'dsh-feiyu-mood')
    assert.ok(mood, '包清单里仍要列出来（面板要显示「已内置」）')
    assert.equal(mood.inlined, true)
    assert.equal(mood.found, true, '内置 = 已就位')
    assert.equal(mood.version, 'inlined', '没装包时如实标 inlined，别显示成未安装')

    // 记忆也内置了（2026-11-24，lib/memory-write.mjs）：不再算缺失，也不提示装。
    // 原来这里是「断档显式：记忆还没内置，缺了照旧报」——写入端补上后那条作废。
    assert.equal(env.missing.includes('dsh-fish-memory'), false, '记忆已内置，不该算缺失')
    assert.ok(!env.hints.some((hint) => String(hint.command || '').includes('dsh-fish-memory')), '不该给安装命令')
    const mem = env.packages.find((item) => item.name === 'dsh-fish-memory')
    assert.ok(mem, '包清单里仍要列出来（面板要显示「已内置」）')
    assert.equal(mem.inlined, true)
    assert.equal(mem.found, true, '内置 = 已就位')
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('判据3：依赖清单里 dsh-feiyu-mood 不再是安装前置', () => {
  // env.mjs 的条目要标 inlined（体检当已就位）
  const dep = DEPENDENCIES.find((item) => item.name === 'dsh-feiyu-mood')
  assert.ok(dep, '条目保留：面板要显示「已内置」')
  assert.equal(dep.inlined, true)
  // install.mjs 的一键安装清单里要摘掉（否则一键装又把它装回来）
  assert.ok(!COMPANIONS.some((item) => item.name === 'dsh-feiyu-mood'), '一键安装不再装它')
  // hub.mjs 的账本：能力已并进鱼世界，上游落成「接管」，状态页只靠鱼世界自己
  const mod = MODPACK.find((item) => item.name === 'dsh-feiyu-mood')
  assert.equal(mod.role, 'absorbed')
  const fish = MODPACK.find((item) => item.name === 'dsh-fish-world')
  assert.ok(fish.capabilities.includes('mood'), 'mood 能力位在鱼世界名下')
  const status = SCOPE.flatMap((group) => group.items).find((item) => item.id === 'status')
  assert.deepEqual(status.by, ['dsh-fish-world'], '状态页不再点名 dsh-feiyu-mood')
})

test('信号：snapshot.memory.fishMemoryInstalled 说记忆通道装没装', () => {
  const root = mkdtempSync(join(tmpdir(), 'fw-mood-sig-'))
  const home = mkdtempSync(join(tmpdir(), 'fw-mood-sig-home-'))
  mkdirSync(join(root, '鱼的状态', '心理'), { recursive: true })

  // 没装 → 面板据此显示「群友印象写入已停用」
  assert.equal(buildFishSnapshot({ roots: [root], dshHome: home }).memory.fishMemoryInstalled, false)

  // 装了（在 profile 的 node_modules 里放一个真包）→ 照常写入
  const pkgDir = join(home, 'profiles', 'desktop', 'node_modules', 'dsh-fish-memory')
  mkdirSync(pkgDir, { recursive: true })
  writeFileSync(join(pkgDir, 'package.json'), JSON.stringify({ name: 'dsh-fish-memory', version: '1.0.0' }), 'utf8')
  assert.equal(buildFishSnapshot({ roots: [root], dshHome: home }).memory.fishMemoryInstalled, true)
})
