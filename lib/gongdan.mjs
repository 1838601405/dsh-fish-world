// 鱼的工单：从私聊/日记里认出「要办的事」，落成成型工单。
//
// ★ 定位（工单原文）：工单是鱼自己的记事本——把聊天/日记里冒出来的「要办的事」记下来，
//   不是把主人变成派活的人。
//
// 边界（工单六）：
//   · 只记事，不自动执行工单内容
//   · 群聊一律不落工单
//   · 第三方隐私不落盘
//   · 不进人设 / 前缀 / 系统提示
//   · 不搞任务管理系统全套（不看板 / 不排期 / 不提醒轰炸）
//
// 判据全部落在 tests/gongdan.test.mjs，每条都能红。
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, relative, resolve } from 'node:path'

/** 工单目录名（世界根下）。 */
export const TICKET_DIR = '鱼的工单'
/** index.json 的 schema 版本。 */
export const INDEX_VERSION = 1
/** 去重窗口：7 天（工单判据 2）。 */
export const DEDUPE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000

/** 状态机：只许按这个方向流转。 */
export const STATUSES = Object.freeze(['未开工', '进行中', '等拍板', '已验', '搁置'])
export const STATUS_FLOW = Object.freeze({
  未开工: ['进行中', '等拍板', '搁置'],
  进行中: ['已验', '等拍板', '搁置'],
  等拍板: ['进行中', '已验', '搁置'],
  搁置: ['未开工', '进行中'],
  已验: [], // 终态：不许回退（要重开就新建一张，别改历史）
})

// ── 零、index.json 的 JSON schema（工单 C）────────────────────────────
//
// 工单（修订版）C 项：index.json 用 JSON schema 强约束，**缺字段 → 拒绝生成并回退**，
// 不做事后文本解析。这里是一份**手写、零依赖**的校验器（够用就好，不引 ajv）。
//
// ★ 为什么手写不引库：验的是 6 个固定字段，引一个 schema 库反而多一个依赖要维护。
//   真要换 ajv 也只是把 validateTicketSchema 的实现换掉，契约不变。
export const TICKET_SCHEMA = Object.freeze({
  type: 'object',
  required: ['id', 'title', 'status', 'source', 'createdAt', 'updatedAt'],
  properties: {
    id: { type: 'string', minLength: 1 },
    title: { type: 'string', minLength: 1 },
    status: { type: 'string', enum: STATUSES },
    source: {
      type: 'object',
      required: ['type'],
      properties: {
        type: { type: 'string', enum: ['message', 'diary'] },
        chatKey: { type: 'string' },
        messageId: { type: 'string' },
        diaryId: { type: 'string' },
      },
    },
    createdAt: { type: 'string', format: 'date-time' },
    updatedAt: { type: 'string', format: 'date-time' },
  },
})

function isIsoDate(s) {
  return typeof s === 'string' && s.length >= 10 && Number.isFinite(Date.parse(s))
}

/**
 * 按 TICKET_SCHEMA 校验一张工单条目。返回 {ok, errors:[]}。
 * 缺字段 / 类型不对 / 枚举越界 / 日期不可解析 —— 全部列进 errors，不抛。
 */
export function validateTicketSchema(item) {
  const errors = []
  const it = item && typeof item === 'object' ? item : {}
  for (const key of TICKET_SCHEMA.required) {
    if (!(key in it) || it[key] == null) errors.push(`缺字段：${key}`)
  }
  if (it.id != null && (typeof it.id !== 'string' || !it.id)) errors.push('id 必须是非空字符串')
  if (it.title != null && (typeof it.title !== 'string' || !it.title)) errors.push('title 必须是非空字符串')
  if (it.status != null && !STATUSES.includes(it.status)) errors.push(`status 不在枚举里：${it.status}`)
  if (it.source != null) {
    if (typeof it.source !== 'object' || Array.isArray(it.source)) {
      errors.push('source 必须是对象')
    } else {
      if (!['message', 'diary'].includes(it.source.type)) errors.push(`source.type 非法：${it.source.type}`)
      if (it.source.type === 'message' && !it.source.chatKey) errors.push('source.type=message 但缺 chatKey')
      if (it.source.type === 'diary' && !it.source.diaryId) errors.push('source.type=diary 但缺 diaryId')
    }
  }
  if (it.createdAt != null && !isIsoDate(it.createdAt)) errors.push('createdAt 不是可解析的时间')
  if (it.updatedAt != null && !isIsoDate(it.updatedAt)) errors.push('updatedAt 不是可解析的时间')
  return { ok: errors.length === 0, errors }
}

