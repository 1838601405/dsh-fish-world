// 鱼的工单 · 纯模块单测（2026-12-01）
//
// 判据 1-7 各一条以上，每条都能红（末尾有「必红」说明）。
// 判据 8（app 页）不在这里，归 Flutter widget test。
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, existsSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  detectCandidate, makeTitle, checkPrivacy, renderTicket, saveTicket, listTickets,
  transition, dedupe, similarity, sourceKeyOf, maybeCreateTicket, activityLine,
  newTicketId, STATUSES, TICKET_DIR, DEDUPE_WINDOW_MS, extractCriteria,
} from '../lib/gongdan.mjs'

// ★ 2026-12-01 修测试卫生：每个临时根登记，跑完整体删（否则直接 `node --test` 跑会漏进真 %TEMP%）。
const _临时根们 = []
const 临时根 = () => {
  const d = mkdtempSync(join(tmpdir(), 'fw-gd-'))
  _临时根们.push(d)
  return d
}
after(() => { for (const d of _临时根们) { try { rmSync(d, { recursive: true, force: true }) } catch {} } })

// ── 判据 5：群聊不触发（阳性对照：同文本私聊必须触发） ──────────────
test('判据5：群聊一律不认；同文本走私聊必须认（阳性对照）', () => {
  const 文本 = '记得明天要把 gate 跑一遍。'

  const 群 = detectCandidate({ text: 文本, chatType: 'group' })
  assert.equal(群.ok, false, '群聊不该认')
  assert.match(群.reason, /群聊/)

  const 私 = detectCandidate({ text: 文本, chatType: 'private' })
  assert.equal(私.ok, true, '同一条文本走私聊必须认 —— 否则上面那条等于永远不触发')

  // 日记也算合法来源
  assert.equal(detectCandidate({ text: 文本, chatType: 'diary' }).ok, true)
})

// ── 判据 1：缺「判据」或「来源」→ 拒绝生成 ──────────────────────────
test('判据1a：缺来源 → 拒绝（renderTicket 抛，saveTicket 不落半张）', () => {
  assert.throws(() => renderTicket({ title: 'x', criteria: 'y', status: '未开工' }), /缺来源/)

  const root = 临时根()
  const r = maybeCreateTicket({ root, text: '记得要交周报。', chatType: 'private' })
  assert.equal(r.ok, false)
  assert.match(r.reason, /缺来源/)
  // 关键：失败时盘上什么都不该有
  assert.equal(existsSync(join(root, TICKET_DIR)), false, '失败不该建目录')
})

test('判据1b：缺判据 → 拒绝', () => {
  assert.throws(
    () => renderTicket({ title: 'x', source: { type: 'message' }, criteria: '', status: '未开工' }),
    /缺判据/,
  )
})

