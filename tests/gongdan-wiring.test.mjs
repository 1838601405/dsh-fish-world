// 鱼的工单 · 接线判据（2026-12-01）
//
// 判据 5（群聊不触发 + 私聊阳性对照）、判据 6（开关关=现状逐字一致）、
// 判据 7（失败不打扰聊天）。都读源码断言，因为接线点在 index.js / tool.mjs 里。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

import { normalizeConfig } from '../lib/config.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const SRC = readFileSync(join(HERE, '..', 'lib', 'index.js'), 'utf8')
const TOOL = readFileSync(join(HERE, '..', 'lib', 'tool.mjs'), 'utf8')

/** 剥注释再判（这条坑踩过三次了）。 */
function 去注释(s) {
  return s
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^[ \t]*\/\/.*$/gm, '')
    .replace(/([^:])\/\/.*$/gm, '$1')
}

test('判据6a：开关默认开，关掉能关（白名单只有 enabled）', () => {
  assert.equal(normalizeConfig({}).qq.gongdan.enabled, true, '默认必须开（工单七）')
  assert.equal(normalizeConfig({ qq: { gongdan: { enabled: false } } }).qq.gongdan.enabled, false)
  // 白名单：别的键一律丢
  const withJunk = normalizeConfig({ qq: { gongdan: { enabled: true, hack: 'x', path: '/etc' } } })
  assert.deepEqual(Object.keys(withJunk.qq.gongdan), ['enabled'], '多出来的键必须被丢掉')
})

test('判据6b：开关关着时，tryGongdan 第一句就返回（不碰盘、不读世界根）', () => {
  const fn = 去注释(SRC.slice(SRC.indexOf('function tryGongdan'), SRC.indexOf('function shouldRelayThis')))
  // 开关判断必须在最前面（在拿世界根之前）
  const 开关位置 = fn.indexOf('gongdanOn()')
  const 根位置 = fn.indexOf('world.root()')
  assert.ok(开关位置 > 0, '找不到开关判断')
  assert.ok(根位置 > 开关位置, '开关判断必须在读世界根之前 —— 关着时不该碰任何东西')
})

test('判据5a：私聊才接，群聊在 receive 里就被挡（不进 tryGongdan）', () => {
  const recv = 去注释(SRC.slice(SRC.indexOf('async receive(raw)'), SRC.indexOf('async send(reply)')))
  assert.ok(/\/\^private:\//.test(recv), 'receive 里必须只看 private: 前缀')
  assert.ok(/tryGongdan\(/.test(recv), 'receive 里要调 tryGongdan')
  // 群聊不该出现在这个分支里
  assert.ok(!/group:/.test(recv), 'receive 的工单分支不该提 group')
})

test('判据5b：日记接线只在正式日记上试（待确认的不落工单）', () => {
  const seg = 去注释(TOOL.slice(TOOL.indexOf('appendDiary'), TOOL.indexOf('const diary = {')))
  assert.ok(/maybeCreateTicket\(/.test(seg), '日记侧要调 maybeCreateTicket')
  assert.ok(/!record\?\.suggestion/.test(seg), '必须排除待确认日记（suggestion 为真不落工单）')
})

test('判据7：接线处都有 try 包着，失败不往外抛', () => {
  const recv = 去注释(SRC.slice(SRC.indexOf('async receive(raw)'), SRC.indexOf('async send(reply)')))
  // receive 里那一段必须有 try/catch
  assert.ok(/try \{[\s\S]*?tryGongdan[\s\S]*?\} catch/.test(recv), 'receive 里的工单调用要 try 包住')

  const toolSeg = 去注释(TOOL.slice(TOOL.indexOf('appendDiary'), TOOL.indexOf('const diary = {')))
  assert.ok(/try \{[\s\S]*?maybeCreateTicket[\s\S]*?\} catch/.test(toolSeg), '日记侧的工单调用要 try 包住')

  const fn = 去注释(SRC.slice(SRC.indexOf('function tryGongdan'), SRC.indexOf('function shouldRelayThis')))
  assert.ok(/catch/.test(fn), 'tryGongdan 内部要自己兜住')
})

test('判据7b：activity 只写 id/原因，不抄正文（接线处不传 text 进 activity）', () => {
  const fn = 去注释(SRC.slice(SRC.indexOf('function tryGongdan'), SRC.indexOf('function shouldRelayThis')))
  // activity 那行必须来自 gongdanActivityLine（它只出 id/原因）
  assert.ok(/gongdanActivityLine\(r\)/.test(fn), 'activity 行必须走 gongdanActivityLine')
  // 不许把 input.text 直接拼进 activity
  assert.ok(!/记工单\([^)]*input\.text/.test(fn), 'activity 不许抄正文')
})

test('判据：工单不进人设/前缀/系统提示（源码里 gongdan 不出现在 system 拼接处）', () => {
  const sysSeg = 去注释(SRC.slice(SRC.indexOf('const system = ['), SRC.indexOf('const limit =')))
  assert.ok(sysSeg.length > 0, '找不到 system 拼接段')
  assert.ok(!/gongdan|工单/i.test(sysSeg), 'system 拼接里不该出现工单相关内容')
})

test('判据：不自动执行（gongdan 模块不 import 任何发送/网络能力）', () => {
  const MOD = readFileSync(join(HERE, '..', 'lib', 'gongdan.mjs'), 'utf8')
  const imports = [...MOD.matchAll(/^import .*?from '([^']+)'/gm)].map((x) => x[1])
  assert.deepEqual(imports.sort(), ['node:fs', 'node:path'], `工单模块只该用 fs/path，实际：${imports.join(', ')}`)
})
