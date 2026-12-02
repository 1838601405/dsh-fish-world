// privacy-clean 工具 · 测试（A2：预览/归档/删除/回读）
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, utimesSync, rmSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const TOOL = join(fileURLToPath(new URL('.', import.meta.url)), '..', 'tools', 'privacy-clean.mjs')
const 根们 = []
function 临时根() { const d = mkdtempSync(join(tmpdir(), 'fw-pc-')); 根们.push(d); return d }
process.on('exit', () => { for (const d of 根们) { try { rmSync(d, { recursive: true, force: true }) } catch {} } })

function 造场景() {
  const root = 临时根()
  const archive = 临时根()
  // 旧残留（40 天前）
  const oldBak = join(root, '鱼的记忆', '知识库.json.bak-20260101')
  mkdirSync(join(root, '鱼的记忆'), { recursive: true })
  writeFileSync(oldBak, '{"old":1}', 'utf8')
  const old = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000)
  utimesSync(oldBak, old, old)
  // 新残留（今天）→ 不该被清
  const newTmp = join(root, '鱼的记忆', '知识库.json.tmp-123')
  writeFileSync(newTmp, 'tmp', 'utf8')
  // 业务数据 → 永远不碰
  const biz = join(root, '鱼的日记', '2026-12-03.md')
  mkdirSync(join(root, '鱼的日记'), { recursive: true })
  writeFileSync(biz, '今天很安静。', 'utf8')
  const bizOld = join(root, '鱼的日记', '2026-01-01.md')
  writeFileSync(bizOld, '旧日记也不该删。', 'utf8')
  utimesSync(bizOld, old, old)
  return { root, archive, oldBak, newTmp, biz, bizOld }
}

test('干跑：只列旧残留，不动文件', () => {
  const s = 造场景()
  const out = execFileSync(process.execPath, [TOOL, '--root', s.root, '--days', '30', '--archive', s.archive, '--json'], { encoding: 'utf8' })
  const r = JSON.parse(out)
  assert.equal(r.candidates, 1, '只该有 1 个旧残留候选：' + JSON.stringify(r))
  assert.equal(r.apply, false)
  assert.ok(existsSync(s.oldBak), '干跑删了文件！')
  assert.ok(existsSync(s.biz))
})

test('--apply：归档旧残留 + 删除原文件 + 业务数据不受影响', () => {
  const s = 造场景()
  const out = execFileSync(process.execPath, [TOOL, '--root', s.root, '--days', '30', '--archive', s.archive, '--apply', '--json'], { encoding: 'utf8' })
  const r = JSON.parse(out)
  assert.equal(r.archived, 1)
  assert.equal(r.deleted, 1)
  assert.equal(r.errors.length, 0, JSON.stringify(r.errors))
  assert.equal(existsSync(s.oldBak), false, '原文件没删')
  assert.equal(existsSync(s.newTmp), true, '新残留被误删了')
  assert.ok(existsSync(s.biz), '业务日记被删了')
  assert.ok(existsSync(s.bizOld), '旧日记被删了')
  // 归档里能找到对应文件
  const archived = execFileSync(process.execPath, ['-e', 'console.log(JSON.stringify(require("node:fs").readdirSync(process.argv[1],{recursive:true}).filter(x=>x.endsWith("知识库.json.bak-20260101"))))', r.archiveDir], { encoding: 'utf8' })
  assert.match(archived, /知识库\.json\.bak-20260101/)
})

test('世界根不存在 → exit 2', () => {
  let code = 0
  try {
    execFileSync(process.execPath, [TOOL, '--root', join(tmpdir(), 'definitely-not-here-' + Date.now())], { encoding: 'utf8' })
  } catch (e) { code = e.status }
  assert.equal(code, 2)
})