// ── 一、识别 ────────────────────────────────────────────────

/**
 * 「要办的事」的口语线索（**唯一真源**）。
 *
 * ★ 2026-12-01 L37 真机验收发现：原来这张表漏了最常用的**直接指令词**——
 *   「记一下：X」「记下来：X」「帮我记：X」这类，X 本身不含任何线索时会被判「没看出要办的事」。
 *   修法：加一组直接指令词（命中即认定要办的事，不依赖后文）+ 补时间词（周X / 上周 / 下月 / 周五前）。
 *
 * ★ 为什么抽成一个常量：原先 detectCandidate 和 makeTitle 各写一份，
 *   两份会漂（这次就是两份都缺同样的词）。现在共用，改一处两处都生效。
 */
export const 线索RE = /记一下|记下来|记一笔|记个|帮我记下|帮我记|要(做|办|改|修|加|弄|写|装|买|问|查|试试|看看)|记得|别忘了|待办|回头|下次|计划|打算|明天|后天|大后天|下周|上周|这周|周[一二三四五六日天]|下月|月底|截止|之前|需要|得去|TODO|FIXME/i

/**
 * 判断一段内容是不是「可执行事项」。
 *
 * ★ 优先规则，零模型调用（工单五：识别优先规则）。
 *   只认**私聊 / 日记**；群聊直接拒绝（工单判据 5）。
 *
 * @param {{text?:string, chatType?:string, trigger?:string}} input
 *   chatType: 'private' | 'group' | 'diary'
 *   trigger: 'message' | 'diary'（来源类型，写进 ticket.source.type）
 * @returns {{ok:boolean, title?:string, reason?:string, sourceType?:string}}
 */
export function detectCandidate({ text, chatType, trigger } = {}) {
  const body = String(text == null ? '' : text).trim()
  const type = String(chatType || '').trim()
  const trig = String(trigger || (type === 'diary' ? 'diary' : 'message')).trim()

  // 判据 5：群聊一律不认（阳性对照见测试：同文本 private 必须认）
  if (type === 'group') return { ok: false, reason: '群聊不落工单' }
  if (type !== 'private' && type !== 'diary') return { ok: false, reason: '只认私聊和日记' }
  if (!body) return { ok: false, reason: '空内容' }

  // 判据 3：第三方隐私先挡（挡住就不往下走，免得标题里带出去）
  const p = checkPrivacy(body)
  if (!p.ok) return { ok: false, reason: p.reason }

  // 「要办的事」的口语线索：先看有没有这类词
  if (!线索RE.test(body)) return { ok: false, reason: '没看出要办的事' }

  const title = makeTitle(body)
  if (!title) return { ok: false, reason: '凑不出标题' }

  // 判据 1：缺判据或来源就拒绝 —— 这里先看「来源」够不够（来源由调用方补 chatKey/diaryId）
  return { ok: true, title, sourceType: trig === 'diary' ? 'diary' : 'message' }
}

/**
 * 从正文抽一句话标题：取第一句带线索的话，压到 40 字内。
 * 不调模型（工单五：零模型调用优先）。
 */