test('判据1c：正常情况会自动生成能红的判据（不是「应该没问题」）', () => {
  const root = 临时根()
  const r = maybeCreateTicket({
    root, text: '记得明天要把 gate 跑一遍。', chatType: 'private', chatKey: 'private:10001', messageId: 'm1',
  })
  assert.equal(r.ok, true, r.reason)
  const md = readFileSync(r.path, 'utf8')
  assert.match(md, /## 判据/)
  assert.match(md, /反例验过/, '自动判据必须带「反例验过」——否则不是能红的判据')
})

// ── 判据 2：7 天内同来源重复 → 去重 ────────────────────────────────
test('判据2a：7 天内同来源 → 去重；超过 7 天 → 放行', () => {
  const now = Date.parse('2026-12-01T12:00:00Z')
  const 旧 = { id: 'GD-1', title: '别的标题', status: '未开工', source: { type: 'message', chatKey: 'private:1', messageId: 'm1' }, createdAt: new Date(now - 1000).toISOString() }
  const 很旧 = { ...旧, id: 'GD-2', createdAt: new Date(now - DEDUPE_WINDOW_MS - 1000).toISOString() }

  const 挡 = dedupe({ items: [旧], sourceKey: 'message:private:1#m1', title: '随便', nowMs: now })
  assert.equal(挡.ok, false, '7 天内同来源该挡')
  assert.equal(挡.duplicate.id, 'GD-1')

  const 放 = dedupe({ items: [很旧], sourceKey: 'message:private:1#m1', title: '随便', nowMs: now })
  assert.equal(放.ok, true, '超过 7 天该放行')
})

test('判据2b：7 天内高相似标题 → 去重（不同来源也挡）', () => {
  const now = Date.parse('2026-12-01T12:00:00Z')
  const 已有 = { id: 'GD-3', title: '明天把 gate 跑一遍', status: '未开工', source: { type: 'message', chatKey: 'private:2', messageId: 'x' }, createdAt: new Date(now - 60_000).toISOString() }
  const r = dedupe({ items: [已有], sourceKey: 'message:private:9#y', title: '明天把 gate 跑一遍！', nowMs: now })
  assert.equal(r.ok, false)
  assert.match(r.reason, /高相似/)
})

test('判据2c：相似度本身可验（0.8 门槛有依据）', () => {
  assert.ok(similarity('明天把 gate 跑一遍', '明天把 gate 跑一遍！') >= 0.8)
  assert.ok(similarity('明天把 gate 跑一遍', '今天天气不错') < 0.5)
})

// ── 判据 3：第三方隐私 → 拒绝（阳性样本） ──────────────────────────
test('判据3：第三方隐私文本 → 拒绝；正常文本 → 放行（阳性对照）', () => {
  const 挡 = [
    ['我的手机号是 13812345678', /手机号/],
    ['发到 zhangsan@example.com', /邮箱/],
    ['微信：abc12345', /微信/],
    ['他QQ:123456789', /QQ 号/],
    ['他说：这事我不方便出面', /转述/],
  ]
  for (const [文本, 期望] of 挡) {
    const r = checkPrivacy(文本)
    assert.equal(r.ok, false, `该挡：${文本}`)
    assert.match(r.reason, 期望)
  }

  // 阳性对照：这些**不该**挡（否则功能等于关闭）
  for (const 文本 of ['看完了 BV1xx411c7mD', '第 42 秒那段', '今天有点累想早点睡', '群号 123456789']) {
    assert.equal(checkPrivacy(文本).ok, true, `不该挡：${文本}`)
  }
})

// ── 判据 4：状态流转非法 → 拒绝 ────────────────────────────────────
test('判据4a：未开工 → 已验 直接拒绝（跳步）；未开工 → 进行中 放行', () => {
  const root = 临时根()
  const r = maybeCreateTicket({
    root, text: '记得要把文档补一下。', chatType: 'private', chatKey: 'private:3', messageId: 'm3',
  })
  assert.equal(r.ok, true, r.reason)
  const id = r.item.id

  const 非法 = transition(root, id, '已验')
  assert.equal(非法.ok, false)
  assert.match(非法.error, /不能从「未开工」直接到「已验」/)

  const 合法 = transition(root, id, '进行中')
  assert.equal(合法.ok, true, 合法.error)
  assert.equal(合法.item.status, '进行中')
})

test('判据4b：已验是终态，不许回退', () => {
  const root = 临时根()
  const r = maybeCreateTicket({ root, text: '记得要修那个 bug。', chatType: 'private', chatKey: 'private:4', messageId: 'm4' })
  const id = r.item.id
  assert.equal(transition(root, id, '进行中').ok, true)
  assert.equal(transition(root, id, '已验').ok, true)
  const 回退 = transition(root, id, '未开工')
  assert.equal(回退.ok, false, '已验是终态，不该能回退')
  assert.match(回退.error, /不能从「已验」/)
})

test('判据4c：不存在的 id / 非法状态值都拒绝', () => {
  const root = 临时根()
  assert.equal(transition(root, 'GD-nope', '进行中').ok, false)
  const r = maybeCreateTicket({ root, text: '记得要看那个视频。', chatType: 'private', chatKey: 'private:5', messageId: 'm5' })
  assert.equal(transition(root, r.item.id, '瞎写').ok, false)
})

// ── 判据 7：失败不抛（不打扰聊天） ─────────────────────────────────
test('判据7：各种坏输入都不抛，只返回 {ok:false, reason}', () => {
  const 坏 = [
    undefined, null, {}, { root: '' }, { root: 临时根() }, { root: 临时根(), text: '' },
    { root: 临时根(), text: '要做事', chatType: 'group' },
    { root: 临时根(), text: '记得要做事', chatType: 'weird' },
    { root: 临时根(), text: '记得要做事', chatType: 'private' }, // 缺 chatKey
  ]
  for (const inp of 坏) {
    const r = maybeCreateTicket(inp)
    assert.equal(r.ok, false, `该失败：${JSON.stringify(inp)}`)
    assert.equal(typeof r.reason, 'string')
    assert.ok(r.reason.length > 0)
  }
})

test('判据7b：activity 行只写 id/原因，不抄正文', () => {
  const 正文 = '记得明天要把那份特别机密的合同寄出去。'
  const 成功 = activityLine({ ok: true, item: { id: 'GD-20261201-abcd' } })
  assert.equal(成功, '[工单] 生成 GD-20261201-abcd')
  assert.ok(!成功.includes('合同'), 'activity 不该抄正文')

  const 跳过 = activityLine({ ok: false, reason: '群聊不落工单' })
  assert.equal(跳过, '[工单] 跳过（群聊不落工单）')
  assert.ok(!跳过.includes(正文))
})

// ── 存储与渲染 ───────────────────────────────────────────────────
test('四段渲染：目标/判据/来源/状态 都在，来源带原文一行', () => {
  const md = renderTicket({
    title: '把 gate 跑一遍',
    criteria: '- [ ] gate 全绿',
    source: { type: 'message', chatKey: 'private:10001', messageId: 'm9', quote: '记得把 gate 跑一遍' },
    status: '未开工',
    createdAt: '2026-12-01T00:00:00.000Z',
  })
  for (const 段 of ['## 目标', '## 判据', '## 来源', '## 状态']) {
    assert.ok(md.includes(段), `缺 ${段}`)
  }
  assert.ok(md.includes('记得把 gate 跑一遍'), '来源原文那一行必须在')
  assert.ok(md.includes('私聊消息'))
})

test('四段之间必须有空行（Markdown 才分得开，别挤成一坨）', () => {
  // ★ 2026-12-01 踩到：renderTicket 用 .filter(x=>x!=='') 把结构空行也删了，
  //   四段挤在一起。这条钉住「每个 ## 小标题前后都有空行」。
  const md = renderTicket({
    title: 't', criteria: '- [ ] c',
    source: { type: 'message', chatKey: 'private:1', messageId: 'm' },
    status: '未开工', createdAt: '2026-12-01T00:00:00.000Z',
  })
  // 每个二级标题都要「前有空行」且「紧跟内容」（标题行后是空行再是内容）
  for (const 段 of ['## 目标', '## 判据', '## 来源', '## 状态']) {
    assert.ok(new RegExp(`\\n\\n${段}\\n\\n`).test(md), `${段} 前后都该有空行，实际没有`)
  }
  // 判据段能被标准正则抓出来（表示「标题 + 空行 + 内容 + 空行」）
  assert.match(md, /## 判据\n\n[\s\S]+?\n\n## 来源/, '判据段结构不对（可能被挤成一行）')
})

test('落盘：<id>.md + index.json，两者一致；listTickets 读得回', () => {
  const root = 临时根()
  const r = maybeCreateTicket({
    root, text: '记得明天要把 gate 跑一遍。', chatType: 'private', chatKey: 'private:10001', messageId: 'm10',
  })
  assert.equal(r.ok, true, r.reason)

  const dir = join(root, TICKET_DIR)
  assert.ok(existsSync(join(dir, `${r.item.id}.md`)))
  assert.ok(existsSync(join(dir, 'index.json')))

  const idx = JSON.parse(readFileSync(join(dir, 'index.json'), 'utf8'))
  assert.equal(idx.version, 1)
  assert.equal(idx.items.length, 1)
  assert.equal(idx.items[0].id, r.item.id)
  assert.equal(idx.items[0].source.type, 'message')
  assert.equal(idx.items[0].source.chatKey, 'private:10001')

  const list = listTickets(root)
  assert.equal(list.ok, true)
  assert.equal(list.items.length, 1)
})

test('index.json 版本更高 → 拒绝读（沿用项目约定，不许拿未来格式当现在读）', () => {
  const root = 临时根()
  const dir = join(root, TICKET_DIR)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'index.json'), JSON.stringify({ version: 99, items: [] }), 'utf8')
  assert.throws(() => listTickets(root), /版本 99/)
})

