// 转发 / 卡片读全链路（任务 forward_card_read）：
//   ① 卡片段（json/xml/markdown）抽标题、摘要、地址 —— 以前只回 {label:'卡片'}，内容零可读；
//   ② forward() 递归展开嵌套的聊天记录 —— 以前只展一层，「记录里的记录」看不到；
//   ③ 条目正文回退 —— 纯卡片 / 纯图条目以前 text=''，投递与工具都只剩一个空行。
// 边界三条各一条负向：深度、嵌套总量、总条数；另有防环负向（A 套 B 套 A 不会转不出来）。
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createConfigStore } from '../lib/config.mjs'
import { classifySegment, createQQ, describeSegments } from '../lib/qq.mjs'
import { buildEcosystemTool } from '../lib/tool.mjs'

function tempHome(bridge) {
  const home = mkdtempSync(join(tmpdir(), 'fw-card-'))
  writeFileSync(join(home, 'qq-bridge-config.json'), JSON.stringify({
    总开关: true,
    试运行: false,
    转私聊: true,
    私聊QQ: '10001',
    转群: false,
    群号: '',
    NapCat: 'http://127.0.0.1:3000',
    ...bridge,
  }, null, 2), 'utf8')
  return home
}

function makeQQ(home) {
  const store = createConfigStore({ home })
  return createQQ({ home, config: () => store.getConfig(), logger: console })
}

function reply(body) {
  return new Response(JSON.stringify(body), { status: 200 })
}

/**
 * 按 id 供出 get_forward_msg 的夹具。
 * @param {Record<string, Array>} records  id → 该记录的行
 * @param {object} [opts]
 * @param {boolean} [opts.idFirstOk]  第一次（带 id）就成功；false = 第一次失败走 message_id 回退
 * @param {string[]} [opts.log]       出参：每次被取到的 id，按发生顺序
 */
function serveForwards(records, opts = {}) {
  const { idFirstOk = true, log = [] } = opts
  return async (url, init) => {
    const body = JSON.parse(String(init.body))
    const byId = body.id != null
    const key = String(byId ? body.id : body.message_id ?? '')
    if (byId && !idFirstOk) return reply({ status: 'failed', retcode: 1404, data: null })
    if (!Object.hasOwn(records, key)) return reply({ status: 'failed', retcode: 1404, data: null })
    log.push(key)
    return reply({ status: 'ok', retcode: 0, data: { messages: records[key] } })
  }
}

function withFetch(handler, run) {
  const original = globalThis.fetch
  globalThis.fetch = handler
  return Promise.resolve()
    .then(run)
    .finally(() => { globalThis.fetch = original })
}

function textNode(text, nickname = '甲') {
  return { type: 'node', data: { time: 1700000000, sender: { nickname }, message: [{ type: 'text', data: { text } }] } }
}

/** 一条只带「转发段」的记录行：用来把一层记录套进另一层。 */
function forwardNode(id, nickname = '乙') {
  return { type: 'node', data: { time: 1700000001, sender: { nickname }, message: [{ type: 'forward', data: { id } }] } }
}

/** 一条只有卡片的记录行：没有文字，以前 text 一定为空。 */
function cardNode(card, nickname = '丙') {
  return { type: 'node', data: { time: 1700000002, sender: { nickname }, message: [{ type: 'json', data: { data: JSON.stringify(card) } }] } }
}

// ── ① 卡片抽字段 ────────────────────────────────────────────────