export function makeTitle(text) {
  const body = String(text || '').replace(/\s+/g, ' ').trim()
  if (!body) return ''
  const 句 = body.split(/(?<=[。！？!?；;])/).map((s) => s.trim()).filter(Boolean)
  let 命中 = 句.find((s) => 线索RE.test(s)) || 句[0] || body
  // ★ 2026-12-02 修：先剥【…】前缀（如「【QQ私聊】」，桥给私聊正文加的），
  //   再剥指令前缀（记一下…），再把「判据是…」及其后截掉 —— 标题只留事项本身。
  //   原来剥离正则锚定 ^，前面多了「【QQ私聊】」就整条失配（L37 数据腿发现）。
  命中 = 命中.replace(/^【[^】]{1,10}】\s*/, '')
  const 压 = 命中
    // 需分隔符的（记得/别忘了/记个/帮我记下）：无分隔符时它们是「remember to」本身，别剥
    .replace(/^(帮我记下|记个|记得|别忘了)\s*[:：,，、]\s*/, '')
    // 核心指令动词（记一下/记下来/记一笔/帮我记）：后可直接接内容，**无分隔符也剥**（工单A）；只剥句首
    .replace(/^(记一下|记下来|记一笔|帮我记)\s*[:：,，、]?\s*/, '')
    .replace(/^[-*·•\d.、\s]+/, '')
    .replace(/[，,;；]?\s*(?:判据|验收标准|怎么算办完|做完的标准|验收点)\s*(?:是|:|：).*$/, '')
    .replace(/[。！？!?；;]+$/, '')
    .trim()
  if (!压) return ''
  return 压.length > 40 ? 压.slice(0, 40) + '…' : 压
}

/**
 * 从正文里抽「真判据」：抓「判据是 X / 验收标准：X / 怎么算办完 X」里的 X。
 * 命中就用真判据（如「能点开详情看到来源」）；未命中才用模板（默认判据）。
 * @returns {string} 抽到的判据文本，或 ''
 */
export function extractCriteria(text) {
  const m = String(text || '').match(
    /(?:判据|验收标准|怎么算办完|做完的标准|验收点)\s*(?:是|:|：)\s*([^。；;\n]{2,80})/,
  )
  return m ? String(m[1]).trim() : ''
}

// ── 二、隐私 ────────────────────────────────────────────────

/**
 * 第三方隐私检查（判据 3）：他人私聊内容、联系方式一律拒绝落盘。
 *
 * ★ 口径：**挡的是「别人的东西」和「能定位到真人的联系方式」**，
 *   不挡鱼自己的感受、不挡公开信息（BV 号 / 链接 / 群号都放行）。
 */
export function checkPrivacy(text) {
  const s = String(text == null ? '' : text)

  // ① 联系方式：手机号 / 邮箱 / 微信 QQ 号这类「能直接找上门」的
  if (/(?<!\d)1[3-9]\d{9}(?!\d)/.test(s)) return { ok: false, reason: '含手机号（第三方隐私）' }
  if (/[\w.+-]+@[\w-]+\.[\w.-]{2,}/.test(s)) return { ok: false, reason: '含邮箱（第三方隐私）' }
  if (/(?:微信|wechat|vx|v信)\s*[:：]?\s*[a-zA-Z][-_a-zA-Z0-9]{5,19}/i.test(s)) {
    return { ok: false, reason: '含微信号（第三方隐私）' }
  }
  // QQ 号：5-11 位纯数字且前面有「QQ」字样才拦（裸数字可能是数量/时间，不拦）
  if (/(?:QQ|qq)\s*[:：]?\s*\d{5,11}/.test(s)) return { ok: false, reason: '含 QQ 号（第三方隐私）' }
  // 身份证 / 银行卡这类长数字串
  if (/(?<!\d)\d{17}[\dXx](?!\d)/.test(s)) return { ok: false, reason: '含身份证号（第三方隐私）' }
  if (/(?<!\d)\d{16,19}(?!\d)/.test(s)) return { ok: false, reason: '含长串数字（疑似卡号）' }

  // ② 明确标注的「别人说的」原话转述
  if (/(?:他说|她说|他们?说|某人说|XX说|某某说)[:：]/.test(s)) {
    return { ok: false, reason: '转述他人原话（第三方隐私）' }
  }

  return { ok: true }
}

// ── 三、渲染 ────────────────────────────────────────────────

