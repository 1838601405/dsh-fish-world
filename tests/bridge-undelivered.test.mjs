// 重启窗口内消息不丢 + 丢弃可见 + 补投。
//
// 历史：2026-11-20 主人要求 A/B/C，当时按「桥侧维护未投队列 + /redeliver 手动补投」
// 的设想写了这批断言。**2026-11-26 桥升到上游 1.6.7/1.6.8 后这版设想被上游方案
// 取代**：桥自己把没投进去的消息写进 qq-排队.json，会话活过来**自动按序补投、
// 投成功才推进水位**——功能等价且不用人工点。所以本文件重写：
//
//  - B（桥侧重启窗口）：断言上游的**排队落盘 + 归一化 + 窗口/上限**，
//    不再要求「重启豁免分:30 / 桥启动于」那套（上游没有，是另一套实现）。
//  - A 的桥侧字符串断言（未投队列 / 记未投 / /redeliver / 迟到的回复）：**作废**，
//    上游不暴露这些；改为只保留客户端（C）逻辑与读文件优先。
//  - C（fish-world 客户端）：保留 —— 客户端对上游这种「不暴露未投」的桥走
//    supportsQueue=false 的静默路径，面板不刷提示，属预期。
//
// 桥侧行为另由桥仓自带的「桥落盘补投.test.mjs」验收（升级时手动跑绿）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { createBridgeUndelivered } from '../lib/bridge-undelivered.mjs'

// 读的是**当前装的桥**（桌面档 node_modules 里的那份，随升级变化）。
const BRIDGE = 'D:/DSH-home/profiles/desktop/node_modules/dsh-qq-bridge/lib/host.js'
const bridgeSrc = (() => {
  try { return readFileSync(BRIDGE, 'utf8') } catch { return '' }
})()

// ★ 剥掉注释后的「只有代码」版本。
//   教训（2026-11-20）：注释里写着描述性文字，直接对全文 match 会被注释命中。
const codeOnly = bridgeSrc
  .split(/\r?\n/)
  .filter((line) => {
    const t = line.trim()
    return !t.startsWith('//') && !t.startsWith('*') && !t.startsWith('/*')
  })
  .join('\n')

// ─────────────── B：重启窗口——上游的排队落盘方案 ───────────────

test('B：没投进去的消息排队落盘（qq-排队.json，别丢）', () => {
  assert.ok(bridgeSrc, '要能读到桥源码')
  assert.match(bridgeSrc, /qq-排队\.json/, '要有排队文件')
  assert.match(codeOnly, /const 读排队 = \(\)/, '要有读取函数（代码里）')
  assert.match(codeOnly, /const 存排队 = \(队列\)/, '要有落盘函数（代码里）')
  assert.match(codeOnly, /const 排队放入 = \(项\)/, '要有入队函数（代码里）')
})

test('B：入队有去重，同一条不进两次', () => {
  assert.match(codeOnly, /队列\.some\(\(x\) => x && String\(x\.message_id\) === String\(项\.message_id\)\)/,
    '要按 message_id 去重')
})

test('B：队列有上限和保留时长，超了丢最旧（防一开会话冒一堆旧话）', () => {
  assert.match(bridgeSrc, /排队上限: 50/, '默认上限 50 条')
  assert.match(bridgeSrc, /排队保留小时: 24/, '默认保留 24 小时')
  assert.match(codeOnly, /排队上限/, '收尾要按上限')
  assert.match(codeOnly, /排队保留小时/, '收尾要按保留时长')
  assert.match(bridgeSrc, /排队不丢: 数?布\(混\.排队不丢, 默认配置\.排队不丢\)/,
    '「排队不丢」要归一化')
})

test('B：补投窗口归一化，基础窗口仍是 10 分钟', () => {
  assert.match(bridgeSrc, /补投窗口分: 10/, '基础窗口默认 10 分钟')
  assert.match(bridgeSrc, /补投窗口分: 数\(混\.补投窗口分, 默认配置\.补投窗口分, 1, 240\)/,
    '要进归一化（1~240 分钟）')
})

test('B：活过来补投、投成功才推进水位', () => {
  // 补投后从队列移除，且只对成功推进——两处都要在代码里。
  assert.match(codeOnly, /排队删掉/, '补投成功要从队列移除')
  assert.match(codeOnly, /存水位 = \(成功\)/, '水位要与「投成功」绑定')
})

// ─────────────── A 已作废（上游不暴露未投队列/redeliver），见文件头 ───────────────

// ─────────────── C：fish-world 侧能看见并补投（客户端逻辑，桥侧字段随行） ───────────────