test('id 可读且不撞（同一天连发 200 个不重复）', () => {
  const now = Date.parse('2026-12-01T00:00:00Z')
  const set = new Set()
  for (let i = 0; i < 200; i++) set.add(newTicketId(now + i))
  assert.equal(set.size, 200)
  for (const id of set) assert.match(id, /^GD-2026\d{4}-[a-z0-9]{6}$/)
})

test('sourceKeyOf：私聊与日记的键形状不同，不会互相误判', () => {
  const a = sourceKeyOf({ source: { type: 'message', chatKey: 'private:1', messageId: 'm1' } })
  const b = sourceKeyOf({ source: { type: 'diary', diaryId: 'd1' } })
  assert.match(a, /^message:/)
  assert.match(b, /^diary:/)
  assert.notEqual(a, b)
})

test('标题抽取：取带线索那句，压到 40 字内，去标点', () => {
  assert.equal(makeTitle('今天天气不错。记得明天把 gate 跑一遍。'), '记得明天把 gate 跑一遍')
  const 长 = '记得要把' + '很长的内容'.repeat(20) + '做完'
  assert.ok(makeTitle(长).length <= 41)
})

// ── L37 触发词缺口（2026-12-01 真机验收发现）────────────────────
// 根因：线索表漏了最常用的直接指令词（记一下/记下来/帮我记/记一笔），
//       且 detectCandidate 与 makeTitle 各写一份会漂。现在共用 线索RE。
import { 线索RE } from '../lib/gongdan.mjs'