/**
 * 渲染成 Markdown 四段（工单二：目标/判据/来源/状态）。
 * 判据 1 的落点：criteria 或 source 缺一个就抛 —— 调用方据此拒绝生成。
 */
export function renderTicket(ticket) {
  const t = ticket && typeof ticket === 'object' ? ticket : {}
  const 目标 = String(t.title || '').trim()
  const 判据 = String(t.criteria || '').trim()
  const 来源 = t.source && typeof t.source === 'object' ? t.source : null
  const 状态 = String(t.status || '未开工').trim()

  // ★ 判据 1：缺「判据」或「来源」→ 拒绝生成
  if (!目标) throw new Error('缺目标')
  if (!判据) throw new Error('缺判据')
  if (!来源 || !来源.type) throw new Error('缺来源')
  if (!STATUSES.includes(状态)) throw new Error(`状态非法：${状态}`)

  const 来源行 = 来源.quote ? `\n> ${String(来源.quote).replace(/\n/g, ' ')}` : ''
  // ★ 2026-12-01 修：原来用 `.filter(x => x !== '')` 把**结构性空行**也删了，
  //   Markdown 四段挤在一起（标题下直接接正文），人和渲染器都读着别扭。
  //   现在：可选行（消息/日记/原文）为空才丢，结构空行一律保留。
  const 可选 = []
  if (来源.messageId) 可选.push(`- 消息：${来源.messageId}`)
  if (来源.diaryId) 可选.push(`- 日记：${来源.diaryId}`)
  return [
    `# ${目标}`,
    '',
    '## 目标',
    '',
    目标,
    '',
    '## 判据',
    '',
    判据,
    '',
    '## 来源',
    '',
    `- 类型：${来源.type === 'diary' ? '日记' : '私聊消息'}`,
    `- 位置：${String(来源.chatKey || 来源.diaryId || '（未记录）')}`,
    ...可选,
    `- 记于：${String(t.createdAt || new Date().toISOString())}`,
    来源行,
    '',
    '## 状态',
    '',
    `**${状态}**${t.updatedAt ? `（更新于 ${t.updatedAt}）` : ''}`,
    '',
  ].join('\n') + '\n'
}

// ── 四、存储 ────────────────────────────────────────────────

function dirOf(root) {
  const base = String(root || '').trim()
  if (!base) throw new Error('缺世界根')
  return join(base, TICKET_DIR)
}

function indexPath(root) {
  return join(dirOf(root), 'index.json')
}

function 读索引(root) {
  const file = indexPath(root)
  if (!existsSync(file)) return { version: INDEX_VERSION, items: [] }
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
    // 版本规则（沿用项目约定）：更高版本拒绝读，更低版本当作 v1 迁就
    const v = Number(raw?.version) || 0
    if (v > INDEX_VERSION) throw new Error(`index.json 版本 ${v} 比本程序（${INDEX_VERSION}）新，拒绝读`)
    return { version: INDEX_VERSION, items: Array.isArray(raw?.items) ? raw.items : [] }
  } catch (e) {
    if (e && /拒绝读/.test(String(e.message))) throw e
    // 坏结构不覆盖（沿用项目规矩）：当作空索引继续，但不写回，交给上层报
    return { version: INDEX_VERSION, items: [], broken: true }
  }
}

function 原子写(file, value) {
  mkdirSync(join(file, '..'), { recursive: true })
  const tmp = file + '.tmp-' + process.pid + '-' + Date.now()
  writeFileSync(tmp, JSON.stringify(value, null, 2), 'utf8')
  renameSync(tmp, file)
}

/**
 * 生成一个工单 id：日期 + 短随机，可读且不撞。
 * ★ 2026-12-07：随机段从 4 位加到 6 位 —— 4 位（36⁴≈168 万）在同一天连发 200 个时
 *   约 1.2% 会撞一次（生日问题），实测全量测试偶发红过一次。6 位把概率压到万分级。
 */