test('classifySegment 从 json/xml/markdown 卡片里抽标题、摘要和地址', () => {
  const doc = classifySegment({
    type: 'json',
    data: {
      data: JSON.stringify({
        app: 'com.tencent.structmsg',
        prompt: '[分享] 深海里的会议纪要',
        meta: {
          detail_1: {
            title: '深海里的会议纪要',
            desc: '本次讨论了三个议题',
            qqdocurl: 'https://docs.qq.com/scenario/abc',
          },
        },
      }),
    },
  })
  assert.equal(doc.kind, 'json')
  assert.equal(doc.label, '卡片')
  // meta 里的正式标题优先于 prompt 兜底文案
  assert.equal(doc.title, '深海里的会议纪要')
  assert.equal(doc.desc, '本次讨论了三个议题')
  assert.equal(doc.url, 'https://docs.qq.com/scenario/abc')

  // 没有 meta 的分享卡：只剩 prompt，也要当标题读出来
  const share = classifySegment({
    type: 'json',
    data: { data: JSON.stringify({ app: 'com.tencent.structmsg', prompt: '[分享] 哪吒 2 破 50 亿' }) },
  })
  assert.equal(share.title, '[分享] 哪吒 2 破 50 亿')
  assert.equal(share.url, '')

  const news = classifySegment({
    type: 'json',
    data: { data: JSON.stringify({ meta: { news: { title: '一条新闻', desc: '新闻摘要', jumpUrl: 'https://news.example/n/1' } } }) },
  })
  assert.equal(news.title, '一条新闻')
  assert.equal(news.desc, '新闻摘要')
  assert.equal(news.url, 'https://news.example/n/1')

  const xml = classifySegment({
    type: 'xml',
    data: { xml: '<msg serviceID="1" title="群里发的公告标题" summary="公告正文摘要"><source name="…" jumpUrl="https://x.example/a"/></msg>' },
  })
  assert.equal(xml.kind, 'xml')
  assert.equal(xml.title, '群里发的公告标题')
  assert.equal(xml.desc, '公告正文摘要')
  assert.equal(xml.url, 'https://x.example/a')

  const md = classifySegment({ type: 'markdown', data: { content: '# 海况播报\n今天浪高一米\nhttps://sea.example/today' } })
  assert.equal(md.title, '海况播报')
  assert.equal(md.url, 'https://sea.example/today')
  assert.match(md.desc, /浪高一米/)

  // 抽不到字段：保底还是 {label:'卡片'}，不抛、不留 undefined
  const empty = classifySegment({ type: 'json', data: {} })
  assert.equal(empty.label, '卡片')
  assert.equal(empty.title, '')
  assert.equal(describeSegments([empty]), '[卡片]')
})

test('describeSegments 把卡片标题印出来，不再只有一个 [卡片]', () => {
  const card = classifySegment({ type: 'json', data: { data: JSON.stringify({ meta: { detail_1: { title: '深海里的会议纪要' } } }) } })
  assert.equal(describeSegments([card]), '[卡片:深海里的会议纪要]')
  // 转发段照旧带 id
  assert.equal(describeSegments([{ kind: 'forward', label: '聊天记录', id: '7431' }]), '[聊天记录:7431]')
})

// ── ② 嵌套递归展开 ─────────────────────────────────────────────

test('forward 把嵌套两层的聊天记录展全（夹具 mock call）', async () => {
  const home = tempHome()
  const qq = makeQQ(home)
  const log = []
  const records = {
    f1: [textNode('顶层那句'), forwardNode('f2')],
    f2: [textNode('第二层那句', '乙'), forwardNode('f3', '乙')],
    f3: [textNode('第三层那句', '丙')],
  }
  await withFetch(serveForwards(records, { log }), async () => {
    const record = await qq.forward('f1')
    assert.equal(record.ok, true)
    const texts = record.entries.map((entry) => entry.text)
    assert.deepEqual(texts, [
      '顶层那句',
      '[聊天记录:f2]',
      '↳ 第二层那句',
      '↳ [聊天记录:f3]',
      '↳ ↳ 第三层那句',
    ])
    // 层级随正文走：上层不用改渲染就能看出谁在第几层
    assert.deepEqual(record.entries.map((entry) => entry.depth), [0, 0, 1, 1, 2])
    // 三条记录各取一次，多退（message_id）没被触发
    assert.deepEqual(log, ['f1', 'f2', 'f3'])
  })
})

test('forward 的条目正文有回退：纯卡片 / 纯图条目不再是空串', async () => {
  const home = tempHome()
  const qq = makeQQ(home)
  const records = {
    only: [
      cardNode({ meta: { detail_1: { title: '深海里的会议纪要' } } }),
      { type: 'node', data: { time: 1700000003, sender: { nickname: '丁' }, message: [{ type: 'image', data: { url: 'https://x/a.png' } }] } },
      { type: 'node', data: { time: 1700000004, sender: { nickname: '' }, message: [] } },
    ],
  }
  await withFetch(serveForwards(records), async () => {
    const record = await qq.forward('only')
    assert.equal(record.ok, true)
    assert.equal(record.entries[0].text, '[卡片:深海里的会议纪要]', '卡片条目要有标题当正文')
    assert.equal(record.entries[1].text, '[图片]')
    assert.equal(record.entries[2].text, '（非文字内容）', '空条目也要有一行人话')
    for (const entry of record.entries) assert.notEqual(String(entry.text).trim(), '')
  })
})

// ── ③ 三条边界 + 防环（负向） ──────────────────────────────────

test('负向·深度：第三层嵌套不再往下展，父条目上留一句提示', async () => {
  const home = tempHome()
  const qq = makeQQ(home)
  const log = []
  const records = {
    d1: [forwardNode('d2')],
    d2: [forwardNode('d3', '乙')],
    d3: [forwardNode('d4', '丙'), textNode('第三层那句', '丙')],
    d4: [textNode('第四层那句', '丁')],
  }
  await withFetch(serveForwards(records, { log }), async () => {
    const record = await qq.forward('d1')
    assert.equal(record.ok, true)
    const all = record.entries.map((entry) => entry.text).join('\n')
    assert.match(all, /第三层那句/, '第二层嵌套要展到')
    assert.doesNotMatch(all, /第四层那句/, '第三层嵌套必须被挡下')
    assert.match(all, /里面还有一层记录，没继续展开/)
    assert.equal(log.includes('d4'), false, 'd4 一次都不该被取')
    assert.deepEqual(log, ['d1', 'd2', 'd3'])
  })
})