test('C：客户端能读桥的未投队列', async () => {
  const client = createBridgeUndelivered({ fileFirst: false,
    baseUrl: 'http://127.0.0.1:1234',
    fetchJson: async (url) => {
      assert.match(url, /\/dsh-qq-bridge\/state$/)
      return {
        ok: true,
        桥启动于: 1000,
        重启豁免分: 30,
        未投: [
          { id: 'm1', 时间: 1700000000, 秒: 1620, 文字: '吃饭去了', 昵称: '主人', 号码: 1838601405, 原因: '超过补投窗口（10 分钟）' }
        ]
      }
    }
  })
  const s = await client.status()
  assert.equal(s.ok, true)
  assert.equal(s.count, 1)
  assert.equal(s.items[0].text, '吃饭去了')
  assert.equal(s.items[0].nickname, '主人')
  assert.equal(s.supportsQueue, true, '要认出桥支持未投队列')
  assert.equal(s.exemptMinutes, 30)
})

test('C：桥是上游版（状态里没有未投字段）→ 不报错、不刷提示（上游靠自动补投）', async () => {
  const client = createBridgeUndelivered({ fileFirst: false,
    baseUrl: 'http://127.0.0.1:1234',
    fetchJson: async () => ({ ok: true, 日志: [] })
  })
  const s = await client.status()
  assert.equal(s.ok, true, '上游版也要返回 ok（不是错误）')
  assert.equal(s.supportsQueue, false, '要标出「这个桥没暴露未投队列」')
  assert.equal(s.count, 0)
  assert.equal(await client.summaryText(), '', '上游版不该刷出提示——它自己会补投')
})

test('C：面板文案说清有几条（带摘要）', async () => {
  const client = createBridgeUndelivered({ fileFirst: false,
    baseUrl: 'http://x',
    fetchJson: async () => ({
      ok: true,
      未投: [{ id: 'm1', 文字: '吃饭去了', 秒: 1620 }]
    })
  })
  const t = await client.summaryText()
  assert.match(t, /1 条消息没投出去/)
  assert.match(t, /吃饭去了/)
})

test('C：补投能调桥的 redeliver 接口', async () => {
  let got = null
  const client = createBridgeUndelivered({ fileFirst: false,
    baseUrl: 'http://x',
    fetchJson: async (url, body) => {
      assert.match(url, /\/dsh-qq-bridge\/redeliver$/)
      got = body
      return { ok: true, 结果: [{ id: 'm1', ok: true }], 还剩: 0 }
    }
  })
  const r = await client.redeliver({ id: 'm1' })
  assert.equal(r.ok, true)
  assert.deepEqual(got, { id: 'm1' })
  assert.equal(r.remaining, 0)

  // 全部补投
  await client.redeliver({ all: true })
  assert.deepEqual(got, { 全部: true })
})

test('C：补投没给 id 也没 all → 明确报错', async () => {
  const client = createBridgeUndelivered({ fileFirst: false, baseUrl: 'http://x', fetchJson: async () => ({ ok: true }) })
  const r = await client.redeliver({})
  assert.equal(r.ok, false)
  assert.match(r.error, /id|all/)
})

test('C：桥连不上 → 返回 ok:false，不抛异常', async () => {
  const client = createBridgeUndelivered({ fileFirst: false,
    baseUrl: 'http://x',
    fetchJson: async () => { throw new Error('ECONNREFUSED') }
  })
  const s = await client.status()
  // fetchJson 抛错时 request 没包住 —— 这个要能兜住
  assert.equal(s.ok, false)
  assert.equal(s.count, 0)
})

// ─────────────── 读文件优先（2026-11-20 加） ───────────────
// 为什么要有这条：插件拿不到宿主 webServer 端口，纯 HTTP 那条路随时会断。
// 桥的状态文件就在 DSH_HOME 里，读文件最可靠。这条判据钉住「文件优先」不被改回去。