export function newTicketId(nowMs = Date.now()) {
  const d = new Date(nowMs)
  const ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`
  const rnd = Math.random().toString(36).slice(2, 8).padEnd(6, '0')
  return `GD-${ymd}-${rnd}`
}

/**
 * 保存一张工单：写 <id>.md + 更新 index.json。原子写。
 * ★ 判据 1 在这里也拦一次（renderTicket 会抛），失败不落半张。
 */
export function saveTicket(root, ticket, { nowMs = Date.now() } = {}) {
  const t = { ...(ticket || {}) }
  t.id = String(t.id || newTicketId(nowMs))
  t.status = String(t.status || '未开工')
  t.createdAt = String(t.createdAt || new Date(nowMs).toISOString())
  t.updatedAt = String(t.updatedAt || t.createdAt)

  const md = renderTicket(t) // 缺判据/来源会在这里抛 ⇒ 不落盘
  const idx = 读索引(root)
  const item = {
    id: t.id,
    title: t.title,
    status: t.status,
    source: {
      type: t.source.type,
      chatKey: t.source.chatKey || '',
      messageId: t.source.messageId || '',
      diaryId: t.source.diaryId || '',
    },
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
    origin: String(t.origin || 'auto'),
  }
  // ★ 工单 C：落盘前按 schema 强校验，缺字段/类型不对就拒绝（抛给上层回退）。
  const check = validateTicketSchema(item)
  if (!check.ok) throw new Error('工单 schema 不合法：' + check.errors.join('；'))

  const dir = dirOf(root)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, `${t.id}.md`), md, 'utf8')
  idx.items.unshift(item)
  idx.version = INDEX_VERSION
  原子写(indexPath(root), idx)
  return { ok: true, item, path: join(dir, `${t.id}.md`) }
}

/** 读工单索引（只读，不改盘）。每条按 schema 标一下合不合法（坏条不崩，标出来）。 */
export function listTickets(root) {
  const idx = 读索引(root)
  const items = idx.items.map((it) => {
    const v = validateTicketSchema(it)
    return v.ok ? it : { ...it, invalid: true, invalidReason: v.errors.join('；') }
  })
  return { ok: true, items, broken: Boolean(idx.broken) }
}

/**
 * 读单张正文（只读，A8 · 2026-12-05，给 Web 面板用）。
 * ★ 两道保护：id 只许安全字符；拼出来的路径必须仍在 `鱼的工单` 目录内（防越权读世界根外文件）。
 * 返回 { ok, status, body } / { ok:false, status:400|404|500, error } —— status 给路由直接用。
 */
export function readTicket(root, id) {
  const safe = String(id || '').trim()
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(safe)) return { ok: false, status: 400, error: '工单 id 不合法' }
  let dir = ''
  try { dir = dirOf(root) } catch (e) { return { ok: false, status: 400, error: String(e?.message || e) } }
  const file = join(dir, `${safe}.md`)
  const rel = relative(dir, resolve(file))
  if (rel.startsWith('..') || isAbsolute(rel)) return { ok: false, status: 400, error: '越权路径' }
  if (!existsSync(file)) return { ok: false, status: 404, error: '没有这张工单' }
  try {
    return { ok: true, status: 200, id: safe, body: readFileSync(file, 'utf8') }
  } catch (e) {
    return { ok: false, status: 500, error: String(e?.message || e) }
  }
}

/**
 * 状态流转（判据 4）：非法流转直接拒绝。
 * 只改 index.json 的状态行 + 重渲染 md 的状态段。
 */
export function transition(root, id, next, { nowMs = Date.now() } = {}) {
  const idx = 读索引(root)
  const item = idx.items.find((x) => x && x.id === id)
  if (!item) return { ok: false, error: `没有这张工单：${id}` }
  const from = String(item.status || '未开工')
  const to = String(next || '').trim()
  if (!STATUSES.includes(to)) return { ok: false, error: `状态非法：${to}` }
  const 允许 = STATUS_FLOW[from] || []
  if (!允许.includes(to)) return { ok: false, error: `不能从「${from}」直接到「${to}」` }

  item.status = to
  item.updatedAt = new Date(nowMs).toISOString()
  原子写(indexPath(root), idx)

  // md 里那一段也跟着改（读不到就不改，不新建）
  const file = join(dirOf(root), `${id}.md`)
  try {
    const md = readFileSync(file, 'utf8')
    const 换 = md.replace(/^## 状态\n\n\*\*.+\*\*.*$/m, `## 状态\n\n**${to}**（更新于 ${item.updatedAt}）`)
    writeFileSync(file, 换, 'utf8')
  } catch {}

  return { ok: true, item }
}