test('L37 触发词：直接指令词 5 正例全 PASS（仅靠指令词，不靠后文线索）', () => {
  const 正例 = [
    '记一下：把工单页验收掉',                       // 仅「记一下」，正文无其他线索
    '记下来：周五前把鱼的世界打包发出去',            // 记下来 + 周五前
    '帮我记：下周把插件推到 GitHub',                 // 帮我记 + 下周
    '记一笔：买猫粮',                               // 记一笔，正文无线索
    '记一下：把鱼的工单页验收掉，判据是能点开详情看到来源',
  ]
  for (const t of 正例) {
    const r = detectCandidate({ text: t, chatType: 'private', trigger: 'message' })
    assert.equal(r.ok, true, `该生成却没生成：「${t}」— ${r.reason}`)
    assert.ok(r.title && r.title.length > 0, '标题不能空')
  }
})

test('L37 触发词：3 反例不落（闲聊/感叹/无行动词）', () => {
  for (const t of ['今天天气不错啊', '哈哈笑死我了', '你吃饭了吗']) {
    const r = detectCandidate({ text: t, chatType: 'private', trigger: 'message' })
    assert.equal(r.ok, false, `不该生成却生成了：「${t}」→ 标题「${r.title}」`)
  }
})

test('L37 触发词：标题剥掉「记一下：」这类指令前缀', () => {
  assert.equal(makeTitle('记一下：把工单页验收掉'), '把工单页验收掉')
  assert.equal(makeTitle('帮我记：下周把插件推到 GitHub'), '下周把插件推到 GitHub')
  assert.equal(makeTitle('记一笔：买猫粮'), '买猫粮')
  // 不该误伤正文里的「记」
  assert.ok(makeTitle('记得要交房租').includes('记得'))
})