test('读文件优先：状态文件里有未投队列就直接用它，不打 HTTP', async () => {
  const { mkdtempSync, writeFileSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const dir = mkdtempSync(join(tmpdir(), 'bridge-'))
  const file = join(dir, 'qq-bridge-state.json')
  writeFileSync(file, JSON.stringify({
    未投队列: [
      { id: 'm9', 时间: 1700000000, 秒: 1700, 文字: '吃饭去了', 昵称: '主人', 号码: 1838601405, 原因: '超过补投窗口（10 分钟）' }
    ],
    桥启动于: 1700001000000,
    重启豁免分: 30
  }), 'utf8')

  let httpCalled = 0
  const client = createBridgeUndelivered({
    baseUrl: 'http://127.0.0.1:1',   // 故意给个连不上的
    stateFile: file,
    fetchJson: async () => { httpCalled++; return { ok: false } }
  })
  const s = await client.status()
  assert.equal(httpCalled, 0, '★ 文件读到了就不该再打 HTTP')
  assert.equal(s.ok, true)
  assert.equal(s.count, 1)
  assert.equal(s.items[0].text, '吃饭去了')
  assert.equal(s.source, 'file', '要标出来源是文件')
})

test('文件不存在=没排队：count 0、不打 HTTP（/state 会 401）', async () => {
  const { mkdtempSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const dir = mkdtempSync(join(tmpdir(), 'bridge-none-'))
  let httpCalled = 0
  const client = createBridgeUndelivered({
    baseUrl: 'http://127.0.0.1:1',
    stateFile: join(dir, '不存在.json'),
    fetchJson: async () => { httpCalled++; return { ok: true, 未投: [{ id: 'x', 文字: 'y' }] } }
  })
  const s = await client.status()
  // ★ A16（2026-12-07）：文件在的路径上不再打 HTTP —— 桥 /state 要本人鉴权，直连必 401。
  assert.equal(httpCalled, 0, '文件路径已知时不该打 HTTP（会 401）')
  assert.equal(s.ok, true, '没文件=没排队，是正常态')
  assert.equal(s.count, 0)
})

test('状态文件坏 JSON，但排队文件可读 → 不炸、读排队文件（不走 HTTP）', async () => {
  const { mkdtempSync, writeFileSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const dir = mkdtempSync(join(tmpdir(), 'bridge-bad-'))
  const file = join(dir, 'qq-bridge-state.json')
  writeFileSync(file, '{ 坏掉的', 'utf8')
  // 排队文件独立可读（坏状态文件不该连累它）
  writeFileSync(join(dir, 'qq-排队.json'), JSON.stringify([{ message_id: 'm1', 文字: '一条' }]), 'utf8')
  let httpCalled = 0
  const client = createBridgeUndelivered({
    baseUrl: 'http://127.0.0.1:1',
    stateFile: file,
    fetchJson: async () => { httpCalled++; return { ok: true, 未投: [] } }
  })
  const s = await client.status()
  assert.equal(httpCalled, 0, '读排队文件即可，不打 HTTP（会 401）')
  assert.equal(s.ok, true, '坏状态文件也不能炸')
  assert.equal(s.count, 1, '排队文件的 1 条要读出来')
})

test('生产默认 fileFirst=true（不显式关就优先读文件）', () => {
  const src = readFileSync('lib/bridge-undelivered.mjs', 'utf8')
  assert.match(src, /fileFirst = true/, '默认值必须是 true')
  assert.match(src, /const file = fileFirst \? resolveStateFile\(\) : ''/, '要真的按开关走')
  // A16（2026-12-07）：文件「带队列字段」时仍直接信文件（fileFirst 语义不变）；
  // 只有「文件里没有队列字段」才回退问桥（否则面板待投永远 0）。
  assert.match(src, /fromFile\.supportsQueue\) return fromFile/, '带队列字段的文件要直接返回')
})

// ─────────────── A16（2026-12-07）：桥只给「待投」计数时的面板链路 ───────────────

test('A16：状态文件无队列字段时，改读同目录 qq-排队.json（不走 /state 的鉴权墙）', async () => {
  const { mkdtempSync, writeFileSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const d = mkdtempSync(join(tmpdir(), 'a16-'))
  const stateFile = join(d, 'qq-bridge-state.json')
  writeFileSync(stateFile, JSON.stringify({ 上次: { 'private:1': 123 }, 已转: ['a'] }), 'utf8')
  let asked = 0
  const client = createBridgeUndelivered({
    stateFile,
    baseUrl: 'http://127.0.0.1:1234',
    fetchJson: async () => { asked += 1; return { ok: true, 待投: 3 } },
  })
  // 没有 qq-排队.json = 没排队 → count 0、ok true、且**不该**去打 HTTP（否则会吃 authentication_required）
  const s0 = await client.status()
  assert.equal(asked, 0, '★ 没排队文件时不能去打 /state（它要本人鉴权，会 401）')
  assert.equal(s0.ok, true, '没排队是正常态，不是错误')
  assert.equal(s0.count, 0, '没排队 = 0')

  // 真有一个 2 条的排队文件 → 面板要读到 2（且仍不打 HTTP）
  writeFileSync(join(d, 'qq-排队.json'), JSON.stringify([
    { message_id: 'm1', 收到: Date.now(), 文字: '第一条', 昵称: '甲', 号码: 111 },
    { message_id: 'm2', 收到: Date.now(), 文字: '第二条', 昵称: '乙', 号码: 222 },
  ]), 'utf8')
  const s = await client.status()
  assert.equal(asked, 0, '有排队文件时也不该打 HTTP')
  assert.equal(s.ok, true)
  assert.equal(s.count, 2, '待投 2 条要透出到面板')
  assert.equal(s.supportsQueue, true)
  assert.equal(s.items[0].id, 'm1')
  assert.equal(s.items[0].text, '第一条')
})

test('A16：桥有 /redeliver 路由（一键补投按钮有接口可打）', () => {
  assert.match(codeOnly, /路由前缀\}\/redeliver/, '桥要注册 /redeliver 路由')
  assert.match(codeOnly, /快跑一次\(200\)/, '一键补投要立刻催一跳')
})