// ── 五、去重 ────────────────────────────────────────────────

/** 把标题压成可比较的键：去标点空白、转小写。 */
function 归一(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, '')
}

/** 简单相似度：两个归一串的最长公共子序列占比（够用就好，不引库）。 */
export function similarity(a, b) {
  const A = 归一(a)
  const B = 归一(b)
  if (!A || !B) return 0
  if (A === B) return 1
  const m = A.length
  const n = B.length
  // LCS 的滚动数组版
  let prev = new Array(n + 1).fill(0)
  for (let i = 1; i <= m; i++) {
    const cur = new Array(n + 1).fill(0)
    for (let j = 1; j <= n; j++) {
      cur[j] = A[i - 1] === B[j - 1] ? prev[j - 1] + 1 : Math.max(prev[j], cur[j - 1])
    }
    prev = cur
  }
  return (prev[n] * 2) / (m + n)
}

/**
 * 7 天内同来源 / 高相似标题去重（判据 2）。
 * @returns {{ok:boolean, duplicate?:object, reason?:string}}
 */
export function dedupe({ items, sourceKey, title, nowMs = Date.now() } = {}) {
  const list = Array.isArray(items) ? items : []
  const key = String(sourceKey || '')
  const t = String(title || '')
  const 起点 = nowMs - DEDUPE_WINDOW_MS

  for (const it of list) {
    if (!it || typeof it !== 'object') continue
    const 时间 = Date.parse(it.createdAt || '')
    if (Number.isFinite(时间) && 时间 < 起点) continue // 超过 7 天，不算重复
    const 同来源 = key && sourceKeyOf(it) === key
    if (同来源) return { ok: false, duplicate: it, reason: '7 天内同来源已有工单' }
    if (t && similarity(it.title, t) >= 0.8) {
      return { ok: false, duplicate: it, reason: '7 天内有高相似标题的工单' }
    }
  }
  return { ok: true }
}

/** 把一张工单的来源压成一个可比较的键。 */
export function sourceKeyOf(item) {
  const s = item && typeof item === 'object' ? item.source || {} : {}
  const type = String(s.type || '')
  if (type === 'diary') return `diary:${String(s.diaryId || '')}`
  return `message:${String(s.chatKey || '')}#${String(s.messageId || '')}`
}

// ── 六、编排：从一段内容到一张工单（判据 1/2/3/5/7 在这里汇合） ────────

/**
 * 主入口：给一段内容，尝试生成一张工单。
 * **任何失败都返回 {ok:false, reason}，绝不抛**（判据 7：不打扰聊天）。
 *
 * @param {object} input
 *   root        世界根（必填）
 *   text        原文
 *   chatType    'private' | 'diary' | 'group'
 *   trigger     'message' | 'diary'
 *   chatKey     私聊 chatKey
 *   messageId   消息 id
 *   diaryId     日记 id
 *   criteria    判据（可选，缺省按模板生成）
 *   nowMs       注入时钟（测试用）
 */