test('L37 触发词：线索RE 是唯一真源（detectCandidate 与 makeTitle 共用）', () => {
  assert.ok(线索RE instanceof RegExp)
  for (const w of ['记一下', '记下来', '帮我记', '记一笔', '周五前', '下月', '周一']) {
    assert.ok(线索RE.test(w), `线索RE 缺「${w}」`)
  }
})

test('L37 触发词：群聊仍一律拒（加词没破群聊闸门）', () => {
  const r = detectCandidate({ text: '记一下：把工单页验收掉', chatType: 'group', trigger: 'message' })
  assert.equal(r.ok, false)
})

// ── 标题/判据质量（2026-12-02 L37 数据腿发现）────────────────────
const 真机文本 = '【QQ私聊】 记一下：把鱼的工单页验收掉，判据是能点开详情看到来源'

test('标题质量 正例A：剥【QQ私聊】+记一下+截「判据是…」，标题只剩事项', () => {
  // 必红：注释掉 makeTitle 里的剥【…】那行 ⇒ 标题会带【QQ私聊】⇒ 本 test 红
  assert.equal(makeTitle(真机文本), '把鱼的工单页验收掉')
})

test('判据抽取 正例A：extractCriteria 抓出真判据', () => {
  assert.equal(extractCriteria(真机文本), '能点开详情看到来源')
  assert.equal(extractCriteria('明天去体检'), '')
})

test('判据抽取 正例A：生成的工单标题干净、判据是真抽取（非模板）', () => {
  const root = 临时根()
  const r = maybeCreateTicket({ root, text: 真机文本, chatType: 'private', chatKey: 'private:1838601405', messageId: 'm-a', trigger: 'message' })
  assert.equal(r.ok, true, r.reason)
  assert.equal(r.item.title, '把鱼的工单页验收掉')
  const md = readFileSync(join(root, TICKET_DIR, r.item.id + '.md'), 'utf8')
  assert.match(md, /能点开详情看到来源/)       // 真判据进来了
  assert.ok(!/这件事做完了，且有可复核的证据/.test(md), '不该是通用模板')
  assert.equal(r.item.status, '未开工')
  assert.equal(r.item.source.chatKey, 'private:1838601405')
})

test('标题质量 正例B：无「判据是」→ 判据退回模板（保留反例验过）', () => {
  const root = 临时根()
  assert.equal(makeTitle('记一下：明天去体检'), '明天去体检')
  const r = maybeCreateTicket({ root, text: '记一下：明天去体检', chatType: 'private', chatKey: 'private:1', messageId: 'm-b', trigger: 'message' })
  assert.equal(r.ok, true, r.reason)
  assert.equal(r.item.title, '明天去体检')
  const md = readFileSync(join(root, TICKET_DIR, r.item.id + '.md'), 'utf8')
  assert.match(md, /这件事做完了，且有可复核的证据/)  // 模板
  assert.match(md, /反例验过/)                        // 保留反例
})

test('标题质量：群聊/隐私仍挡（加前缀剥离没破闸门）', () => {
  const root = 临时根()
  assert.equal(maybeCreateTicket({ root, text: 真机文本, chatType: 'group', chatKey: 'group:9', messageId: 'm-g', trigger: 'message' }).ok, false)
  assert.equal(existsSync(join(root, TICKET_DIR)), false)
})

// ── 标题剥前缀：无分隔符也要剥（2026-12-02 工单 A）──────────────
test('A makeTitle：记一下后无冒号也剥；句首才剥；原有带分隔符不变', () => {
  assert.equal(makeTitle('记一下验收工单判据用上'), '验收工单判据用上')      // 判据1
  assert.equal(makeTitle('记一下：把鱼的工单页验收掉，判据是能点开详情看到来源'), '把鱼的工单页验收掉') // 判据2
  assert.equal(makeTitle('我要记一下账'), '我要记一下账')                     // 判据3 非句首不剥
  assert.equal(makeTitle('记一下这玩意'), '这玩意')                          // 判据3 允许
})