test('负向·嵌套总量：一次最多展 10 条嵌套记录，多的留提示', async () => {
  const home = tempHome()
  const qq = makeQQ(home)
  const log = []
  const records = { top: [] }
  for (let i = 1; i <= 15; i += 1) {
    records.top.push(forwardNode(`n${i}`))
    records[`n${i}`] = [textNode(`嵌套第 ${i} 句`, '乙')]
  }
  await withFetch(serveForwards(records, { log }), async () => {
    const record = await qq.forward('top')
    assert.equal(record.ok, true)
    const nestedFetched = log.filter((key) => key.startsWith('n'))
    assert.equal(nestedFetched.length, 10, '只许再取 10 条嵌套记录')
    assert.equal(nestedFetched.includes('n11'), false)
    const all = record.entries.map((entry) => entry.text).join('\n')
    assert.match(all, /嵌套第 10 句/)
    assert.doesNotMatch(all, /嵌套第 11 句/)
    assert.match(all, /嵌套记录超过 10 条，剩下的没展开/)
    // 顶层那 15 条一条不少：嵌套上限只掐内层
    assert.equal(record.entries.filter((entry) => entry.depth === 0).length, 15)
  })
})

test('负向·总条数：一次最多回 200 条，超了补一行说明', async () => {
  const home = tempHome()
  const qq = makeQQ(home)
  const log = []
  const records = { big: [] }
  for (let i = 1; i <= 250; i += 1) records.big.push(textNode(`第 ${i} 句`))
  await withFetch(serveForwards(records, { log }), async () => {
    const record = await qq.forward('big')
    assert.equal(record.ok, true)
    assert.equal(record.entries.length, 201, '200 条正文 + 1 行上限说明')
    assert.equal(record.entries[199].text, '第 200 句')
    assert.equal(record.entries[200].nickname, '（上限）')
    assert.match(record.entries[200].text, /只展开了前 200 条/)
    assert.equal(record.entries.some((entry) => entry.text === '第 201 句'), false)
  })
})

test('负向·防环：A 套 B、B 再套 A 时不会无限转，第二次见到 A 就跳过', async () => {
  const home = tempHome()
  const qq = makeQQ(home)
  const log = []
  const records = {
    a: [textNode('A 顶层'), forwardNode('b')],
    b: [textNode('B 里那句', '乙'), forwardNode('a', '乙')],
  }
  await withFetch(serveForwards(records, { log }), async () => {
    const record = await qq.forward('a')
    assert.equal(record.ok, true)
    const all = record.entries.map((entry) => entry.text).join('\n')
    assert.match(all, /A 顶层/)
    assert.match(all, /B 里那句/)
    assert.match(all, /记录 a 已经展开过，跳过/)
    // a 只取一次（b 里那次因为 seen 直接跳过），b 只取一次
    assert.deepEqual(log, ['a', 'b'])
    assert.equal(record.entries.length, 4)
  })
})

// ── 上层链路：工具侧（history / forward 动作）自动受益 ─────────

test('工具侧读转发：嵌套层与卡片标题直接出现在工具正文里', async () => {
  const home = tempHome()
  const qq = makeQQ(home)
  const records = {
    f1: [textNode('顶层那句'), forwardNode('f2')],
    f2: [textNode('第二层那句', '乙')],
    card: [cardNode({ meta: { detail_1: { title: '深海里的会议纪要' } } })],
  }
  const tool = buildEcosystemTool({
    loader: {},
    qq: {
      recent: async () => ({ ok: true, messages: [] }),
      forward: (id) => withFetch(serveForwards(records), () => qq.forward(String(id))),
    },
    whale: {},
    stickers: {},
    world: { isOwnerSession: () => true },
    qzone: {},
    environment: { status: () => ({ ok: true, packages: [], hints: [] }) },
  })

  const nested = await tool.execute({ action: 'forward', forwardId: 'f1' })
  assert.equal(nested.ok, true)
  assert.match(nested.content, /1\. 甲：顶层那句/)
  assert.match(nested.content, /↳ 第二层那句/, '嵌套层要跟着正文一起出来')

  const card = await tool.execute({ action: 'forward', forwardId: 'card' })
  assert.equal(card.ok, true)
  assert.match(card.content, /\[卡片:深海里的会议纪要\]/, '纯卡片条目有回退正文且带标题')
})