export function maybeCreateTicket(input = {}) {
  try {
    const {
      root, text, chatType, trigger, chatKey, messageId, diaryId, criteria, nowMs = Date.now(),
    } = input
    if (!root) return { ok: false, reason: '缺世界根' }

    const d = detectCandidate({ text, chatType, trigger })
    if (!d.ok) return { ok: false, reason: d.reason }

    // 判据 1：来源必须有（私聊要 chatKey+messageId 至少一个；日记要 diaryId）
    const source = { type: d.sourceType, chatKey: String(chatKey || ''), messageId: String(messageId || ''), diaryId: String(diaryId || ''), quote: String(text || '').slice(0, 200) }
    if (source.type === 'diary' && !source.diaryId) return { ok: false, reason: '缺来源：日记 id' }
    if (source.type === 'message' && !source.chatKey) return { ok: false, reason: '缺来源：chatKey' }
    if (!String(criteria || '').trim()) {
      // 没给判据：先试着从正文抽真判据，抽不到才算「自动模板」
      source.criteriaAuto = !extractCriteria(text)
    }

    // 判据 2：去重
    const idx = 读索引(root)
    const dup = dedupe({ items: idx.items, sourceKey: sourceKeyOf({ source }), title: d.title, nowMs })
    if (!dup.ok) return { ok: false, reason: dup.reason, duplicateId: dup.duplicate?.id }

    // 判据：显式给的优先；否则从正文抽真判据；再否则用能红的模板。
    const 显式判据 = String(criteria || '').trim()
    const 抽 = 显式判据 ? '' : extractCriteria(text)
    const finalCriteria = 显式判据 || (抽 ? `- [ ] ${抽}\n- [ ] 反例验过：故意做错一次，判据会红` : 默认判据(d.title))
    const ticket = {
      title: d.title,
      criteria: finalCriteria,
      source,
      status: '未开工',
      createdAt: new Date(nowMs).toISOString(),
      origin: String(input.origin || 'auto'),
    }
    const saved = saveTicket(root, ticket, { nowMs })
    return { ok: true, item: saved.item, path: saved.path }
  } catch (e) {
    // 判据 7：失败不打扰聊天，把原因交回去让调用方记 activity
    return { ok: false, reason: String(e && e.message ? e.message : e) }
  }
}

/** 自动判据模板：写清「怎么算办完」，不许写成「应该没问题」。 */
export function 默认判据(title) {
  const t = String(title || '').replace(/…$/, '')
  return [
    `- [ ] 「${t}」这件事做完了，且有可复核的证据（截图 / 命令输出 / 文件）`,
    '- [ ] 反例验过：故意做错一次，判据会红',
  ].join('\n')
}

// ── 七、activity 文案（不抄正文，工单二） ─────────────────────────

/** 生成 activity 里那一行。**只写 id / 原因，不抄正文**。 */
export function activityLine(result, id) {
  if (result && result.ok) return `[工单] 生成 ${result.item?.id || id || ''}`
  return `[工单] 跳过（${String(result?.reason || '未知')}）`
}

/**
 * 从「会话旁听」里判断这条 QQ 用户消息该不该喂工单，以及它的 chatType/chatKey。
 *
 * ★ 2026-12-02 L37 数据腿：主人私聊走 dsh-qq-bridge → DSH 会话，**不经过** from-bridge，
 *   所以原来只挂在 receive()(from-bridge) 的 gongdan 对主人私聊永不触发。改挂到会话旁听。
 *   桥注入时 source 只有 {kind:'qq'}、不带 chatKey，所以这里靠：
 *     · 主人会话（world.isOwnerSession）⇒ private:<ownerQQ>（owner 是桥识别的，不靠白名单）
 *     · 其余绑定会话（qqInbox.chatKeyForSession）⇒ 用它返回的真 chatKey
 *     · 都不是（陌生人/未绑定）⇒ null，不生成（判据3：白名单外私聊不生成）
 *
 * 纯函数，好单测：不读 ctx、不写盘。
 * @returns {{chatType:'private'|'group'|'', chatKey:string}|null}
 */
export function observeTarget({ isOwnerSession = false, ownerQQ = '', boundChatKey = '' } = {}) {
  let chatKey = ''
  if (isOwnerSession) chatKey = ownerQQ ? `private:${ownerQQ}` : ''
  else if (boundChatKey) chatKey = String(boundChatKey)
  if (!chatKey) return null
  const chatType = /^private:/.test(chatKey) ? 'private' : (/^group:/.test(chatKey) ? 'group' : '')
  return { chatType, chatKey }
}
