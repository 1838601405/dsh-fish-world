// 本地 HTTP 面：给设置页 / 手工调试 / 其它插件用。
// 写操作只允许 loopback（和 bridge 的设置页同一台机器）。
import { oneLine, fileExists } from './util.mjs'
import { listTickets as gongdanListTickets, readTicket as gongdanReadTicket } from './gongdan.mjs'
// ★ A12：工单外部真源（sourceDir 配了才用；空着走上面老路径，逐字不变）。
import { listSourceTickets, readSourceTicket } from './gongdan-source.mjs'
import { claimTicket, transitionTicket, appendProgress } from './gongdan-write.mjs'
import { bridgeGuardStatus, patchBridgeNow } from './bridge-patch.mjs'
import { DSH_HOME } from './paths.mjs'
import { normalizeMessage } from './qq.mjs'
import { personaPreset, personaPresetList } from './persona-presets.mjs'
// 面板那一行「当前人设来自[哪个预设/版本/什么时候应用的]」的数据源
import { readApplied } from './fishcard-preset.mjs'
// 酒馆做法一 + 二：设置面（每项标层级 + 启用/命中/上次触发）
import { parseCard } from './fishcard.mjs'
import { readSwitches } from './fishcard-switch.mjs'
import { conditionPanel } from './fishcard-panel.mjs'
import { environmentView } from './env.mjs'
import { capabilityCatalog } from './capabilities.mjs'
import { declareSelf, readModpack, readScope, repairSelfLink, retireAdvice, setModEnabled, toolInventory } from './hub.mjs'
import { describeHome, readActions, dayKeyShanghai } from './actions.mjs'
import { applyWardrobeImport, briefPreview, listMemoryEntries, memoryAction, readMemoryLedger, recallPreview } from './memory-hub.mjs'
import { chatWithModel, readModelConfig, saveModelConfig } from './model-api.mjs'
import { buildFishSnapshot } from './fish-snapshot.mjs'
import { readUiState, writeUiStateKey, uiStatePath, WORLD_ROOT_DEFAULT } from './ui-state.mjs'
import { addCandidate, setStatus, listByStatus } from './meme-store.mjs'
import { extractQuote, extractCandidate, repeatedQuote } from './meme-capture.mjs'
import { clearUpdateCache, dependencyCheck, updateCheck } from './doctor.mjs'
import { declareDependencies, declaredStatus, runInstall, uninstall } from './install.mjs'
import { listDir, listRoots } from './fspick.mjs'
import { writeKnowledgeSecret } from './knowledge.mjs'
import { writeStickerVisionSecret } from './sticker-vision.mjs'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, resolve, relative } from 'node:path'
import { tallyDayFile } from './activity.mjs'
import { suggestReplies, GENERIC_OPENINGS, SUGGEST_MAX_TOKENS, SUGGEST_CONTEXT } from './reply-suggest.mjs'
import { readOwnerSession, syncOwnerSession, readBridgeToken } from './bridge-config.mjs'
import { checkConfirm } from './confirm-guard.mjs'
import { readPending as readSlotPending, shapePending as shapeSlotPending, reviewPending as reviewSlotPending } from './slot-review.mjs'
import { resolveSlotEncoder } from './slot-encoder.mjs'
import { appendLatency, latencyLogPath, latencyRecord } from './latency-log.mjs'
import { listSessionUsage, runSessionArchive } from './sessions.mjs'

const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }

function isLoopback(req) {
  const address = String(req?.socket?.remoteAddress || '')
  if (!address) return false
  return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1'
}

/**
 * 本机写路由的共享令牌校验（安全同类二 · B2）。
 *
 * ★ 兼容模式：配置 `security.localToken` 为空 ⇒ 放行（现状不破坏——面板/桥/脚本现在都不带 token）；
 *   设了令牌 ⇒ 必须带对，否则 403。这是「先有锁，再逐步把钥匙发下去」的顺序。
 * ★ 令牌源 = 插件配置 `security.localToken`（**不是**桥配置「令牌」——那个是 NapCat/SnowLuma 的
 *   access_token，桥要用它调协议端；两把锁不共用钥匙，否则桥一动面板就 403）。
 * ★ 带法：`x-bridge-token: <token>`、`Authorization: Bearer <token>`、或 `?token=<token>`。
 */
function bridgeTokenOk(req, configStore) {
  let want = ''
  try { want = String(configStore?.getConfig?.()?.security?.localToken || '').trim() } catch { want = '' }
  if (!want) return true
  const header = String(req?.headers?.['x-bridge-token'] || '').trim()
  const bearer = (/^Bearer\s+(.+)$/i.exec(String(req?.headers?.authorization || '')) || [])[1] || ''
  let query = ''
  try { query = String(new URL(req?.url || '/', 'http://127.0.0.1').searchParams.get('token') || '').trim() } catch {}
  return [header, bearer.trim(), query].some((v) => v && v === want)
}

async function readBody(req, limit = 2 * 1024 * 1024) {
  let size = 0
  const chunks = []
  for await (const chunk of req) {
    size += chunk.length
    if (size > limit) throw new Error('请求体过大')
    chunks.push(chunk)
  }
  const text = Buffer.concat(chunks).toString('utf8')
  return text ? JSON.parse(text) : {}
}

function reply(res, status, value) {
  // 头已经写出去就不能再 writeHead 第二次（会变成 ERR_STREAM_WRITE_AFTER_END，
  // 比原来那个错更难查）。典型场景：图片路由 writeHead(200) + end(bytes) 时
  // 主人中途关窗口，end() 抛错，catch 里又想 reply(404)。
  // 在这里统一防一次，比让每条路由自己记得判断可靠。
  if (res.headersSent) {
    try { res.end() } catch {}
    return
  }
  res.writeHead(status, JSON_HEADERS)
  res.end(JSON.stringify(value))
}

// ---------- 养鱼花费 / 主动开口：上游数据的只读裁剪 ----------

// Number 归一：非有限数一律回落 0，不把 NaN/undefined 发给面板。
function num(value) {
  const n = Number(value)
  return Number.isFinite(n) ? n : 0
}

/**
 * 裁剪 dsh-cost-meter 的 getState() 结果。
 * 上游 state 很大（90 天 history、余额、额度、价格表、配置），面板上的
 * 「养鱼花费」卡只需要三档聚合 + 花钱最多的几个模型，多发一个字段就多一分泄露面。
 */
function trimCostState(state) {
  const source = state && typeof state === 'object' ? state : {}
  // 一个聚合桶（today/month/total 长同样的形状）只留花费与调用数。
  const bucket = (value) => {
    const day = value && typeof value === 'object' ? value : {}
    return { date: typeof day.date === 'string' ? day.date : '', cost: num(day.cost), apiCost: num(day.apiCost), calls: num(day.calls) }
  }
  // byProviderModel 是 { '渠道/模型': {cost, apiCost, calls, ...} }；
  // 按花费取前 5 项，每项只留三个数，键名截断防超长。
  const byModel = source.total?.byProviderModel && typeof source.total.byProviderModel === 'object'
    ? Object.entries(source.total.byProviderModel)
      .map(([key, value]) => ({
        model: String(key).slice(0, 80),
        cost: num(value?.cost),
        apiCost: num(value?.apiCost),
        calls: num(value?.calls),
      }))
      .sort((a, b) => b.cost - a.cost)
      .slice(0, 5)
    : []
  return {
    today: bucket(source.today),
    month: bucket(source.month),
    total: bucket(source.total),
    budgetUsed: num(source.budgetUsed),
    byModel,
  }
}

// speak-up 配置白名单：只挑只读展示要用的键。上游以后新增的字段默认不透出。
const SPEAK_UP_KEYS = ['总开关', '试运行', '目标会话', '间隔分钟', '峰时命中线', '谷时命中线', '安静起', '安静止', '搭话冷却分钟']

function pickSpeakUpConfig(raw) {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  const out = {}
  for (const key of SPEAK_UP_KEYS) {
    if (!(key in source)) continue
    if (key === '目标会话') {
      // 目标会话是数组：逐条转字符串、限长限量（配置文件被写坏成巨表也不能整份发出去）。
      out[key] = (Array.isArray(source[key]) ? source[key] : [])
        .map((item) => String(item).slice(0, 120))
        .slice(0, 16)
    } else if (key === '总开关' || key === '试运行') {
      out[key] = source[key] === true
    } else {
      out[key] = num(source[key])
    }
  }
  return out
}

export function buildRoutes({ loader, qq, roles, world, toolCatalog, configStore, market, stickers, links, environment, personaStore, notesStore, growth, corrections, sandbox, platforms, portrait, astrbot, bus, deliverInbound, home, profile, storage, activity, records, personRecords, sherlock, knowledge, qqagent, qqInbox, stickerWishes, protocolSupervisor, qzone, stickerVision, costMeter, fishTone, wechatPlugin, biliPersonaSync, memoryDigest, chatApi, bridgeUndelivered, channelRegistry, chatContext }) {
  const prefix = '/dsh-fish-world'

  // 角色数据是必需依赖：以前它来自可选的 whale 挂件，挂件不在就整片空
  // （头像、日记署名、人设当前角色全崩）。现在它是鱼世界自己的一等数据，
  // 缺了就是接线错误 —— 当场说清楚，不要用 ?. 把错误盖成 undefined。
  const fishRoles = roles && typeof roles.current === 'function'
    ? roles
    : {
      current: () => { throw new Error('角色服务未接上（buildRoutes 缺少 roles）') },
      list: () => [],
      summary: () => ({ current: null, roles: [] }),
    }

  const state = {
    kind: 'exact',
    path: `${prefix}/state`,
    handler: async (req, res) => reply(res, 200, await loader.status()),
  }

  const capabilities = {
    kind: 'exact',
    path: `${prefix}/capabilities`,
    handler: async (_req, res) => reply(res, 200, { ok: true, ...capabilityCatalog() }),
  }

  const extensions = {
    kind: 'exact',
    path: `${prefix}/extensions`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      reply(res, 200, { ok: true, extensions: loader.list() })
    },
  }

  /**
   * 运行时闸门现算：装了插件不等于能用 —— 平台关着、外发开关没开、借手没授权，
   * 清单还说「能用」就是假读数（跟面板上那些假设置同一个病）。
   * 抽成一个函数，让 /hub、/hub/tools 用的是同一份判定。
   */
  const runtimeGates = () => {
    const gateOf = (id, action) => {
      try {
        const got = platforms?.gate?.(id, action)
        return got && typeof got.ok === 'boolean' ? got : { ok: true }
      } catch {
        return { ok: true }
      }
    }
    const viewOf = (service) => {
      try {
        return service?.view?.() || null
      } catch {
        return null
      }
    }
    const astrbotView = viewOf(astrbot)
    const qqagentView = viewOf(qqagent)
    return {
      qqSend: gateOf('qq', 'send'),
      qqRead: gateOf('qq', 'read'),
      qqQzone: gateOf('qq', 'qzone'),
      astrbotBorrow: astrbotView
        ? { ok: astrbotView.canBorrowTools === true, reason: '还没打开「借用 AstrBot 的插件工具」' }
        : { ok: true },
      qqagent: qqagentView
        ? { ok: qqagentView.active === true, reason: 'QQ Agent 借手通道还没打开' }
        : { ok: true },
    }
  }

  // 整合包账本：装了什么、谁和谁撞同一件事、谁该退役。只读，不动任何插件。
  // 含本机路径（profileDir），所以只给 loopback —— 和 /env、/extensions 一个规矩。
  const hub = {
    kind: 'exact',
    path: `${prefix}/hub`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      const report = readModpack({ home, profile })
      // 「用没用过」另算：留存里每个平台有多少条、多少天。读不到就是空，不猜。
      const usageOf = () => {
        try {
          const st = activity?.status?.()
          const out = {}
          for (const [id, info] of Object.entries((st && st.platforms) || {})) {
            const recent = Array.isArray(info.recent) ? info.recent : []
            out[id] = { total: Number(info.total) || 0, days: Number(info.days) || 0, lastAt: String((recent[0] && recent[0].at) || '') }
          }
          return out
        } catch {
          return null
        }
      }
      // 收藏/链接里真有几样东西。数不出来就是 null——空库和有内容在卡上是同一颗绿点，得分开说。
      // 顺手对一遍账：索引说有、磁盘上没有 = 在悄悄丢；磁盘有、索引没记 = 收了但没登记。
      const factsOf = () => {
        try {
          const stickerList = stickers?.list?.()
          const linkList = links?.list?.({ limit: 1000 })
          const audit = { missing: 0, orphan: 0, mismatched: 0 }
          if (Array.isArray(stickerList) && typeof stickers?.fileAudit === 'function') {
            let dirFiles = null
            try {
              dirFiles = new Set(readdirSync(stickers.dir()))
            } catch { /* 目录读不到就不报 orphan，别把「没有目录」说成「全丢了」 */ }
            // 对账走图库自己的读路径（file → name → 其它扩展名），不能拿索引拼的路径判存在：
            // 历史索引的 file 可能比磁盘差一个序号，用 fileFor 判会把「图还在」误报成「丢了」。
            try {
              const judged = stickers.fileAudit({ repair: false })
              audit.missing = Number(judged.missing) || 0
              audit.mismatched = Number(judged.mismatched) || 0
            } catch { /* 核不出来就当没核过：数保持 0，面板不凭空说「对得上」也不说「丢了」 */ }
            if (dirFiles) {
              const ext = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.webm'])
              // 「磁盘有、索引没记」也按真实文件名比：索引 file 偏移时不算孤儿。
              const known = new Set(stickerList.map((item) => {
                const found = stickers.resolveExistingFile?.(item)
                return found ? basename(found) : `${String(item.file || item.id)}.${item.format}`
              }))
              for (const name of dirFiles) {
                const dot = name.lastIndexOf('.')
                if (dot > 0 && ext.has(name.slice(dot).toLowerCase()) && !known.has(name)) audit.orphan += 1
              }
            }
          }
          return {
            stickers: Array.isArray(stickerList) ? stickerList.length : null,
            stickersAudit: Array.isArray(stickerList) ? audit : null,
            links: Array.isArray(linkList) ? linkList.length : null,
          }
        } catch {
          return null
        }
      }
      // 知识库/向量的真状态：库有没有建、向量开没开、索引是不是过期。拿不到就 null（面板退回只看装没装）。
      const kbStatus = () => {
        try {
          return knowledge?.status?.() || null
        } catch {
          return null
        }
      }
      // 退役预演一起给：重复能力位光列名字，人不知道停掉会失去什么。
      // 范围表一起给：账本按插件分，人真正关心的是「点名要的那几件事各就位了没」。
      reply(res, 200, { ...report, advice: retireAdvice({ report, gates: runtimeGates() }), scope: readScope({ report, gates: runtimeGates(), usage: usageOf(), knowledge: kbStatus(), facts: factsOf() }) })
    },
  }

  // 鱼手上的动作清单：跟账本与运行时闸门对一遍。只读，不调任何动作。
  /**
   * QQ 桥上的改动（总开关 / 试运行 / 目标会话这些）也要留一行审计。
   * 只记「改了哪个键 + 开还是关」，不抄值：那里面可能是主人 QQ 号或会话 id。
   */
  const auditBridge = (name, how) => {
    try {
      world.appendSecurity?.({ role: 'owner', action: 'bridge-change', recordId: String(name || ''), tone: String(how || '') })
    } catch {}
  }

  const hubTools = {
    kind: 'exact',
    path: `${prefix}/hub/tools`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      reply(res, 200, toolInventory({ report: readModpack({ home, profile }), gates: runtimeGates() }))
    },
  }

  // 记忆账本：三处记忆各存了多少、散在哪。也是只读——迁移是另一件事。
  const memoryHub = {
    kind: 'exact',
    path: `${prefix}/memory`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      let rootDir = ''
      try {
        rootDir = storage.root()
      } catch {
        rootDir = ''
      }
      // ?recall=一句话：试一下「现在被问这句，她会想起哪几条」。
      // ?brief=1：把「提示词里那段『你记得的事』」原文吐出来（同一份排版实现）。
      // 两条都是把「跨会话召回进提示词」变成看得见的东西——不然要重启 DSH 才知道生效没。
      const url = new URL(req.url || '/', 'http://127.0.0.1')
      const query = String(url.searchParams.get('recall') || '').trim()
      const person = String(url.searchParams.get('person') || '').trim()
      const wantBrief = url.searchParams.get('brief') === '1'
      const extra = wantBrief
        ? { briefPreview: briefPreview({ rootDir, home, query, person }) }
        : (query || person ? { recallPreview: recallPreview({ rootDir, home, query, person, limit: 6 }) } : {})
      if (url.searchParams.get('entries') === '1') extra.entries = listMemoryEntries({ rootDir, home })
      reply(res, 200, { ...readMemoryLedger({ rootDir, home, planMerge: url.searchParams.get('entries') !== '1' }), ...extra })
    },
  }

  // 每日记忆摘要：GET = 状态；POST = 重建 / 开关。
  // 只认本机；重建会读三处记忆、写一份按天缓存，但绝不碰别的文件。
  const memoryDigestRoute = {
    kind: 'exact',
    path: `${prefix}/memory-digest`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      if (!memoryDigest) return reply(res, 200, { ok: false, error: '记忆摘要模块不可用' })
      if (req.method !== 'POST') {
        return reply(res, 200, { ok: true, ...memoryDigest.status() })
      }
      try {
        const body = await readBody(req, 8 * 1024)
        // 开关：写配置里的 memoryDigest.enabled。
        if (body.enabled != null) {
          try {
            configStore.saveConfig({ memoryDigest: { enabled: body.enabled === true } })
            world.appendSecurity?.({ role: 'owner', action: 'memory-digest-toggle', recordId: body.enabled === true ? 'on' : 'off' })
          } catch (error) {
            return reply(res, 400, { ok: false, error: String(error?.message || error) })
          }
        }
        // 重建：默认强制重算一次（面板「立即重建」）；带 force:false 时按日期判断。
        const rebuilt = memoryDigest.rebuild(body.force !== false)
        return reply(res, 200, { ok: true, ...rebuilt, status: memoryDigest.status() })
      } catch (error) {
        reply(res, 400, { ok: false, error: String(error?.message || error) })
      }
    },
  }

  // 整合包开关：真正写进 profile 的 dsh.profile.bundles（宿主读的那一份），
  // 写前备份、写后回读。不是「面板上记住一个开关」那种假设置。
  const hubToggle = {
    kind: 'exact',
    path: `${prefix}/hub/toggle`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      if (req.method !== 'POST') return reply(res, 405, { ok: false, error: '请用 POST' })
      try {
        const body = await readBody(req, 16 * 1024)
        const result = setModEnabled({ home, profile, name: body.name, enabled: body.enabled !== false })
        // 开关本身也是「动过的手」：写进审计，时间线上就能看到谁在什么时候动了哪个插件。
        if (result.changed) {
          try {
            world.appendSecurity?.({
              role: 'owner',
              action: 'hub-toggle',
              recordId: result.name,
              tone: result.listed ? 'enabled' : 'disabled',
            })
          } catch {}
        }
        // 回给面板的永远是「重新读过一遍」的账本，不是刚才那份内存里的推测。
        reply(res, 200, { ...result, report: readModpack({ home, profile }) })
      } catch (error) {
        reply(res, 400, { ok: false, error: String(error?.message || error) })
      }
    },
  }

  // 把 profile 里那个联接重新指到当前这份源码：错位是能修的，不能只报错。
  // 会动主人真实 profile，所以必须带 confirm；写完回读、每一步照抄给面板。
  const hubRelink = {
    kind: 'exact',
    path: `${prefix}/hub/relink`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      if (req.method !== 'POST') return reply(res, 405, { ok: false, error: '请用 POST' })
      try {
        const body = await readBody(req, 8 * 1024)
        if (body.confirm !== true) return reply(res, 400, { ok: false, error: '要真改请显式带 confirm:true' })
        const result = repairSelfLink({ home, profile, confirm: true })
        if (result.changed) {
          try {
            world.appendSecurity?.({ role: 'owner', action: 'link-repair', recordId: String(result.target || '') })
          } catch {}
        }
        reply(res, result.ok ? 200 : 400, { ...result, report: readModpack({ home, profile }) })
      } catch (error) {
        reply(res, 400, { ok: false, error: String(error?.message || error) })
      }
    },
  }

  // 把 dsh-fish-world 写进 profile 清单（dependencies + bundles）：没声明时先走这一步。
  const hubDeclare = {
    kind: 'exact',
    path: `${prefix}/hub/declare`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      if (req.method !== 'POST') return reply(res, 405, { ok: false, error: '请用 POST' })
      try {
        const body = await readBody(req, 8 * 1024)
        if (body.confirm !== true) return reply(res, 400, { ok: false, error: '要真改请显式带 confirm:true' })
        const result = declareSelf({ home, profile, confirm: true })
        if (result.changed) {
          try {
            world.appendSecurity?.({ role: 'owner', action: 'declare-self', recordId: String(result.spec || '') })
          } catch {}
        }
        reply(res, result.ok ? 200 : 400, { ...result, report: readModpack({ home, profile }) })
      } catch (error) {
        reply(res, 400, { ok: false, error: String(error?.message || error) })
      }
    },
  }

  // 「所有具体操作都可视化」：把鱼动过的手摊成一条时间线，再报一遍它家目录的真实现状。
  // 审计真源是 <根>/安全与审计/<日期>.jsonl；这里只读、只翻译，不往里写。
  const actions = {
    kind: 'exact',
    path: `${prefix}/actions`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      let rootDir = ''
      try {
        rootDir = storage.root()
      } catch {
        rootDir = ''
      }
      const url = new URL(req.url || '/', 'http://127.0.0.1')
      const days = Number(url.searchParams.get('days')) || 7
      // 按身份筛：面板上「只看鱼自己」/「只看主人」用的；不传就全看。
      const role = String(url.searchParams.get('role') || '').trim()
      let layout = null
      try {
        layout = storage.layout()
      } catch {
        layout = null
      }
      // 目录清单按「世界目录里真有哪些」给：面板照着它画，不自己另写一份目录名。
      // storage.layout() 只推导宝库/平台/成长/记忆那几个；日记、审计、记录属于工作区目录，
      // 从 world 那一侧取（拿不到就整段跳过——宁可少列，也不列一条假路径）。
      let worldPaths = null
      try {
        worldPaths = typeof world?.paths === 'function' ? world.paths() : null
      } catch {
        worldPaths = null
      }
      const folders = layout
        ? [
          { name: '鱼的日记', path: (worldPaths && worldPaths.diary) || layout.diary || '' },
          { name: '鱼的记忆', path: layout.memory || '' },
          { name: '鱼的成长', path: layout.growth || '' },
          { name: '安全与审计', path: (worldPaths && worldPaths.security) || layout.security || '' },
          { name: '鱼之宝库', path: layout.collection || '' },
          { name: '图库', path: layout.gallery || '' },
          { name: '网站链接', path: layout.sites || '' },
          { name: '鱼与世界', path: layout.platforms || '' },
        ].filter((item) => item.path)
        : []
      // 各平台「今天」的留存：审计只记她自己的动作，平台浏览与收发在 activity 里，
      // 两张表合起来才是「这条鱼今天过了什么」。
      // 口径说明：这里的数字是**记录条数**（含旁听与收发），不是「她说了几句」——
      // 说成「痕迹」会让人以为全是她发的话。
      let platformsToday = {}
      try {
        const st = activity?.status?.() || null
        const today = dayKeyShanghai()
        for (const [id, info] of Object.entries(st?.platforms || {})) {
          const row = (info.recent || []).find((item) => String(item.day || '') === today)
          // 「一共几条」不够：得说清多少是她说的、多少是听着/收到别人的。
          let said = 0
          let heard = 0
          try {
            const dir = layout && typeof layout.platform === 'function' ? layout.platform(id) : ''
            if (dir) {
              const tally = tallyDayFile(join(dir, `${today}.jsonl`))
              said = tally.byActor.fish
              heard = tally.byActor.other + tally.byActor.owner
            }
          } catch {
            said = 0
            heard = 0
          }
          platformsToday[id] = {
            name: info.name || id,
            today: row ? Number(row.count) || Number(row.total) || 0 : 0,
            total: Number(info.total) || 0,
            kinds: row && Array.isArray(row.kinds) ? row.kinds.map(String) : [],
            said,
            heard,
          }
        }
      } catch {
        platformsToday = {}
      }
      reply(res, 200, {
        ...readActions({ rootDir, days, role }),
        platformsToday,
        home: folders.length ? describeHome({ rootDir, folders: folders.map((item) => item.path) }).map((item, index) => ({
          ...item,
          name: folders[index] ? folders[index].name : '',
        })) : [],
      })
    },
  }

  // 并库：把衣柜草稿里 `new` 的那些真写进知识库。写前备份、写后回读，每一步都回给面板。
  // 这是唯一会动主人记忆文件的入口，所以只认 loopback，且 POST 必须带 apply:true。
  const memoryMerge = {
    kind: 'exact',
    path: `${prefix}/memory/merge`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      if (req.method !== 'POST') return reply(res, 405, { ok: false, error: '请用 POST' })
      try {
        const body = await readBody(req, 8 * 1024)
        if (body.apply !== true) return reply(res, 400, { ok: false, error: '要真并请显式带 apply:true' })
        let rootDir = ''
        try {
          rootDir = storage.root()
        } catch {
          rootDir = ''
        }
        if (!rootDir) return reply(res, 400, { ok: false, error: '还没绑定工作区，知识库在哪都不知道' })
        const result = applyWardrobeImport({ rootDir, home, confirm: true })
        // 并库是「动过的手」里最大的一件，必须上时间线。
        if (result.ok && result.changed) {
          try {
            world.appendSecurity?.({ role: 'owner', action: 'wardrobe-merge', recordId: String(result.added) })
          } catch {}
        }
        reply(res, result.ok ? 200 : 400, { ...result, ledger: readMemoryLedger({ rootDir, home }) })
      } catch (error) {
        reply(res, 400, { ok: false, error: String(error?.message || error) })
      }
    },
  }

  const memoryActionRoute = {
    kind: 'exact',
    path: `${prefix}/memory/action`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      if (req.method !== 'POST') return reply(res, 405, { ok: false, error: '请用 POST' })
      try {
        const body = await readBody(req, 16 * 1024)
        const id = String(body.id || '').trim()
        const action = String(body.action || '').trim()
        if (!id) return reply(res, 400, { ok: false, error: '没有记忆 id' })
        if (action !== 'pending' && action !== 'forget') return reply(res, 400, { ok: false, error: 'action 只认 pending / forget' })
        // ★ 2026-12-04（项 3）：忘记记忆 = data-delete 高危写，需一次确认。
        if (action === 'forget') {
          const guard = checkConfirm({ action: 'data-delete', confirm: body.confirm, confirmActions: configStore.getConfig()?.security?.confirmActions })
          if (!guard.ok) return reply(res, 428, guard)
        }
        const result = memoryAction({ home, id, action })
        let rootDir = ''
        try { rootDir = storage.root() } catch { rootDir = '' }
        if (result.ok) {
          const auditAction = action === 'pending' ? 'memory-pending' : 'memory-forget'
          try { world.appendSecurity?.({ role: 'owner', action: auditAction, recordId: id }) } catch {}
        }
        reply(res, result.ok ? 200 : 400, { ...result, ledger: readMemoryLedger({ rootDir, home }) })
      } catch (error) {
        reply(res, 400, { ok: false, error: String(error?.message || error) })
      }
    },
  }

  // 新版 Flutter 面板的 QQ 兼容桥：旧面板走 7799 主程序，这里改接鱼世界自己的 QQ 桥。
  const fishworldQQStatus = {
    kind: 'exact',
    path: `${prefix}/fishworld/qq/status`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      try {
        const snap = qq.snapshot?.() || {}
        const bridge = qq.bridgeConfig?.() || {}
        const cfg = platforms.platform('qq') || {}
        const napcat = String(bridge.NapCat || '')
        let port = ''
        try { port = new URL(napcat).port || (/^https:/i.test(napcat) ? '443' : '80') } catch {}
        let login = null
        try {
          login = await qq.loginInfo()
        } catch (error) {
          login = { ok: false, error: String(error?.message || error) }
        }
        let lastTickAt = 0
        try { lastTickAt = Number(qqInbox.status().lastTickAt) || 0 } catch {}
        // ★ 出站身份闸（主人 2026-11-26 拍板）：发送前核对登录号，期望号在桥配置里。
        //   这里用刚查到的 login 现算，面板看得见期望/实际/是否一致。
        const 出站期望 = String(bridge['出站期望账号'] || '').trim()
        const 实际号 = login && login.ok ? String(login.userId || '') : ''
        const outboundIdentity = {
          expected: 出站期望,
          actual: 实际号,
          ok: 出站期望 !== '' && 实际号 === 出站期望,
          reason: 出站期望 !== '' && 实际号 !== 出站期望
            ? (实际号.isEmpty ? '身份查不到（协议端不在线）' : `期望 ${出站期望}，实际 ${实际号}`)
            : '',
        }
        return reply(res, 200, {
          ok: true,
          running: bridge['总开关'] === true,
          port,
          log: [],
          login,
          outboundIdentity,
          lastTickAt,
          cfg: { enabled: cfg.enabled === true, baseUrl: napcat, atOnly: bridge['只回QQ唤醒'] === true },
          bridge: { transport: snap.transport || '', masterSwitch: bridge['总开关'] === true },
        })
      } catch (error) {
        return reply(res, 500, { ok: false, error: String(error?.message || error) })
      }
    },
  }

  // P7-3：QQ 单一状态机。三处（顶部条/鱼与世界/测试连接）只读这一份，
  // 不再各自拼 login + protocol + probe。
  const fishworldQQState = {
    kind: 'exact',
    path: `${prefix}/fishworld/qq/state`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      if (req.method !== 'GET') return reply(res, 405, { ok: false, error: '请用 GET' })
      const bridge = qq.bridgeConfig?.() || {}
      const running = bridge['总开关'] === true
      let login = { ok: false, error: 'QQ 模块没启用' }
      try { login = await qq.loginInfo() } catch (error) { login = { ok: false, error: String(error?.message || error) } }
      let protocol = { enabled: false, running: false, webui: '' }
      if (protocolSupervisor) {
        let webui = 'http://127.0.0.1:5099'
        try {
          const raw = JSON.parse(readFileSync(join(String(protocolSupervisor.dir || ''), 'config', 'webui.json'), 'utf8'))
          webui = `http://127.0.0.1:${Number(raw && raw.port) || 5099}`
        } catch {}
        let alive = false
        try { if (await protocolSupervisor.isRunning?.()) alive = true } catch {}
        try { if (!alive && (await protocolSupervisor.processCount?.()) > 0) alive = true } catch {}
        protocol = { enabled: true, running: alive, webui }
      }
      let needAuth = false
      if (!login.ok && login.needAuth !== true && running) {
        try { const probe = await qq.probeLogin?.(); needAuth = probe?.needAuth === true } catch {}
      } else if (login.needAuth === true) needAuth = true
      const phase = !running ? 'stopped' : login.ok ? 'logged_in' : (protocol.running ? 'need_login' : 'protocol_down')
      return reply(res, 200, {
        ok: true,
        at: Date.now(),
        phase,
        running,
        login,
        needAuth,
        protocol,
        cfg: { baseUrl: String(bridge.NapCat || ''), hasToken: Boolean(bridge.access_token || bridge.AccessToken) },
      })
    },
  }

  const fishworldQQField = {
    kind: 'exact',
    path: `${prefix}/fishworld/qq/field`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      if (req.method !== 'POST') return reply(res, 405, { ok: false, error: '请用 POST' })
      try {
        const body = await readBody(req, 32 * 1024)
        const key = String(body.key || '')
        if (!key) return reply(res, 400, { ok: false, error: '缺 key' })
        if (key === 'atOnly') {
          qq.setBridgeField('只回QQ唤醒', body.value === true)
        } else if (key === 'allowChats') {
          if (!Array.isArray(body.value)) return reply(res, 400, { ok: false, error: 'allowChats 需要数组' })
          const saved = world.updateChats(body.value)
          return reply(res, 200, { ok: true, key, saved: saved.items })
        } else if (key === 'groupReplyMode') {
          platforms.update('qq', { groupReplyMode: String(body.value || 'active') })
        } else {
          platforms.update('qq', { [key]: body.value })
        }
        await platforms.refresh()
        return reply(res, 200, { ok: true, key, value: body.value })
      } catch (error) { return reply(res, 400, { ok: false, error: String(error.message || error) }) }
    },
  }

  const fishworldBiliField = {
    kind: 'exact',
    path: `${prefix}/fishworld/bili/field`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      if (req.method !== 'POST') return reply(res, 405, { ok: false, error: '请用 POST' })
      try {
        const body = await readBody(req, 32 * 1024)
        const key = String(body.key || '')
        if (!key) return reply(res, 400, { ok: false, error: '缺 key' })
        platforms.update("bili", { [key]: body.value })
        await platforms.refresh()
        return reply(res, 200, { ok: true, key, value: body.value })
      } catch (error) { return reply(res, 400, { ok: false, error: String(error.message || error) }) }
    },
  }

  const fishworldBiliConfig = {
    kind: 'exact',
    path: `${prefix}/fishworld/bili/config`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      if (req.method !== 'POST') return reply(res, 405, { ok: false, error: '请用 POST' })
      try {
        const body = await readBody(req, 16 * 1024)
        platforms.update("bili", { enabled: body.enabled === true })
        await platforms.refresh()
        return reply(res, 200, { ok: true, enabled: body.enabled === true })
      } catch (error) { return reply(res, 400, { ok: false, error: String(error.message || error) }) }
    },
  }
  const fishworldQQConfig = {
    kind: 'exact',
    path: `${prefix}/fishworld/qq/config`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      if (req.method !== 'POST') return reply(res, 405, { ok: false, error: '请用 POST' })
      try {
        const body = await readBody(req, 8 * 1024)
        if (typeof body.enabled === 'boolean') platforms.update('qq', { enabled: body.enabled })
        if (body.baseUrl != null || body.token != null) {
          qq.setBridgeConnection({ baseUrl: body.baseUrl, token: body.token })
        }
        const cfg = platforms.platform('qq') || {}
        const bridge = qq.bridgeConfig?.() || {}
        return reply(res, 200, { ok: true, cfg: { enabled: cfg.enabled === true, baseUrl: String(bridge.NapCat || '') } })
      } catch (error) {
        return reply(res, 400, { ok: false, error: String(error?.message || error) })
      }
    },
  }

  const fishworldQQRecv = {
    kind: 'exact',
    path: `${prefix}/fishworld/qq/recv`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      if (req.method !== 'POST') return reply(res, 405, { ok: false, error: '请用 POST' })
      try {
        const body = await readBody(req, 8 * 1024)
        qq.setSafetySwitch('总开关', body.action === 'start')
        const bridge = qq.bridgeConfig?.() || {}
        return reply(res, 200, { ok: true, running: bridge['总开关'] === true })
      } catch (error) {
        return reply(res, 400, { ok: false, error: String(error?.message || error) })
      }
    },
  }

  const fishworldQQForward = {
    kind: 'exact',
    path: `${prefix}/fishworld/qq/forward`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      if (req.method !== 'POST') return reply(res, 405, { ok: false, error: '请用 POST' })
      try {
        const body = await readBody(req, 8 * 1024)
        const result = await qq.forward(String(body.id || ''))
        return reply(res, 200, result)
      } catch (error) {
        return reply(res, 400, { ok: false, error: String(error?.message || error) })
      }
    },
  }

  const fishworldQqProbeLogin = {
    kind: 'exact',
    path: `${prefix}/fishworld/qq/probe-login`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      try {
        const r = qq && typeof qq.probeLogin === 'function' ? await qq.probeLogin() : { ok: false, error: 'QQ 模块没启用' }
        return reply(res, 200, r)
      } catch (error) {
        return reply(res, 200, { ok: false, error: String(error?.message || error) })
      }
    },
  }

  const fishworldModelConfig = {
    kind: 'exact',
    path: `${prefix}/fishworld/model/config`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      if (req.method === 'GET') return reply(res, 200, { ok: true, ...readModelConfig({ home }) })
      if (req.method !== 'POST') return reply(res, 405, { ok: false, error: '请用 GET 或 POST' })
      try {
        const body = await readBody(req, 16 * 1024)
        const saved = saveModelConfig({ home, baseUrl: body.baseUrl, model: body.model, apiKey: body.apiKey })
        return reply(res, 200, { ok: true, ...saved })
      } catch (error) {
        return reply(res, 400, { ok: false, error: String(error?.message || error) })
      }
    },
  }

  const fishworldChat = {
    kind: 'exact',
    path: `${prefix}/fishworld/chat`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      if (req.method !== 'POST') return reply(res, 405, { ok: false, error: '请用 POST' })
      try {
        const body = await readBody(req, 128 * 1024)
        const result = await chatWithModel({
          home,
          messages: body.messages,
          system: String(body.system || '你是蓝鲸娘，回答要短、像真人聊天，不要客服腔。'),
        })
        return reply(res, 200, result)
      } catch (error) {
        return reply(res, 400, { ok: false, error: String(error?.message || error) })
      }
    },
  }
  // 新版 Flutter 面板的动作兼容：日记 / 请求 / 成长 / 收藏 / 知识库搜索。
  function fishworldCompatAction(pathname, handler) {
    return { kind: 'exact', path: `${prefix}/fishworld/${pathname}`, handler }
  }

  // 只读日记索引/单日：给 Flutter 日历用，避免每次都拉整份大快照。
  const fishworldDiaryDates = {
    kind: 'exact',
    path: `${prefix}/diary/dates`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      if (req.method !== 'GET') return reply(res, 405, { ok: false, error: '请用 GET' })
      const url = new URL(req.url || '/', 'http://127.0.0.1')
      const month = String(url.searchParams.get('month') || '')
      const main = world.listDiary({ limit: 2000 })
      const pending = world.listDiary({ suggestions: true, limit: 2000 })
      const counts = new Map()
      for (const row of [...main, ...pending]) {
        const day = String(row.at || '').slice(0, 10)
        if (!day || (month && !day.startsWith(month))) continue
        counts.set(day, (counts.get(day) || 0) + 1)
      }
      const dates = [...counts.keys()].sort().reverse()
      return reply(res, 200, { ok: true, month, dates, counts: Object.fromEntries(counts) })
    },
  }

  const fishworldDiaryDay = {
    kind: 'exact',
    path: `${prefix}/diary/day`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      if (req.method !== 'GET') return reply(res, 405, { ok: false, error: '请用 GET' })
      const url = new URL(req.url || '/', 'http://127.0.0.1')
      const date = String(url.searchParams.get('date') || '')
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return reply(res, 400, { ok: false, error: 'date 需要 YYYY-MM-DD' })
      const entries = world.listDiary({ date, limit: 2000 })
      const suggestions = world.listDiary({ date, suggestions: true, limit: 2000 })
      const comments = world.listDiaryComments({ date })
        .sort((a, b) => String(a.at || '').localeCompare(String(b.at || '')))
      const byDiary = new Map()
      for (const row of comments) {
        const id = String(row.diaryId || '')
        if (!id) continue
        if (!byDiary.has(id)) byDiary.set(id, [])
        byDiary.get(id).push(row)
      }
      const items = [...entries, ...suggestions].map((row) => ({
        ...row,
        comments: byDiary.get(String(row.id || '')) || [],
      })).sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')))
      return reply(res, 200, { ok: true, date, entries: items, comments })
    },
  }

  const fishworldDiaryComment = fishworldCompatAction('fish/diary/comment', async (req, res) => {
    if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
    if (req.method !== 'POST') return reply(res, 405, { ok: false, error: '请用 POST' })
    try {
      const body = await readBody(req, 32 * 1024)
      const saved = world.commentDiary(String(body.id || ''), body.text, { actorName: body.actorName || '主人', quote: body.quote || '' })
      return reply(res, 200, saved)
    } catch (error) { return reply(res, error.status || 400, { ok: false, error: String(error.message || error) }) }
  })

  const fishworldDiaryApprove = fishworldCompatAction('fish/diary/approve', async (req, res) => {
    if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
    if (req.method !== 'POST') return reply(res, 405, { ok: false, error: '请用 POST' })
    try {
      const body = await readBody(req, 16 * 1024)
      const result = world.reviewDiarySuggestion(String(body.id || ''), body.decision === 'approve')
      return reply(res, 200, result)
    } catch (error) { return reply(res, error.status || 400, { ok: false, error: String(error.message || error) }) }
  })

  const fishworldWishApprove = fishworldCompatAction('fish/wishes/approve', async (req, res) => {
    if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
    if (req.method !== 'POST') return reply(res, 405, { ok: false, error: '请用 POST' })
    try {
      const body = await readBody(req, 16 * 1024)
      const result = world.decideWish(String(body.id || ''), body.decision === 'approve')
      return reply(res, 200, result)
    } catch (error) { return reply(res, error.status || 400, { ok: false, error: String(error.message || error) }) }
  })

  const fishworldGrowthRevise = fishworldCompatAction('fish/growth/revise', async (req, res) => {
    if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
    if (req.method !== 'POST') return reply(res, 405, { ok: false, error: '请用 POST' })
    try {
      const body = await readBody(req, 32 * 1024)
      const result = growth.revise(String(body.id || ''), { text: body.text })
      return reply(res, 200, result)
    } catch (error) { return reply(res, 400, { ok: false, error: String(error.message || error) }) }
  })

  const fishworldGrowthRetract = fishworldCompatAction('fish/growth/retract', async (req, res) => {
    if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
    if (req.method !== 'POST') return reply(res, 405, { ok: false, error: '请用 POST' })
    try {
      const body = await readBody(req, 16 * 1024)
      const id = String(body.id || body.day || '')
      let day = id
      try { const listed = growth.list({ limit: 500 }); const hit = (listed.items || []).find((item) => String(item.id || '') === id); if (hit && hit.day) day = hit.day } catch {}
      const result = growth.retract(day)
      return reply(res, 200, result)
    } catch (error) { return reply(res, 400, { ok: false, error: String(error.message || error) }) }
  })

  const fishworldGalleryRemove = fishworldCompatAction('fish/gallery/remove', async (req, res) => {
    if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
    if (req.method !== 'POST') return reply(res, 405, { ok: false, error: '请用 POST' })
    try {
      const body = await readBody(req, 16 * 1024)
      const name = String(body.name || '')
      const hit = (stickers.list() || []).find((item) => String(item.name || '') === name || String(item.id || '') === name)
      if (!hit) return reply(res, 404, { ok: false, error: '找不到这张图' })
      const ok = stickers.remove(hit.id)
      return reply(res, ok ? 200 : 400, { ok, id: hit.id, name: hit.name })
    } catch (error) { return reply(res, 400, { ok: false, error: String(error.message || error) }) }
  })

  const fishworldKbSearch = fishworldCompatAction('fish/kb/search', async (req, res) => {
    if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
    if (req.method !== 'GET') return reply(res, 405, { ok: false, error: '请用 GET' })
    try {
      const url = new URL(req.url || '/', 'http://127.0.0.1')
      // status=pending：直接按状态列，不走向量检索（主人要看的是「有哪些还没确认」）。
      const status = String(url.searchParams.get('status') || '').trim()
      if (status) {
        const file = knowledge.status().file
        const items = listByStatus(file, status).map((it) => ({
          id: it.id, name: it.name, meaning: it.meaning || '', usage: it.usage || '',
          avoid: it.avoid || '', source: it.source || '', quote: it.quote || '',
          status: it.status, type: it.type || '', why: it.why || '',
        }))
        return reply(res, 200, { ok: true, rev: '', items, status })
      }
      const q = String(url.searchParams.get('q') || '').trim()
      // ★ 2026-12-03 知识库视图直连：空 q + 无 status = 「列全部」（笔记页知识库视图要渲染全部条目）。
      //   非空 q 仍走检索（行为不变）；只是给空查询加了「列全部」语义，供卡片视图用。
      if (!q) {
        const file = knowledge.status().file
        const items = listByStatus(file, '')
          .filter((it) => String(it.status || 'confirmed') !== 'rejected')
          .map((it) => ({
            id: it.id, name: it.name, meaning: it.meaning || '', usage: it.usage || '',
            avoid: it.avoid || '', source: it.source || '', quote: it.quote || '',
            status: it.status || 'confirmed', type: it.type || '',
          }))
        return reply(res, 200, { ok: true, rev: '', items, list: true })
      }
      const got = await knowledge.search(q, { limit: 10 })
      const items = (got.hits || []).map((hit) => ({ id: hit.id, name: hit.name, meaning: hit.item?.meaning || hit.text || '', usage: hit.item?.usage || '', avoid: hit.item?.avoid || '', score: hit.score }))
      return reply(res, 200, { ok: true, rev: '', items })
    } catch (error) { return reply(res, 400, { ok: false, error: String(error.message || error) }) }
  })

  // 梗 / 语录：落库（pending）与确认 / 拒绝。
  const fishworldMemeCapture = fishworldCompatAction('meme/capture', async (req, res) => {
    if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
    if (req.method !== 'POST') return reply(res, 405, { ok: false, error: '请用 POST' })
    try {
      const body = await readBody(req, 64 * 1024)
      const file = knowledge.status().file
      let candidate = body && body.name ? { name: body.name, kind: body.kind || 'meme', why: body.why || '', sentence: body.sentence || '', meaning: body.meaning || '' } : null
      if (!candidate && body && body.sentence) candidate = extractQuote({ text: body.sentence, meaning: body.meaning || '' }) || extractCandidate(body.sentence)
      if (!candidate) return reply(res, 400, { ok: false, error: '没有可落的候选' })
      const out = addCandidate({ file, candidate, source: String(body.source || '') })
      if (out.ok && typeof world?.appendSecurity === 'function') {
        try { world.appendSecurity({ role: 'owner', action: 'meme-capture', recordId: out.id }) } catch {}
      }
      return reply(res, out.ok ? 200 : 400, out)
    } catch (error) { return reply(res, 400, { ok: false, error: String(error?.message || error) }) }
  })
  const fishworldMemeStatus = fishworldCompatAction('meme/status', async (req, res) => {
    if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
    if (req.method !== 'POST') return reply(res, 405, { ok: false, error: '请用 POST' })
    try {
      const body = await readBody(req, 64 * 1024)
      const status = String(body?.status || '')
      const out = setStatus({ file: knowledge.status().file, id: body?.id, status })
      if (out.ok && typeof world?.appendSecurity === 'function') {
        // 状态已由 setStatus 校验成 confirmed/rejected/pending，这里写明具体动作名，
        // 别拼 'meme-' 这种半截字面量——面板翻译表扫到会把「meme-」当成动作报缺。
        const label = { confirmed: 'meme-confirmed', rejected: 'meme-rejected', pending: 'meme-pending' }[status]
        try { world.appendSecurity({ role: 'owner', action: label, recordId: String(body?.id || '') }) } catch {}
      }
      return reply(res, out.ok ? 200 : 400, out)
    } catch (error) { return reply(res, 400, { ok: false, error: String(error?.message || error) }) }
  })

  const fishworldFeedback = fishworldCompatAction('feedback', async (req, res) => reply(res, 200, { ok: true }))
  const fishworldQqInbox = fishworldCompatAction('qq/inbox', async (req, res) => reply(res, 200, { ok: true, messages: [] }))
  const fishworldNotes = fishworldCompatAction('notes', async (req, res) => {
    if (!notesStore) return reply(res, 200, { ok: false, error: '笔记存储没启用' })
    if (req.method !== 'GET') return reply(res, 405, { ok: false, error: '请用 GET' })
    return reply(res, 200, notesStore.list())
  })
  const notesWrite = (kind, fn) => fishworldCompatAction('notes/' + kind, async (req, res) => {
    if (!notesStore) return reply(res, 200, { ok: false, error: '笔记存储没启用' })
    if (req.method !== 'POST') return reply(res, 405, { ok: false, error: '请用 POST' })
    try {
      const body = await readBody(req, 256 * 1024)
      // ★ 2026-12-04（项 3）：删笔记 = data-delete 高危写，需一次确认（保存/移动不守）。
      if (kind === 'delete') {
        const guard = checkConfirm({ action: 'data-delete', confirm: body && body.confirm, confirmActions: configStore.getConfig()?.security?.confirmActions })
        if (!guard.ok) return reply(res, 428, guard)
      }
      const out = fn(body || {})
      if (out && out.ok !== false) {
        // 动作名写明在映射里，不拼 'notes-' 这种半截字面量：面板翻译表扫源码时会把
        // 那半截当成一个动作名报缺（meme- 也踩过同一个坑）。
        const action = { save: 'notes-save', delete: 'notes-delete', move: 'notes-move' }[kind]
        try { world.appendSecurity?.({ role: 'owner', action, recordId: String((body && body.id) || '') }) } catch {}
      }
      return reply(res, out && out.ok === false ? 400 : 200, out)
    } catch (error) {
      return reply(res, error.status || 400, { ok: false, error: String(error?.message || error) })
    }
  })
  const fishworldNotesSave = notesWrite('save', (b) => notesStore.save(b))
  const fishworldNotesDelete = notesWrite('delete', (b) => notesStore.remove(b))
  const fishworldNotesMove = notesWrite('move', (b) => notesStore.move(b))
  // 快照缓存：按「涉及文件的 mtime 签名」判变，没变就回上次的 JSON（目标 <100ms）。
  let snapshotCache = { key: '', body: null }
  const snapshotSignature = () => {
    const parts = []
    try {
      const root = storage?.layout?.().root || ''
      if (!root) return ''
      for (const name of ['鱼的日记', '鱼的请求', '鱼的成长', '鱼的记忆', '鱼的收藏', '鱼的笔记', '鱼的关系', '鱼的世界']) {
        const dir = join(root, name)
        try {
          parts.push(name + ':' + statSync(dir).mtimeMs)
          const files = readdirSync(dir).slice(0, 300)
          for (const f of files) {
            try { parts.push(f + ':' + statSync(join(dir, f)).mtimeMs) } catch {}
          }
        } catch {}
      }
    } catch {}
    return parts.join('|')
  }
  // 快照的真世界根：以 storage.root 为准（L28 唯一真源）。空则让快照用自己的默认。
  const realSnapshotRoot = () => {
    try {
      const r = String(storage?.root?.() || '').trim()
      return r ? { worldRoot: r } : {}
    } catch { return {} }
  }

  const fishworldSnapshot = {
    kind: 'exact',
    path: `${prefix}/fishworld/snapshot`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      if (req.method !== 'GET') return reply(res, 405, { ok: false, error: '请用 GET' })
      try {
        const key = snapshotSignature()
        if (key && key === snapshotCache.key && snapshotCache.body) {
          res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'x-snapshot-cache': 'hit', 'cache-control': 'no-store' })
          return res.end(snapshotCache.body)
        }
        const data = buildFishSnapshot(realSnapshotRoot())
        const body = Buffer.from(JSON.stringify(data))
        snapshotCache = { key, body }
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'x-snapshot-cache': 'miss', 'cache-control': 'no-store' })
        return res.end(body)
      }
      catch (error) { return reply(res, 500, { ok: false, error: String(error?.message || error) }) }
    },
  }
  const fishworldKbUpdate = fishworldCompatAction('fish/kb/update', async (req, res) => {
    if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
    if (req.method !== 'POST') return reply(res, 405, { ok: false, error: '请用 POST' })
    try {
      const body = await readBody(req, 64 * 1024)
      const id = String(body.id || '')
      if (!id) return reply(res, 400, { ok: false, error: '缺 id' })
      const file = knowledge.status().file
      if (!file || !existsSync(file)) return reply(res, 404, { ok: false, error: '知识库文件不在了' })
      const raw = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
      const items = Array.isArray(raw.items) ? raw.items : []
      const item = items.find((it) => String(it.id || '') === id)
      if (!item) return reply(res, 404, { ok: false, error: '知识库里没有这一条' })
      for (const key of ['name', 'meaning', 'usage', 'avoid']) if (body[key] !== undefined) item[key] = String(body[key] || '')
      raw.exportedAt = new Date().toISOString()
      copyFileSync(file, file + '.bak-panel')
      const tmp = file + '.tmp-' + process.pid
      writeFileSync(tmp, JSON.stringify(raw, null, 2), 'utf8')
      renameSync(tmp, file)
      return reply(res, 200, { ok: true, id, rev: String(raw.exportedAt || '') })
    } catch (error) { return reply(res, 400, { ok: false, error: String(error.message || error) }) }
  })
  const persona = {
    kind: 'exact',
    path: `${prefix}/persona`,
    // roles 用装饰后的那份：面板读的是 pinned / avatar / hasImage，
    // list() 给的是原始条目（pinnedAt），直接发过去面板上「置顶」永远不亮。
    handler: async (req, res) => reply(res, 200, {
      ok: true,
      role: fishRoles.current(),
      roles: fishRoles.summary().roles,
      // ★ 主人 2026-11-24：面板上加一行「当前人设来自[哪个预设 / 哪个版本 / 什么时候应用的]」——
      //   不然后面「我改了预设怎么没生效」会天天出现。
      //   数据来自 applyPreset 落盘时写的 sidecar（`<role>.applied.json`）；
      //   没有 sidecar（手工改过卡 / 旧数据）⇒ null，面板显示「来源未记录」。
      personaSource: (() => {
        try {
          const current = fishRoles.current()
          return readApplied(join(home, 'fish-world-personas'), String(current?.id || 'default'))
        } catch { return null }
      })(),
      // ★ 酒馆做法一 + 二：**每一项标得出作用范围**（layer/fields）+ **看得见生效没有**
      //   （enabled = 开关；lastHitAt = 上次触发，**要 chatKey** —— 它是每会话状态，
      //    不给就只返回 enabled/层级，lastHitAt 为 null，面板别编）。
      //   判据：任一设置项能看出作用范围、改完不离开页面就能确认生效。
      conditions: (() => {
        try {
          const current = fishRoles.current()
          const roleId = String(current?.id || 'default')
          const cardText = String(personaStore?.get?.(roleId)?.text || '')
          if (!cardText) return []
          const { sections } = parseCard(cardText)
          const switches = readSwitches(join(home, 'fish-world-personas'), roleId)
          // 会话状态：给了 chatKey 才带 lastHits（判据二的「上次触发」）
          const qs = new URL(req.url || '/', 'http://x').searchParams
          const ck = String(qs.get('chatKey') || '')
          const lastHits = ck && typeof chatContext?.state === 'function'
            ? (chatContext.state(ck).lastHits || {})
            : {}
          return conditionPanel({ sections, switches, state: { lastHits } }).items
        } catch { return [] }
      })(),
    }),
  }

  const health = {
    kind: 'exact',
    path: `${prefix}/health`,
    handler: async (req, res) => reply(res, 200, {
      ok: true,
      ready: loader.isReady(),
      bridge: qq.snapshot(),
      extensions: loader.list().length,
      environment: environmentView(environment?.status?.() || null),
    }),
  }

  // 面板的「重新检查」按钮和手工排查用。完整结构含本机路径，只给 loopback。
  const env = {
    kind: 'exact',
    path: `${prefix}/env`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      if (req.method === 'POST') {
        try {
          return reply(res, 200, { ok: true, environment: environment?.check?.() || null })
        } catch (error) {
          return reply(res, 400, { ok: false, error: String(error?.message || error) })
        }
      }
      reply(res, 200, { ok: true, environment: environment?.status?.() || null })
    },
  }

  const reload = {
    kind: 'exact',
    path: `${prefix}/reload`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      if (req.method !== 'POST') return reply(res, 405, { ok: false, error: '请用 POST' })
      await loader.reload()
      reply(res, 200, { ok: true, extensions: loader.list() })
    },
  }

  const toggle = {
    kind: 'exact',
    path: `${prefix}/enable`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      if (req.method !== 'POST') return reply(res, 405, { ok: false, error: '请用 POST' })
      try {
        const body = await readBody(req, 64 * 1024)
        const id = String(body.id || '').trim()
        if (!id) return reply(res, 400, { ok: false, error: '缺少 id' })
        await loader.setEnabled(id, body.enabled !== false)
        reply(res, 200, { ok: true, extensions: loader.list() })
      } catch (error) {
        reply(res, 400, { ok: false, error: String(error.message || error) })
      }
    },
  }

  const send = {
    kind: 'exact',
    path: `${prefix}/send`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      if (!bridgeTokenOk(req, configStore)) return reply(res, 403, { ok: false, error: '缺少/错误的令牌（桥配置设了令牌就要求 x-bridge-token）' })
      if (req.method !== 'POST') return reply(res, 405, { ok: false, error: '请用 POST' })
      try {
        const body = await readBody(req, 256 * 1024)
        const text = String(body.text || '')
        const image = String(body.image || '')
        if (!text && !image) return reply(res, 400, { ok: false, error: '需要 text 或 image' })
        const options = { force: body.force === true }
        // HTTP 面同样只允许鱼箱内的本机图片；URL 照常。
        const receipt = text
          ? await qq.send(body.chat || '', [{ type: 'text', text }], options)
          : await qq.sendImage(body.chat || '', { url: /^https?:\/\//i.test(image) ? image : '', localPath: /^https?:\/\//i.test(image) ? '' : image }, options)
        reply(res, receipt.ok ? 200 : 502, {
          ok: receipt.ok,
          dryRun: receipt.dryRun === true,
          reason: receipt.reason,
          sent: receipt.sent,
          failed: receipt.failed,
          preview: oneLine(text || image, 120),
        })
      } catch (error) {
        reply(res, 400, { ok: false, error: String(error.message || error) })
      }
    },
  }

  const config = {
    kind: 'exact',
    path: `${prefix}/config`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      if (!bridgeTokenOk(req, configStore)) return reply(res, 403, { ok: false, error: '缺少/错误的令牌（桥配置设了令牌就要求 x-bridge-token）' })
      if (req.method === 'GET') return reply(res, 200, { ok: true, config: configStore.getConfig(), path: configStore.configPath })
      if (req.method !== 'POST') return reply(res, 405, { ok: false, error: '请用 GET 或 POST' })
      try {
        const body = await readBody(req, 64 * 1024)
        // ★ 安全同类二 B1：改配置属高危写，需一次确认（security.confirmActions 可关/可列）。
        const guard = checkConfirm({ action: 'config-write', confirm: body?.confirm, confirmActions: configStore.getConfig()?.security?.confirmActions })
        if (!guard.ok) return reply(res, 428, guard)
        const saved = configStore.saveConfig(body)
        // 改设置也是「动过的手」：面板上的开关点了什么，时间线上要留一行。
        // 只记改了哪几个键（不记值——值里有 token 之类的敏感项，账本不该抄一遍）。
        try {
          const keys = body && typeof body === 'object' ? Object.keys(body).slice(0, 12) : []
          world.appendSecurity?.({ role: 'owner', action: 'config-change', recordId: keys.join(',') })
        } catch {}
        reply(res, 200, { ok: true, config: saved })
      } catch (error) {
        reply(res, 400, { ok: false, error: String(error.message || error) })
      }
    },
  }

  const extensionDetail = {
    kind: 'exact',
    path: `${prefix}/extension`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      const url = new URL(req.url || '/', 'http://127.0.0.1')
      const id = String(url.searchParams.get('id') || '').trim()
      if (!id) return reply(res, 400, { ok: false, error: '缺少扩展 id' })
      const detail = loader.detail(id)
      if (!detail) return reply(res, 404, { ok: false, error: `没有找到扩展：${id}` })
      reply(res, 200, { ok: true, extension: detail })
    },
  }

  const extensionSettings = {
    kind: 'exact',
    path: `${prefix}/extension/settings`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      if (req.method !== 'POST') return reply(res, 405, { ok: false, error: '请用 POST' })
      try {
        const body = await readBody(req, 128 * 1024)
        const id = String(body.id || '').trim()
        if (!id) return reply(res, 400, { ok: false, error: '缺少扩展 id' })
        loader.saveExtensionSettings(id, body.settings || {}, body.clearSecrets || [])
        if (body.reload !== false) await loader.reloadOne(id)
        // 改扩展设置也要留痕。只记 id 和改了哪几个键——设置里常有 token，值一个字都不抄。
        try {
          world.appendSecurity?.({
            role: 'owner',
            action: 'extension-setting',
            recordId: id + (body.settings && typeof body.settings === 'object' ? ':' + Object.keys(body.settings).slice(0, 8).join(',') : ''),
          })
        } catch {}
        reply(res, 200, { ok: true, extension: loader.detail(id) })
      } catch (error) {
        reply(res, error.status || 400, { ok: false, error: String(error.message || error) })
      }
    },
  }

  const marketLinks = {
    kind: 'exact',
    path: `${prefix}/market`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      const url = new URL(req.url || '/', 'http://127.0.0.1')
      try {
        const result = await market.links(String(url.searchParams.get('kind') || 'plugin'))
        reply(res, 200, result)
      } catch (error) {
        reply(res, error.status || 502, { ok: false, error: String(error.message || error) })
      }
    },
  }

  const marketInstall = {
    kind: 'exact',
    path: `${prefix}/market/install`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      if (req.method !== 'POST') return reply(res, 405, { ok: false, error: '请用 POST' })
      try {
        const body = await readBody(req, 16 * 1024)
        const result = await market.install({ kind: String(body.kind || ''), url: String(body.url || '') })
        // 装了个新东西进鱼的世界：留一行，附上装到哪（记目录名不记完整路径）。
        try {
          world.appendSecurity?.({ role: 'owner', action: 'market-install', recordId: String(result?.id || '') || String(body.url || '').slice(0, 60) })
        } catch {}
        reply(res, 200, result)
      } catch (error) {
        reply(res, error.status || 502, { ok: false, error: String(error.message || error) })
      }
    },
  }

  const stickerList = {
    kind: 'exact',
    path: `${prefix}/stickers`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      const url = new URL(req.url || '/', 'http://127.0.0.1')
      const items = stickers.search(String(url.searchParams.get('q') || '')).map((item) => stickers.toView(item))
      reply(res, 200, { ok: true, items, summary: stickers.summary() })
    },
  }

  const stickerImage = {
    kind: 'exact',
    path: `${prefix}/sticker-image`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      const url = new URL(req.url || '/', 'http://127.0.0.1')
      const item = stickers.get(String(url.searchParams.get('id') || ''))
      if (!item) return reply(res, 404, { ok: false, error: '没有找到表情图片' })
      const got = stickers.imageBytes(item.id)
      if (!got) return reply(res, 404, { ok: false, error: '没有找到表情图片' })
      const mime = got.format === 'gif' ? 'image/gif'
        : got.format === 'jpg' ? 'image/jpeg'
          : got.format === 'webp' ? 'image/webp'
            : 'image/png'
      res.writeHead(200, { 'content-type': mime, 'cache-control': 'no-store' })
      res.end(got.bytes)
    },
  }

  const galleryFile = {
    kind: 'exact',
    path: `${prefix}/gallery/file`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      const url = new URL(req.url || '/', 'http://127.0.0.1')
      const name = basename(String(url.searchParams.get('name') || ''))
      if (!name) return reply(res, 400, { ok: false, error: '缺 name' })
      const dir = storage?.layout?.().gallery || ''
      if (!dir) return reply(res, 404, { ok: false, error: '图库目录未配置' })
      const file = join(dir, name)
      if (!existsSync(file)) return reply(res, 404, { ok: false, error: '图片不存在' })
      const ext = name.toLowerCase().split('.').pop()
      const mime = ext === 'gif' ? 'image/gif'
        : ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg'
          : ext === 'webp' ? 'image/webp'
            : ext === 'svg' ? 'image/svg+xml'
              : 'image/png'
      res.writeHead(200, { 'content-type': mime, 'cache-control': 'no-store' })
      res.end(readFileSync(file))
    },
  }

  const stickerCollect = {
    kind: 'exact',
    path: `${prefix}/stickers/collect`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      if (req.method !== 'POST') return reply(res, 405, { ok: false, error: '请用 POST' })
      try {
        const body = await readBody(req, 256 * 1024)
        const item = await stickers.add(
          { url: body.url, localPath: body.localPath, base64: body.base64, dataUrl: body.dataUrl },
          { tags: body.tags, name: body.name, note: body.note },
        )
        reply(res, 200, { ok: true, item: stickers.toView(item), summary: stickers.summary() })
      } catch (error) {
        reply(res, error.status || 400, { ok: false, error: String(error.message || error) })
      }
    },
  }

  const stickerCollectBatch = {
    kind: 'exact',
    path: `${prefix}/stickers/collect-batch`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      if (req.method !== 'POST') return reply(res, 405, { ok: false, error: '请用 POST' })
      try {
        const body = await readBody(req, 8 * 1024 * 1024)
        const out = await stickers.addBatch(body.items)
        reply(res, out.ok ? 200 : 400, out)
      } catch (error) {
        reply(res, error.status || 400, { ok: false, error: String(error.message || error) })
      }
    },
  }

  // 表情收藏目录：方便用户把自己的图片放进去给鱼用。
  const stickerDir = {
    kind: 'exact',
    path: `${prefix}/stickers/dir`,
    handler: async (_req, res) => {
      try {
        reply(res, 200, stickers.directoryInfo())
      } catch (error) {
        reply(res, 500, { ok: false, error: String(error?.message || error) })
      }
    },
  }

  const stickerSend = {
    kind: 'exact',
    path: `${prefix}/stickers/send`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      if (req.method !== 'POST') return reply(res, 405, { ok: false, error: '请用 POST' })
      try {
        const body = await readBody(req, 64 * 1024)
        const item = stickers.get(body.id || body.name || '')
        if (!item) return reply(res, 404, { ok: false, error: '没有找到表情' })
        // 同步过的表情带 emojiId 走 send_custom_face，没同步的照旧 image + sub_type（sendSticker 里分流）。
        // 本地路径用读路径找（索引 file 偏移时也能发出去），找不到才如实报不存在。
        const localPath = stickers.fileForRead(item)
        if (!localPath) return reply(res, 404, { ok: false, error: '这张图在磁盘上找不到了' })
        const receipt = await qq.sendSticker(body.chat || '', { localPath, url: '', emojiId: String(item.emojiId || '') }, { note: body.note })
        if (receipt.ok) stickers.markUsed(item.id)
        reply(res, receipt.ok ? 200 : 502, { ok: receipt.ok, dryRun: receipt.dryRun === true, reason: receipt.reason, receipt })
      } catch (error) {
        reply(res, 400, { ok: false, error: String(error.message || error) })
      }
    },
  }

  const stickerUpdate = {
    kind: 'exact',
    path: `${prefix}/stickers/update`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      if (req.method !== 'POST') return reply(res, 405, { ok: false, error: '请用 POST' })
      try {
        const body = await readBody(req, 64 * 1024)
        const item = stickers.get(body.id || body.name || '')
        if (!item) return reply(res, 404, { ok: false, error: '没有找到表情' })
        let updated = item
        if (Array.isArray(body.tags)) updated = stickers.updateTags(item.id, body.tags)
        if (typeof body.name === 'string') updated = stickers.updateName(item.id, body.name)
        // 改名字/标签也是动过的手：谁把哪张改成了什么，时间线要查得到。
        try {
          world.appendSecurity?.({ role: 'owner', action: 'sticker-update', recordId: updated.id || item.id })
        } catch {}
        reply(res, 200, { ok: true, item: stickers.toView(updated) })
      } catch (error) {
        reply(res, error.status || 400, { ok: false, error: String(error.message || error) })
      }
    },
  }

  const stickerRemove = {
    kind: 'exact',
    path: `${prefix}/stickers/remove`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      if (req.method !== 'POST') return reply(res, 405, { ok: false, error: '请用 POST' })
      try {
        const body = await readBody(req, 64 * 1024)
        const item = stickers.get(body.id || body.name || '')
        if (!item) return reply(res, 404, { ok: false, error: '没有找到表情' })
        const removed = stickers.remove(item.id)
        reply(res, 200, { ok: true, removed, summary: stickers.summary() })
      } catch (error) {
        reply(res, error.status || 400, { ok: false, error: String(error.message || error) })
      }
    },
  }

  const stickerLimit = {
    kind: 'exact',
    path: `${prefix}/stickers/limit`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      if (req.method === 'GET') return reply(res, 200, { ok: true, limit: stickers.limit(), remaining: stickers.remainingThisHour() })
      if (req.method !== 'POST') return reply(res, 405, { ok: false, error: '请用 GET 或 POST' })
      try {
        const body = await readBody(req, 16 * 1024)
        const value = stickers.setLimit(body.limit)
        configStore.saveConfig({ stickers: { hourlyLimit: value } })
        reply(res, 200, { ok: true, limit: value, remaining: stickers.remainingThisHour() })
      } catch (error) {
        reply(res, error.status || 400, { ok: false, error: String(error.message || error) })
      }
    },
  }

  // 单张整理：让视觉模型看这一张，把名字/标签/说明写回图库。
  const stickerOrganize = {
    kind: 'exact',
    path: `${prefix}/stickers/organize`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      if (req.method !== 'POST') return reply(res, 405, { ok: false, error: '请用 POST' })
      try {
        const body = await readBody(req, 64 * 1024)
        const key = body.id || body.name || ''
        if (!key) return reply(res, 400, { ok: false, error: '需要 id 或 name' })
        const result = await stickers.organizeOne(key)
        if (result && result.ok !== false) {
          try {
            world.appendSecurity?.({ role: 'fish', action: 'sticker-organize', recordId: String(result.item?.id || key) })
          } catch {}
        }
        reply(res, result.ok ? 200 : 400, {
          ...result,
          item: result.item || null,
          summary: stickers.summary(),
        })
      } catch (error) {
        reply(res, error.status || 400, { ok: false, error: String(error.message || error) })
      }
    },
  }

  // 全部整理：鱼之记忆里那个「全部图片一起更新索引并整理」。
  const stickerOrganizeAll = {
    kind: 'exact',
    path: `${prefix}/stickers/organize-all`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      if (req.method !== 'POST') return reply(res, 405, { ok: false, error: '请用 POST' })
      try {
        const body = await readBody(req, 16 * 1024)
        const result = await stickers.organizeAll({ concurrency: body.concurrency })
        // 整理全部动的是一整库，留一条带数量的痕迹就够，别每张都写一行。
        if (result && result.ok !== false) {
          try {
            world.appendSecurity?.({ role: 'fish', action: 'sticker-organize-all', recordId: `整理 ${result.summary?.total ?? 0} 张` })
          } catch {}
        }
        reply(res, result.ok ? 200 : 400, { ...result, summary: stickers.summary() })
      } catch (error) {
        reply(res, error.status || 400, { ok: false, error: String(error.message || error) })
      }
    },
  }

  // 批量：打标签 / 整理 / 删除。面板多选之后一次提交，三件事共用一条路由，
  // 免得为同一张「选中列表」再开三条。loopback-only + 只接受 POST（都会改图库）。
  // 三个批量方法自己去校验 ids（数组 / 去重 / 非空 / ≤200），未知 id 进 failed 不静默丢。
  const stickerBatch = {
    kind: 'exact',
    path: `${prefix}/stickers/batch`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      if (req.method !== 'POST') return reply(res, 405, { ok: false, error: '请用 POST' })
      try {
        const body = await readBody(req, 64 * 1024)
        const action = String(body.action || '').trim()
        if (!['tags', 'organize', 'remove'].includes(action)) {
          return reply(res, 400, { ok: false, error: 'action 只能是 tags / organize / remove' })
        }
        let result
        if (action === 'tags') {
          if (!Array.isArray(body.tags)) return reply(res, 400, { ok: false, error: '需要 tags 数组' })
          result = stickers.batchUpdateTags(body.ids, body.tags)
          // 审计只记数量，不抄标签正文（标签里可能是主人自己写的私事）。
          if (result.updated > 0) {
            try {
              world.appendSecurity?.({ role: 'owner', action: 'sticker-batch-tags', recordId: `${result.updated} 张` })
            } catch {}
          }
        } else if (action === 'organize') {
          result = await stickers.batchOrganize(body.ids, { concurrency: body.concurrency })
          if (result.done > 0) {
            try {
              world.appendSecurity?.({ role: 'owner', action: 'sticker-batch-organize', recordId: `成功 ${result.done}/${result.total} 张` })
            } catch {}
          }
        } else {
          result = stickers.batchRemove(body.ids)
          if (result.removed > 0) {
            try {
              world.appendSecurity?.({ role: 'owner', action: 'sticker-batch-remove', recordId: `${result.removed} 张` })
            } catch {}
          }
        }
        reply(res, result.ok ? 200 : 400, { ...result, action, summary: stickers.summary() })
      } catch (error) {
        reply(res, error.status || 400, { ok: false, error: String(error.message || error) })
      }
    },
  }

  // 同步图库表情进 QQ 账号收藏（add_custom_face → 写 emojiId 回索引）。
  // 写的是主人的 QQ 收藏，所以：loopback-only + 只接受 POST，且只在被点时跑
  //（绝不自动、绝不后台批量）。单张失败会随 errors[] 如实带回，不假成功。
  const stickerSync = {
    kind: 'exact',
    path: `${prefix}/sticker-sync`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      if (req.method !== 'POST') return reply(res, 405, { ok: false, error: '请用 POST' })
      try {
        const body = await readBody(req, 16 * 1024)
        const result = await stickers.syncFavorites(qq, { limit: body.limit })
        // 审计由 stickers.syncFavorites 自己落（成功新增才写一行），这里不重复记。
        reply(res, result.ok ? 200 : 400, { ...result, summary: stickers.summary() })
      } catch (error) {
        reply(res, error.status || 400, { ok: false, error: String(error.message || error) })
      }
    },
  }

  // 聊天 API 状态：群聊/好友直接调模型，主人私聊仍走 DSH。
  // 面板用它显示「现在走哪条路、有没有密钥」；改配置走 /config 的 chatApi。
  const chatApiRoute = {
    kind: 'exact',
    path: `${prefix}/chat-api`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      if (!chatApi || typeof chatApi.status !== 'function') {
        return reply(res, 200, { ok: true, enabled: false, installed: false, error: '聊天 API 未接入' })
      }
      reply(res, 200, { ...chatApi.status(), ok: true })
    },
  }

  // 对话页「回复建议」（2026-12-02 建；2026-12-03 改 App 样式）：前端**自动**请求（不再有「想不出怎么回」按钮），
  // 只在「最后一条是对方且还没回」时发一次（同轮去重在前端）；后端只管「给 3~5 条下一句」。
  // 只读、不发消息、不改进输入；loopback + 开关 chat.suggestReplies（默认开，只影响入口显隐）。
  // 空历史→通用开场（不调模型）；失败/超时→ok:false（前端静默收起）；activity 只记条数/耗时，不抄正文。
  const chatSuggest = {
    kind: 'exact',
    path: `${prefix}/chat/suggest`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      if (req.method !== 'POST') return reply(res, 405, { ok: false, error: '请用 POST' })
      let body = {}
      try { body = await readBody(req, 8 * 1024) } catch { body = {} }
      // 开关（关→零调用，判据 5）
      let enabled = true
      try { enabled = configStore.getConfig()?.chat?.suggestReplies !== false } catch {}
      if (!enabled) return reply(res, 200, { ok: false, reason: 'disabled' })
      if (!chatApi || typeof chatApi.reply !== 'function') return reply(res, 200, { ok: false, reason: 'no-chat-api' })
      const chatKey = String(body.chatKey || '').trim()
      const limit = Math.max(1, Math.min(Number(body.limit) || SUGGEST_CONTEXT, 20))
      // 取最近消息（读不到就当空历史，不报错）
      let recent = []
      try {
        const r = await qq.recent(chatKey, limit)
        if (r && r.ok !== false && Array.isArray(r.messages)) recent = r.messages
      } catch {}
      const ownerQQ = (() => { try { return world.ownerQQ() } catch { return '' } })()
      const t0 = Date.now()
      const result = await suggestReplies({
        recent, ownerQQ, enabled, limit,
        callModel: (prompt) => chatApi.reply({ messages: [{ role: 'user', content: prompt }], maxTokens: SUGGEST_MAX_TOKENS }),
      })
      // activity 只记条数/耗时，不抄正文
      try { activity?.append?.({ platform: 'qq', kind: 'other', text: `回复建议 ${result.suggestions?.length || 0}条 ${Date.now() - t0}ms${result.ok ? '' : '（' + (result.reason || '') + '）'}` }) } catch {}
      // ★ 2026-12-02 延迟流水接线：把这次耗时落一行 JSONL（默认开、可配采样；失败吞掉，不改回复）
      try {
        const cfg = configStore.getConfig()
        if (cfg?.chat?.latencyLog !== false) {
          const root = (() => { try { return storage.root() } catch { return '' } })()
          if (root) appendLatency(latencyLogPath(root), latencyRecord('chat', 'suggest', Date.now() - t0), { rate: cfg?.chat?.latencySampleRate })
        }
      } catch {}
      return reply(res, 200, result)
    },
  }

  // QQ 桥的「出站闸」：桥自己监听 session/event、自己发 QQ，不经过本插件，
  // 所以给它补一刀（剥掉工具调用语法）。改的是桥的安装文件 —— 必须先备份、
  // 改后语法检查（都在 patchBridgeNow 里），并且只允许本机调用。
  const bridgeGuard = {
    kind: 'exact',
    path: `${prefix}/bridge-guard`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      if (req.method === 'GET') {
        try {
          return reply(res, 200, { ok: true, ...bridgeGuardStatus() })
        } catch (error) {
          return reply(res, 500, { ok: false, error: String(error?.message || error) })
        }
      }
      if (req.method !== 'POST') return reply(res, 405, { ok: false, error: '请用 GET 或 POST' })
      try {
        const body = await readBody(req, 4 * 1024)
        const action = String(body.action || '')
        if (action !== 'apply' && action !== 'revert') {
          return reply(res, 400, { ok: false, error: 'action 只能是 apply / revert' })
        }
        const result = patchBridgeNow({ action })
        return reply(res, result.ok ? 200 : 400, result)
      } catch (error) {
        return reply(res, error.status || 400, { ok: false, error: String(error?.message || error) })
      }
    },
  }

  // 视觉接口配置：baseUrl / model / prompt 走主配置，apiKey 单独落 0600。
  const stickerVisionConfig = {
    kind: 'exact',
    path: `${prefix}/stickers/vision`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      if (!stickerVision) return reply(res, 500, { ok: false, error: '视觉整理未接入' })
      if (req.method === 'GET') return reply(res, 200, stickerVision.status())
      if (req.method !== 'POST') return reply(res, 405, { ok: false, error: '请用 GET 或 POST' })
      try {
        const body = await readBody(req, 64 * 1024)
        // 空串=不改，null=清除，非空=替换（和知识库那套一致）。
        if (body.apiKey === null) writeStickerVisionSecret('', { home })
        else if (typeof body.apiKey === 'string' && body.apiKey.trim()) writeStickerVisionSecret(body.apiKey.trim(), { home })
        const patch = body && typeof body.patch === 'object' && body.patch ? body.patch : {}
        const known = ['enabled', 'baseUrl', 'model', 'timeoutMs', 'prompt']
        const merged = {}
        for (const key of known) if (patch[key] !== undefined) merged[key] = patch[key]
        if (Object.keys(merged).length) configStore.saveConfig({ stickerVision: merged })
        // 视觉整理的开关/模型也是设置变更：只记改了哪几个键，apiKey 一个字不进时间线。
        if (Object.keys(merged).length || body.apiKey !== undefined) {
          try {
            world.appendSecurity?.({ role: 'owner', action: 'config-change', recordId: `stickerVision:${Object.keys(merged).join(',')}` })
          } catch {}
        }
        reply(res, 200, stickerVision.status())
      } catch (error) {
        reply(res, 400, { ok: false, error: String(error?.message || error) })
      }
    },
  }

  const worldStatus = {
    kind: 'exact',
    path: `${prefix}/world`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      reply(res, 200, world.status())
    },
  }

  // QQ 空间的运行时状态：今天写过日记没、今天发过空间日记没、各额度还剩多少。
  // 面板要照着这个说话，不能让主人凭记忆猜「她今天到底发没发」。
  // ── QQ 空间（面板侧）：按人翻说说 / 资料卡 / 点赞评论 ─────────────────
  // 与工具侧共用同一批服务（qzone.* / qq.strangerInfo）：额度、缓存句柄、错误措辞一处一份。
  // 面板是主人的浏览器，闸门 = loopback + 空间开关；工具侧那道「主人会话」闸在 tool.mjs。

  // 按人翻说说：{ uin?, pos?, count? } —— uin 省略 = 鱼自己。只读，不占额度。
  const qzoneMsgList = {
    kind: 'exact',
    path: `${prefix}/qzone/msg-list`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      if (req.method !== 'POST') return reply(res, 405, { ok: false, error: '请用 POST' })
      if (!qzone) return reply(res, 200, { ok: false, error: '空间模块未接入' })
      const gate = platforms ? platforms.gate('qq', 'qzone') : { ok: true }
      if (!gate.ok) return reply(res, 400, { ok: false, error: gate.reason || 'QQ 空间能力未启用' })
      try {
        const body = await readBody(req, 8 * 1024)
        const result = await qzone.listUserMsgs({
          uin: String(body.uin || '').trim(),
          pos: body.pos,
          num: body.count ?? body.num,
        })
        return reply(res, 200, result)
      } catch (error) {
        return reply(res, 400, { ok: false, error: String(error?.message || error) })
      }
    },
  }

  // 公开资料卡：{ uin } —— 昵称 / qid / 签名 / 等级 / 注册时间。
  // 不走空间开关：它不是空间，是 QQ 公开资料的只读查询。
  const qqProfile = {
    kind: 'exact',
    path: `${prefix}/qq/profile`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      if (req.method !== 'POST') return reply(res, 405, { ok: false, error: '请用 POST' })
      if (!qq || typeof qq.strangerInfo !== 'function') return reply(res, 200, { ok: false, error: 'QQ 桥未接入，读不到资料卡' })
      try {
        const body = await readBody(req, 8 * 1024)
        const profile = await qq.strangerInfo(body.uin)
        return reply(res, 200, profile)
      } catch (error) {
        return reply(res, 400, { ok: false, error: String(error?.message || error) })
      }
    },
  }

  // 互动：{ action:'like'|'comment', uin, tid, text? }。
  // 走额度（qzone 模块内置）；句柄要先翻过列表才有（requireCachedFeed 拒生句柄）。
  const qzoneAct = {
    kind: 'exact',
    path: `${prefix}/qzone/act`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      if (req.method !== 'POST') return reply(res, 405, { ok: false, error: '请用 POST' })
      if (!qzone) return reply(res, 200, { ok: false, error: '空间模块未接入' })
      const gate = platforms ? platforms.gate('qq', 'qzone') : { ok: true }
      if (!gate.ok) return reply(res, 400, { ok: false, error: gate.reason || 'QQ 空间能力未启用' })
      // 面板互动（点赞/评论）是会被真人看见的外发：单独一个默认关的开关（panelAct）。
      // 和空间总开关分开——总开关管鱼自己的读写，这个管「面板上点下去的那一下」。
      const actCfg = configStore.getConfig?.().qzone || {}
      if (actCfg.panelAct !== true) {
        return reply(res, 400, {
          ok: false,
          error: '面板互动（点赞/评论）没打开。这是会被真人看见的动作——在「鱼与世界 → 空间」里打开开关再试。',
        })
      }
      try {
        const body = await readBody(req, 16 * 1024)
        const action = String(body.action || '')
        // ★ 2026-12-04（工单「面板入口补齐」项 3）：面板评论是会被真人看见的外发，属高危写。
        //   点赞不算（DEFAULT_CONFIRM_ACTIONS 里没有 qzone-like），只守 comment。
        if (action === 'comment') {
          const guard = checkConfirm({ action: 'qzone-comment', confirm: body.confirm, confirmActions: configStore.getConfig()?.security?.confirmActions })
          if (!guard.ok) return reply(res, 428, guard)
        }
        if (action === 'like') return reply(res, 200, await qzone.like({ uin: body.uin, tid: body.tid }))
        if (action === 'comment') return reply(res, 200, await qzone.comment({ uin: body.uin, tid: body.tid, content: body.text }))
        return reply(res, 400, { ok: false, error: `未知 action：${action || '（空）'}` })
      } catch (error) {
        return reply(res, 400, { ok: false, error: String(error?.message || error) })
      }
    },
  }

  // 只读：开关与额度仍走 /config（qzone 那一段）与平台配置，这里不接受写。
  const qzoneStatus = {
    kind: 'exact',
    path: `${prefix}/qzone/status`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      if (!qzone) return reply(res, 200, { ok: false, error: '空间模块未接入' })
      return reply(res, 200, { ok: true, ...qzone.status() })
    },
  }

  const worldRelations = {
    kind: 'exact',
    path: `${prefix}/world/relations`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      if (req.method === 'POST') {
        try {
          const body = await readBody(req, 256 * 1024)
          const saved = world.updateRelations(body.people || body)
          // 关系表是「谁跟谁熟」的真源，改了要能查。人数变了才记，记变化不记名单。
          try {
            world.appendSecurity?.({ role: 'owner', action: 'relation-change', recordId: `${Array.isArray(body.people) ? body.people.length : 0} 人` })
          } catch {}
          reply(res, 200, { ok: true, relations: saved })
        } catch (error) {
          reply(res, error.status || 400, { ok: false, error: String(error.message || error) })
        }
        return
      }
      reply(res, 200, { ok: true, ...world.listRelations() })
    },
  }

  const worldDiary = {
    kind: 'exact',
    path: `${prefix}/world/diary`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      const url = new URL(req.url || '/', 'http://127.0.0.1')
      if (req.method !== 'GET') {
        // 日记由鱼自己写：主人只查看、阅览并加批语，不代笔。
        return reply(res, 405, { ok: false, error: '日记由鱼自己写，管理页只支持查看、阅览与批语。' })
      }
      const date = url.searchParams.get('date') || ''
      try {
        reply(res, 200, {
          ok: true,
          suggestions: world.listDiary({ suggestions: true }),
          entries: world.listDiary({ date }),
          comments: world.listDiaryComments({ date }),
          // 主人与鱼：批阅互动的时间线（不按日期过滤，始终给最近的全部互动）
          interactions: world.interactionTimeline({ limit: 40 }),
        })
      } catch (error) {
        return unboundWorld(res, error, { suggestions: [], entries: [], comments: [], interactions: [] })
      }
    },
  }

  // 主人对日记的批语：只追加评语，不改动鱼写的原文。
  const worldDiaryComment = {
    kind: 'exact',
    path: `${prefix}/world/diary/comment`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      if (req.method !== 'POST') return reply(res, 405, { ok: false, error: '请用 POST' })
      try {
        const body = await readBody(req, 32 * 1024)
        const saved = world.commentDiary(String(body.id || ''), body.text, {
          actorName: body.actorName || '主人',
          quote: body.quote || '',
        })
        reply(res, 200, saved)
      } catch (error) {
        reply(res, error.status || 400, { ok: false, error: String(error.message || error) })
      }
    },
  }

  const worldDiaryReview = {
    kind: 'exact',
    path: `${prefix}/world/diary/review`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      if (req.method !== 'POST') return reply(res, 405, { ok: false, error: '请用 POST' })
      try {
        const body = await readBody(req, 16 * 1024)
        const id = String(body.id || '')
        const accepted = body.accept === true
        const result = world.reviewDiarySuggestion(id, accepted)
        // 审核日记是主人的动作，也是「动过的手」：谁批了哪一篇、批还是驳回。
        if (result && result.ok !== false) {
          try {
            world.appendSecurity?.({ role: 'owner', action: 'diary-review', recordId: id, tone: accepted ? 'approved' : 'rejected' })
          } catch {}
        }
        reply(res, 200, result)
      } catch (error) {
        reply(res, error.status || 400, { ok: false, error: String(error.message || error) })
      }
    },
  }

  // 世界未绑定 / 读不到时，读路由统一返回可读 JSON；不要把 requireReady 的异常裸成 500。
  function unboundWorld(res, error, extra = {}) {
    let state = {}
    try { state = world.status() || {} } catch {}
    return reply(res, 200, {
      ok: false,
      ready: false,
      ...state,
      ...extra,
      error: String(error?.message || error || state.error || '请先在「设置 → 鱼的世界」绑定主人会话'),
    })
  }

  const worldState = {
    kind: 'exact',
    path: `${prefix}/world/state`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      reply(res, 200, world.status())
    },
  }

  // 记忆槽待审（2026-12-04 工单「面板入口补齐」项 1）：面板列表 / 批准 / 拒绝。
  // ★ 审批逻辑与命令行 tools/review-corpus-slots.mjs 共用 lib/slot-review.mjs（同一实现，别写两套）。
  let _slotEncoderCache = null
  async function slotEncoderOnce() {
    if (_slotEncoderCache) return _slotEncoderCache
    const got = await resolveSlotEncoder({ home }) // 与 CLI 完全一致的取模型方式（真 bge，不静默 fallback）
    _slotEncoderCache = got.encoder
    return _slotEncoderCache
  }
  const worldSlots = {
    kind: 'exact',
    path: `${prefix}/world/slots`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      let rootDir = ''
      try { rootDir = storage.root() } catch { rootDir = '' }
      if (req.method === 'GET') {
        try {
          const { pending, pendingFile, kFile } = readSlotPending({ rootDir })
          return reply(res, 200, { ok: true, pending: shapeSlotPending(pending), count: pending.length, pendingFile, kFile })
        } catch (error) {
          // 数据损坏/空队列：如实报，不崩。空态由前端显示。
          return reply(res, 200, { ok: false, error: '读待审队列失败：' + String(error?.message || error), pending: [], count: 0 })
        }
      }
      if (req.method !== 'POST') return reply(res, 405, { ok: false, error: '请用 GET 或 POST' })
      try {
        const body = await readBody(req, 64 * 1024)
        const action = String(body.action || '')
        const indexes = Array.isArray(body.indexes) ? body.indexes.map((n) => Number(n)).filter((n) => Number.isInteger(n) && n > 0) : []
        const vIds = Array.isArray(body.vIds) ? body.vIds.map(String) : []
        let encoder = null
        if (action === 'approve') {
          try {
            encoder = await slotEncoderOnce()
          } catch (error) {
            return reply(res, 200, { ok: false, error: '没有可用的 embedding 模型：' + String(error?.message || error) + '（不许静默退回 fallback-hash）' })
          }
        }
        const r = await reviewSlotPending({ rootDir, action, indexes, vIds, encoder })
        let pending = []
        try { pending = shapeSlotPending(readSlotPending({ rootDir }).pending) } catch {}
        try { world.appendSecurity?.({ role: 'owner', action: action === 'approve' ? 'slot-approve' : 'slot-reject', recordId: [...indexes, ...vIds].join(',') }) } catch {}
        return reply(res, r.ok ? 200 : 400, { ...r, pending, count: pending.length })
      } catch (error) {
        return reply(res, 400, { ok: false, error: String(error?.message || error) })
      }
    },
  }

  // 鱼的成长：可修正的理解，账本为源，索引可校验。
  const worldGrowth = {
    kind: 'exact',
    path: `${prefix}/world/growth`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      const url = new URL(req.url || '/', 'http://127.0.0.1')
      if (req.method === 'GET') {
        try {
          const limit = Number(url.searchParams.get('limit') || 30)
          const offset = Number(url.searchParams.get('offset') || 0)
          return reply(res, 200, {
            ...growth.status(),
            ...growth.list({ limit, offset }),
            // ★ 2026-12-03：成长页「改口」卡读的是 `corrections`（Flutter FishCorrections.fromJson(j['corrections'])），
            //   但这条路由从来没返回过它 —— 纠正记录写进了 corrections.jsonl，面板永远是 0。
            //   这里补上：list（面板列表）+ stats（计数，含「已升级」按有对应成长算）。
            corrections: corrections
              ? {
                  list: (() => { try { return corrections.list({ limit: 60 }) } catch { return [] } })(),
                  stats: (() => { try { return corrections.stats(growth.list({ limit: 200 }).entries || []) } catch { return null } })(),
                }
              : undefined,
            check: growth.verify(),
            materials: growth.materials({ world, limit: 12 }),
          })
        } catch (error) {
          return unboundWorld(res, error, { items: [], total: 0, check: null, materials: [] })
        }
      }
      if (req.method !== 'POST') return reply(res, 405, { ok: false, error: '请用 GET 或 POST' })
      try {
        const body = await readBody(req, 64 * 1024)
        const action = String(body.action || 'record')
        // 成长页上的「改一条 / 收回一天 / 恢复一天」也是主人动的手（record 本身在 growth.record 里已留痕）。
        try {
          if (action === 'revise' || action === 'retract' || action === 'restore') {
            const rid = action === 'revise' ? String(body.id || '') : String(body.day || '')
            world.appendSecurity?.({ role: 'owner', action: `growth-${action}`, recordId: rid })
          }
        } catch {}
        if (action === 'revise') return reply(res, 200, growth.revise(String(body.id || ''), { text: body.text }))
        if (action === 'retract') return reply(res, 200, growth.retract(body.day))
        if (action === 'restore') return reply(res, 200, growth.restore(body.day))
        if (action === 'rebuild') return reply(res, 200, { ok: true, index: growth.rebuildIndex() })
        return reply(res, 200, growth.record({
          text: body.text,
          kind: body.kind,
          quote: body.quote,
          source: body.source,
        }))
      } catch (error) {
        reply(res, error.status || 400, { ok: false, error: String(error.message || error) })
      }
    },
  }

  // 鱼的请求：鱼提出，主人同意/拒绝，附带的语气会反馈到心情。
  const worldWishes = {
    kind: 'exact',
    path: `${prefix}/world/wishes`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      const url = new URL(req.url || '/', 'http://127.0.0.1')
      if (req.method === 'GET') {
        // ?date=YYYY-MM-DD 只读那一天的历史；不带就是全部（新→旧）。
        // 每天一个文件、从不改写旧文件，所以历史本身就是归档。
        const date = String(url.searchParams.get('date') || '').trim()
        try {
          const summary = world.wishSummary()
          const days = (() => {
            try { return world.wishDays() } catch { return [] }
          })()
          if (!date) return reply(res, 200, { ...summary, days })
          return reply(res, 200, {
            ...summary,
            days,
            date,
            wishes: world.listWishes({ date, limit: 300 }),
          })
        } catch (error) {
          return unboundWorld(res, error, {
            pending: 0,
            total: 0,
            today: 0,
            dailyLimit: 0,
            remainingToday: 0,
            overdue: 0,
            wishes: [],
            days: [],
            date,
          })
        }
      }
      if (req.method !== 'POST') return reply(res, 405, { ok: false, error: '请用 GET 或 POST' })
      try {
        const body = await readBody(req, 32 * 1024)
        if (body.id) {
          const result = world.decideWish(String(body.id), body.accept === true, {
            reply: body.reply || '',
            tone: body.tone || '',
          })
          return reply(res, 200, result)
        }
        const created = world.appendWish({ text: body.text, kind: body.kind, urgency: body.urgency })
        reply(res, 200, created)
      } catch (error) {
        reply(res, error.status || 400, { ok: false, error: String(error.message || error) })
      }
    },
  }

  // 鱼想收藏：鱼挑中的图先排队，主人在面板里点「收下」才进图库。
  const worldStickerWishes = {
    kind: 'exact',
    path: `${prefix}/world/sticker-wishes`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      if (req.method === 'GET') {
        if (!stickerWishes) return reply(res, 200, { ok: true, items: [] })
        return reply(res, 200, stickerWishes.list())
      }
      if (req.method !== 'POST') return reply(res, 405, { ok: false, error: '请用 GET 或 POST' })
      if (!stickerWishes) return reply(res, 500, { ok: false, error: '审批通道没接上' })
      try {
        const body = await readBody(req, 16 * 1024)
        const id = String(body.id || '')
        if (!id) return reply(res, 400, { ok: false, error: '缺少 id' })
        const result = body.accept === true ? stickerWishes.approve(id) : stickerWishes.reject(id)
        // 主人批/驳表情包愿望也是动过的手。
        try {
          world.appendSecurity?.({ role: 'owner', action: body.accept === true ? 'sticker-wish-approve' : 'sticker-wish-reject', recordId: id })
        } catch {}
        reply(res, result.ok === false ? 400 : 200, result)
      } catch (error) {
        reply(res, error.status || 400, { ok: false, error: String(error.message || error) })
      }
    },
  }

  const stickerWishImage = {
    kind: 'exact',
    path: `${prefix}/sticker-wish-image`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      if (!stickerWishes) return reply(res, 404, { ok: false, error: '没有这张图' })
      const url = new URL(req.url || '/', 'http://127.0.0.1')
      const got = stickerWishes.imageBytes(String(url.searchParams.get('id') || ''))
      if (!got) return reply(res, 404, { ok: false, error: '没有这张图' })
      const ext = String(got.file || '').toLowerCase().split('.').pop()
      const mime = ext === 'gif' ? 'image/gif'
        : ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg'
          : ext === 'webp' ? 'image/webp'
            : 'image/png'
      res.writeHead(200, { 'content-type': mime, 'cache-control': 'no-store' })
      res.end(got.bytes)
    },
  }

  // 鱼的头像：按心情选图（主人放的情绪图优先，否则角色图加滤镜）。
  const fishPortrait = {
    kind: 'exact',
    path: `${prefix}/fish/portrait`,
    handler: async (req, res) => {
      try {
        const url = new URL(req.url || '/', 'http://127.0.0.1')
        // 心情由调用方传入（面板已从 /dsh-feiyu-mood/state 取到），
        // 这样头像模块不需要依赖心情插件的内部路径。
        const dims = []
        for (const [key, value] of url.searchParams.entries()) {
          if (key.startsWith('d_')) dims.push({ key: key.slice(2), value: Number(value) })
        }
        const moodParam = url.searchParams.get('mood')
        const score = moodParam == null || moodParam === '' ? null : Number(moodParam)
        reply(res, 200, portrait.resolve({
          mood: score,
          dims,
          role: fishRoles.current(),
        }))
      } catch (error) {
        reply(res, 500, { ok: false, error: String(error?.message || error) })
      }
    },
  }

  // 情绪图：只在鱼世界的 mood 目录内按白名单名字取，不接受任意路径。
  const moodImage = {
    kind: 'exact',
    path: `${prefix}/mood-image`,
    handler: async (req, res) => {
      const url = new URL(req.url || '/', 'http://127.0.0.1')
      const name = String(url.searchParams.get('name') || '').toLowerCase()
      const found = portrait.customImages()[name]
      if (!found) return reply(res, 404, { ok: false, error: '没有这个情绪图' })
      const file = join(portrait.dir(), found.file)
      try {
        const bytes = readFileSync(file)
        const mime = found.ext === 'gif' ? 'image/gif'
          : found.ext === 'webp' ? 'image/webp'
            : found.ext === 'jpg' || found.ext === 'jpeg' ? 'image/jpeg'
              : 'image/png'
        res.writeHead(200, { 'content-type': mime, 'cache-control': 'no-store' })
        res.end(bytes)
      } catch {
        reply(res, 404, { ok: false, error: '读取情绪图失败' })
      }
    },
  }

  // 角色卡：建 / 删 / 换图 / 置顶 / 设为当前。以前面板只能从「已有的角色」里挑，
  // 而角色从哪来没有任何入口——只能手改 fish-world-roles 目录。
  const fishRolesRoute = {
    kind: 'exact',
    path: `${prefix}/fish/roles`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      if (req.method === 'GET') return reply(res, 200, { ok: true, ...fishRoles.summary() })
      if (req.method !== 'POST') return reply(res, 405, { ok: false, error: '请用 GET 或 POST' })
      try {
        const body = await readBody(req, 12 * 1024 * 1024)
        const action = String(body.action || '').trim()
        const id = String(body.id || '').trim()
        // 角色卡动一次 = 外显换一张脸。建/删/换当前/换图都记，只记哪张卡、哪种动法。
        try {
          world.appendSecurity?.({ role: 'owner', action: 'role-change', recordId: `${action}${id ? ' ' + id : ''}` })
        } catch {}
        if (action === 'create') {
          const role = fishRoles.create(body.name)
          return reply(res, 200, { ok: true, role, ...fishRoles.summary() })
        }
        if (action === 'rename') {
          const out = fishRoles.rename(id, body.name)
          return reply(res, 200, { ...out, ...fishRoles.summary() })
        }
        if (action === 'remove') {
          const out = fishRoles.remove(id)
          return reply(res, 200, { ...out, ...fishRoles.summary() })
        }
        if (action === 'current') {
          const role = fishRoles.setCurrent(id)
          return reply(res, 200, { ok: true, current: role, ...fishRoles.summary() })
        }
        if (action === 'pin') {
          const role = fishRoles.pin(id, body.pinned !== false)
          return reply(res, 200, { ok: true, role, ...fishRoles.summary() })
        }
        if (action === 'image') {
          const saved = fishRoles.saveImageData(id, { dataUrl: body.dataUrl, base64: body.base64 })
          return reply(res, 200, { ...saved, ...fishRoles.summary() })
        }
        if (action === 'remove-image') {
          const out = fishRoles.removeImage(id)
          return reply(res, 200, { ...out, ...fishRoles.summary() })
        }
        return reply(res, 400, { ok: false, error: '不认识的操作：' + (action || '（空）') })
      } catch (error) {
        reply(res, error.status || 400, { ok: false, error: String(error.message || error) })
      }
    },
  }

  // 角色图：鱼世界自己存的那份（fish-world-roles/<id>.<ext>）。
  // 不再走 /dsh-whale/* —— 那是挂件的端点，它没装或改了路径我们就取不到。
  const roleImage = {
    kind: 'exact',
    path: `${prefix}/role-image`,
    handler: async (req, res) => {
      const url = new URL(req.url || '/', 'http://127.0.0.1')
      const id = String(url.searchParams.get('id') || 'default')
      let found
      try {
        found = fishRoles.imageFor ? fishRoles.imageFor(id) : null
      } catch {
        found = null
      }
      if (!found || !found.path) return reply(res, 404, { ok: false, error: '这个角色没有图' })
      try {
        const bytes = readFileSync(found.path)
        const mime = found.ext === 'gif' ? 'image/gif'
          : found.ext === 'webp' ? 'image/webp'
            : found.ext === 'jpg' || found.ext === 'jpeg' ? 'image/jpeg'
              : 'image/png'
        res.writeHead(200, { 'content-type': mime, 'cache-control': 'no-store' })
        res.end(bytes)
      } catch {
        reply(res, 404, { ok: false, error: '读取角色图失败' })
      }
    },
  }

  // 情绪图上传：把用户选的图存进情绪图目录，按情绪 key 命名。
  const portraitUpload = {
    kind: 'exact',
    path: `${prefix}/fish/portrait/upload`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      if (req.method !== 'POST') return reply(res, 405, { ok: false, error: '请用 POST' })
      try {
        const body = await readBody(req, 12 * 1024 * 1024)
        const saved = portrait.saveImage(String(body.emotion || ''), {
          dataUrl: body.dataUrl,
          base64: body.base64,
        })
        // 换脸也留痕：哪张情绪图被换成了新图。
        try {
          world.appendSecurity?.({ role: 'owner', action: 'portrait-set', recordId: String(body.emotion || '') })
        } catch {}
        reply(res, 200, { ...saved, portrait: portrait.resolve({ mood: null, dims: [], role: fishRoles.current() }) })
      } catch (error) {
        reply(res, error.status || 400, { ok: false, error: String(error.message || error) })
      }
    },
  }

  const portraitRemove = {
    kind: 'exact',
    path: `${prefix}/fish/portrait/remove`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      if (req.method !== 'POST') return reply(res, 405, { ok: false, error: '请用 POST' })
      try {
        const body = await readBody(req, 8 * 1024)
        const emotion = String(body.emotion || '')
        const removed = portrait.removeImage(emotion)
        try {
          world.appendSecurity?.({ role: 'owner', action: 'portrait-clear', recordId: emotion })
        } catch {}
        reply(res, 200, removed)
      } catch (error) {
        reply(res, error.status || 400, { ok: false, error: String(error.message || error) })
      }
    },
  }

  // 链接收藏（资源链接）。默认来源是 StyleKit 风格库。
  const linkList = {
    kind: 'exact',
    path: `${prefix}/links`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      if (req.method === 'POST') return reply(res, 405, { ok: false, error: '请用 GET 或 PUT' })
      const url = new URL(req.url || '/', 'http://127.0.0.1')
      try {
        reply(res, 200, {
          ok: true,
          items: links.list({
            query: url.searchParams.get('q') || '',
            kind: url.searchParams.get('kind') || '',
          }),
          summary: links.summary(),
        })
      } catch (error) {
        reply(res, 500, { ok: false, error: String(error?.message || error) })
      }
    },
  }

  const linkCollect = {
    kind: 'exact',
    path: `${prefix}/links/collect`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      if (req.method !== 'POST') return reply(res, 405, { ok: false, error: '请用 POST' })
      try {
        const body = await readBody(req, 32 * 1024)
        const saved = links.add({
          url: body.url,
          title: body.title,
          note: body.note,
          tags: body.tags,
          kind: body.kind,
          source: body.source,
        })
        reply(res, 200, { ...saved, summary: links.summary() })
      } catch (error) {
        reply(res, error.status || 400, { ok: false, error: String(error.message || error) })
      }
    },
  }

  const linkUpdate = {
    kind: 'exact',
    path: `${prefix}/links/update`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      if (req.method !== 'POST') return reply(res, 405, { ok: false, error: '请用 POST' })
      try {
        const body = await readBody(req, 32 * 1024)
        const id = String(body.id || '')
        const result = links.update(id, body)
        try {
          world.appendSecurity?.({ role: 'owner', action: 'link-update', recordId: id })
        } catch {}
        reply(res, 200, result)
      } catch (error) {
        reply(res, error.status || 400, { ok: false, error: String(error.message || error) })
      }
    },
  }

  const linkRemove = {
    kind: 'exact',
    path: `${prefix}/links/remove`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      if (req.method !== 'POST') return reply(res, 405, { ok: false, error: '请用 POST' })
      try {
        const body = await readBody(req, 8 * 1024)
        const result = links.remove(String(body.id || ''))
        reply(res, 200, { ...result, summary: links.summary() })
      } catch (error) {
        reply(res, error.status || 400, { ok: false, error: String(error.message || error) })
      }
    },
  }

  // 一键安装依赖：声明缺失依赖并调用包管理器安装。
  const depsInstall = {
    kind: 'exact',
    path: `${prefix}/deps/install`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      const resolvedHome = home || process.env.DSH_HOME || ''
      const resolvedProfile = profile || process.env.DSH_PROFILE || 'desktop'
      if (req.method === 'GET') {
        try {
          return reply(res, 200, declaredStatus({ home: resolvedHome, profile: resolvedProfile }))
        } catch (error) {
          return reply(res, 500, { ok: false, error: String(error?.message || error) })
        }
      }
      if (req.method !== 'POST') return reply(res, 405, { ok: false, error: '请用 GET 或 POST' })
      try {
        const body = await readBody(req, 8 * 1024)
        if (body.action === 'uninstall') {
          const result = uninstall({ home: resolvedHome, profile: resolvedProfile })
          try {
            world.appendSecurity?.({ role: 'owner', action: 'deps-install', recordId: `卸载 ${result?.removed?.length ?? 0} 项` })
          } catch {}
          // 依赖变了，之前查到的版本结果就过期了：不清掉会让不带 force 的调用读到 10 分钟前的旧数。
          clearUpdateCache()
          return reply(res, 200, { ok: true, uninstall: result })
        }
        // 先把声明补齐（不动用户已有版本），再跑安装
        const declared = declareDependencies({
          home: resolvedHome,
          profile: resolvedProfile,
          includeOptional: body.includeOptional === true,
        })
        // 「一键更新」：面板那边查到有新版才画这个按钮，但真正更新必须由后端点名。
        // 以前只跑 install，已装但过期的包（尤其 github:owner/repo）根本不动，
        // 点完显示「更新完成」重启还是旧版（主人 2026-10-27 报的）。
        let updateOutdated = null
        if (body.updateOutdated === true) {
          try {
            const check = await updateCheck({ home: resolvedHome, profile: resolvedProfile, force: true })
            // 本插件是 link: 指到本仓库的，pnpm 动不了它（更新它只能 git pull），
            // 交给它会让整个更新以失败告终，所以先摘出去、在回执里单独说明。
            declared.localPluginSkipped = (check?.items || []).some((item) => item.self && item.status === 'outdated')
            updateOutdated = (check?.items || [])
              .filter((item) => item.status === 'outdated' && !item.self)
              .map((item) => item.name)
          } catch (error) {
            // 查不到新版不是致命错误：照常跑 install，但把这个原因带回去，别假装更新成功。
            updateOutdated = []
            declared.updateCheckError = String(error?.message || error)
          }
        }
        const installed = await runInstall({
          home: resolvedHome,
          profile: resolvedProfile,
          includeOptional: body.includeOptional === true,
          updateOutdated,
        })
        if (installed.ok) clearUpdateCache()
        // 真装完才记。装失败已经在回执里说清了，时间线上留一行失败没有意义（点面板的主人看得见失败）。
        if (installed.ok) {
          try {
            world.appendSecurity?.({ role: 'owner', action: 'deps-install', recordId: `装/更新 ${updateOutdated?.length ?? 0} 项${updateOutdated?.length ? '（' + updateOutdated.slice(0, 3).join('、') + '）' : ''}` })
          } catch {}
        }
        reply(res, installed.ok ? 200 : 502, {
          ok: installed.ok,
          declared,
          install: installed,
          status: declaredStatus({ home: resolvedHome, profile: resolvedProfile }),
        })
      } catch (error) {
        reply(res, 400, { ok: false, error: String(error?.message || error) })
      }
    },
  }

  // 存储位置：鱼的工作区在哪、里面各目录是什么。主人可以在这里换根目录。
  const storageInfo = {
    kind: 'exact',
    path: `${prefix}/storage`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      if (!storage) return reply(res, 200, { ok: false, error: '存储层未接入' })
      if (req.method === 'GET') {
        try { return reply(res, 200, storage.describe()) }
        catch (error) { return reply(res, 500, { ok: false, error: String(error?.message || error) }) }
      }
      if (req.method !== 'POST') return reply(res, 405, { ok: false, error: '请用 GET 或 POST' })
      try {
        const body = await readBody(req, 8 * 1024)

        // 一键建目录：把「鱼之宝库 / 图库 / 网站链接 / 鱼与世界 / 鱼的成长」全部建出来。
        // 单独做成一个显式动作，而不是"打开面板就建"——只来看一眼不该在磁盘上留东西。
        if (body.action === 'mkdir') {
          try {
            const described = storage.describe({ create: true })
            return reply(res, 200, { ...described, created: true })
          } catch (error) {
            return reply(res, 500, {
              ok: false,
              error: '建立目录失败：' + String(error?.message || error),
            })
          }
        }

        // 三个键都只接受绝对路径；空字符串 = 恢复默认（跟随工作区 / 按根目录推导）。
        const patch = {}
        for (const key of ['root', 'gallery', 'sites']) {
          if (body[key] == null) continue
          const value = String(body[key]).trim()
          if (value && !isAbsolute(value)) return reply(res, 400, { ok: false, error: '请选择绝对路径的目录' })
          patch[key] = value
        }
        if (!Object.keys(patch).length) return reply(res, 400, { ok: false, error: '没有要保存的目录' })
        // create=true：主人刚指定完目录，顺手把结构建出来，省得还要再点一次。
        configStore.saveConfig({ storage: patch })
        let described
        try { described = storage.describe({ create: true }) } catch { described = storage.describe() }
        return reply(res, 200, { ok: true, ...described })
      } catch (error) {
        reply(res, 400, { ok: false, error: String(error?.message || error) })
      }
    },
  }

  // 目录与索引体检：目录在不在、能不能写、索引文件是否完好。
  // GET 只读审计；POST action=repair 建立/修复；POST root=... 换位置。
  const doctorStorage = {
    kind: 'exact',
    path: `${prefix}/doctor/storage`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      if (!storage) return reply(res, 200, { ok: false, error: '存储层未接入' })

      const growthCheck = () => {
        try { return growth?.verify?.() || null } catch (error) {
          return { ok: false, problems: [String(error?.message || error)] }
        }
      }

      if (req.method === 'GET') {
        try {
          // 第一次使用（根目录还不存在、也没自定义位置）时自动建好结构，
          // 免得主人一进来就看到一排「缺失」。已存在就只读，不写盘。
          let autoCreated = false
          const before = storage.audit()
          if (!before.exists && !before.configured) {
            try { storage.ensure(); autoCreated = !storage.audit().problems.length } catch {}
          }
          const audit = storage.audit()
          const growthState = growthCheck()
          return reply(res, 200, { ok: true, autoCreated, audit, growth: growthState })
        } catch (error) {
          return reply(res, 500, { ok: false, error: String(error?.message || error) })
        }
      }
      if (req.method !== 'POST') return reply(res, 405, { ok: false, error: '请用 GET 或 POST' })

      try {
        const body = await readBody(req, 8 * 1024)

        // 换目录：先校验绝对路径，再保存并建立结构。
        // 只建目录，不搬旧数据 —— 实测过：带上 adopt 会把 $DSH_HOME 下的历史收藏
        // 整份复制进新目录，主人只是想换个位置，不该凭空多出上百个文件。
        if (Object.prototype.hasOwnProperty.call(body, 'root')) {
          const value = String(body.root || '').trim()
          if (value && !isAbsolute(value)) return reply(res, 400, { ok: false, error: '请选择绝对路径的目录' })
          configStore.saveConfig({ storage: { root: value } })
          try { storage.ensure({ adopt: false }) } catch {}
          return reply(res, 200, { ok: true, audit: storage.audit(), growth: growthCheck() })
        }

        // 建立 / 修复：建目录；成长索引与账本不一致时重建。
        // 这里同样不搬历史数据（adopt=false）——修目录不等于搬家。
        if (body.action === 'repair' || body.action === 'mkdir') {
          const created = []
          const auditBefore = storage.audit()
          for (const dir of auditBefore.dirs) if (!dir.exists) created.push(dir.label)
          try { storage.ensure({ adopt: false }) } catch (error) {
            return reply(res, 500, { ok: false, error: '建立目录失败：' + String(error?.message || error) })
          }
          let rebuilt = false
          try {
            const state = growthCheck()
            if (state && state.ok === false && typeof growth?.rebuildIndex === 'function') {
              growth.rebuildIndex()
              rebuilt = true
            }
          } catch {}
          return reply(res, 200, {
            ok: true,
            created,
            rebuilt,
            audit: storage.audit(),
            growth: growthCheck(),
          })
        }

        return reply(res, 400, { ok: false, error: '没有要执行的动作' })
      } catch (error) {
        reply(res, 400, { ok: false, error: String(error?.message || error) })
      }
    },
  }

  // 目录选择：面板里「选择目录」用它列出本机目录树（只读、只列目录）。
  const fsRoots = {
    kind: 'exact',
    path: `${prefix}/fs/roots`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      reply(res, 200, listRoots())
    },
  }

  const fsList = {
    kind: 'exact',
    path: `${prefix}/fs/list`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      const url = new URL(req.url || '/', 'http://127.0.0.1')
      const reqPath = url.searchParams.get('path') || ''
      // ★ 2026-12-02 安全工单 G：/fs/list 只许列世界根内（防越权读本机任意目录）
      let root = ''
      try { root = String(world?.root?.() || world?.status?.().worldPath || '') } catch {}
      if (root) {
        const abs = resolve(reqPath || root)
        const rel = relative(root, abs)
        if (rel.startsWith('..') || isAbsolute(rel)) {
          try { world.appendSecurity?.({ role: 'owner', action: 'fs-list-denied', recordId: String(reqPath).slice(0, 80) }) } catch {}
          return reply(res, 403, { ok: false, error: '只能列世界根内的目录' })
        }
      }
      const result = listDir(reqPath)
      reply(res, result.ok ? 200 : 400, result)
    },
  }

  // 鱼的工单（A8 · 2026-12-05）：Web 面板**只读**两个口 —— 列表 + 单张正文。
  // ★ 只读；写工单是鱼自己的事（saveTicket 不从这里开）。
  // ★ 路由注册只支持 exact path（本文件末尾 routes 按 path 精确匹配），所以「单张正文」走 `?id=`，
  //   不是路径段 /world/tickets/:id —— 行为等价，前端按这个用。
  const worldTickets = {
    kind: 'exact',
    path: `${prefix}/world/tickets`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      // ★ A12 写口（认领 / 改状态 / 追加进度）：只在配了 sourceDir 时可用，走高危确认（data-write）。
      if (req.method === 'POST') {
        const wSrcDir = (() => {
          try { return String(configStore.getConfig()?.gongdan?.sourceDir || '').trim() } catch { return '' }
        })()
        if (!wSrcDir) return reply(res, 400, { ok: false, error: '没配 gongdan.sourceDir，写口不可用' })
        let body = {}
        try { body = await readBody(req, 16 * 1024) } catch (e) { return reply(res, 400, { ok: false, error: '请求体不是合法 JSON' }) }
        const guard = checkConfirm({
          action: 'data-write',
          confirm: body.confirm,
          confirmActions: (() => { try { return configStore.getConfig()?.security?.confirmActions } catch { return undefined } })(),
        })
        if (!guard.ok) return reply(res, 400, { ok: false, needConfirm: true, error: guard.error })
        const action = String(body.action || '').trim()
        const id = String(body.id || '').trim()
        let r
        if (action === 'claim') r = claimTicket(wSrcDir, id)
        else if (action === 'status') r = transitionTicket(wSrcDir, id, String(body.status || ''))
        else if (action === 'progress') r = appendProgress(wSrcDir, id, String(body.note || ''))
        else return reply(res, 400, { ok: false, error: '未知 action（claim / status / progress）' })
        return reply(res, r.ok ? 200 : (r.status || 400), r)
      }
      if (req.method !== 'GET') return reply(res, 405, { ok: false, error: '请用 GET' })
      // ★ A12：配了 gongdan.sourceDir 就改读外部真源（_在飞/_归档 的 .md + front-matter）；
      //   空着继续走下面老路径（世界根 鱼的工单 index.json），输出逐字不变。
      const srcDir = (() => {
        try { return String(configStore.getConfig()?.gongdan?.sourceDir || '').trim() } catch { return '' }
      })()
      if (srcDir) {
        const u = new URL(req.url || '/', 'http://127.0.0.1')
        const sid = String(u.searchParams.get('id') || '').trim()
        if (sid) {
          const r = readSourceTicket(srcDir, sid)
          return reply(res, r.status || (r.ok ? 200 : 500), r.ok ? { ok: true, id: r.id, body: r.body } : { ok: false, error: r.error })
        }
        const out = listSourceTickets(srcDir)
        if (!out.ok) return reply(res, 200, { ok: false, error: out.error })
        return reply(res, 200, { ok: true, items: out.items, empty: out.items.length === 0, source: 'sourceDir' })
      }
      let root = ''
      try { root = String(world?.root?.() || world?.status?.().worldPath || '') } catch {}
      if (!root) return reply(res, 200, { ok: false, error: '世界根未就绪' })
      const url = new URL(req.url || '/', 'http://127.0.0.1')
      const id = String(url.searchParams.get('id') || '').trim()
      if (id) {
        const r = gongdanReadTicket(root, id)
        return reply(res, r.status || (r.ok ? 200 : 500), r.ok ? { ok: true, id: r.id, body: r.body } : { ok: false, error: r.error })
      }
      try {
        const out = gongdanListTickets(root)
        return reply(res, 200, { ok: true, items: out.items || [], empty: !(out.items && out.items.length), broken: Boolean(out.broken) })
      } catch (error) {
        return reply(res, 500, { ok: false, error: String(error?.message || error) })
      }
    },
  }

  // 知识库：看状态、开关向量档、重建索引。密钥不进这里，只在 status 里回 hasKey。
  const worldKnowledge = {
    kind: 'exact',
    path: `${prefix}/world/knowledge`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      if (!knowledge) return reply(res, 200, { ok: false, error: '知识库未接入' })
      if (req.method === 'GET') {
        try {
          return reply(res, 200, { ok: true, ...knowledge.status(), config: configStore.getConfig ? configStore.getConfig().knowledge : null })
        } catch (error) {
          return reply(res, 500, { ok: false, error: String(error?.message || error) })
        }
      }
      if (req.method !== 'POST') return reply(res, 405, { ok: false, error: '请用 GET 或 POST' })
      try {
        const body = await readBody(req, 32 * 1024)
        // 索引的三个动作分开：
        //   check   只看：索引在不在、新不新、为什么不新（不建、不写盘）
        //   update  按需：还新就什么都不做，过期了才重建
        //   rebuild 强制：不管新旧都重算一遍
        // 以前只有一个「重建索引」，想确认状态也只能硬建一遍，既慢又没必要。
        if (body && (body.action === 'check' || body.action === 'update' || body.action === 'rebuild' || body.rebuild === true)) {
          const action = body.action || 'rebuild'
          if (action === 'check') {
            const status = knowledge.status()
            return reply(res, 200, {
              ok: true,
              action,
              fresh: status.indexFresh === true,
              reason: status.indexFresh ? '' : (status.indexWhy || ''),
              index: status.index,
              ...status,
            })
          }
          if (action === 'update') {
            const made = await knowledge.ensureIndex({ force: false })
            if (made && made.ok !== false && made.rebuilt === true) {
              try {
                world.appendSecurity?.({ role: 'owner', action: 'knowledge-reindex', recordId: '过期后更新' })
              } catch {}
            }
            return reply(res, made.ok ? 200 : 400, {
              action,
              rebuilt: made.rebuilt === true,
              message: made.ok ? (made.rebuilt ? '索引已更新' : '索引本来就是最新的，没有重建') : '',
              ...made,
              ...knowledge.status(),
            })
          }
          const made = await knowledge.rebuild()
          // 重建索引是重活儿：留一行，之后索引变慢/变怪时知道是谁在什么时候动的。
          if (made && made.ok !== false) {
            try {
              world.appendSecurity?.({ role: 'owner', action: 'knowledge-reindex', recordId: made.rebuilt === true ? '重建' : '本来就是新的' })
            } catch {}
          }
          return reply(res, made.ok ? 200 : 400, { action, ...made, ...knowledge.status() })
        }
        // 远程 key 单独落盘（0600），不进主配置：空串=不改，null=清除，非空=替换。
        if (body.apiKey === null) writeKnowledgeSecret('', { home })
        else if (typeof body.apiKey === 'string' && body.apiKey.trim()) writeKnowledgeSecret(body.apiKey.trim(), { home })
        // 只认 knowledge 这一段，别让面板顺手改到别处。
        const patch = body && typeof body.patch === 'object' && body.patch ? body.patch : (body || {})
        const current = configStore.getConfig ? configStore.getConfig().knowledge || {} : {}
        const known = ['enabled', 'mode', 'baseUrl', 'model', 'vectorsFile', 'localModel', 'localModule', 'localDir', 'localDtype', 'limit', 'weightLexical', 'weightVector', 'budgetTokens']
        const merged = { ...current }
        for (const key of known) if (patch[key] !== undefined) merged[key] = patch[key]
        configStore.saveConfig({ knowledge: merged })
        // 知识库设置也是设置：只记改了哪几个键（mode、limit 这类），apiKey 一个字不进时间线。
        try {
          world.appendSecurity?.({ role: 'owner', action: 'config-change', recordId: 'knowledge:' + Object.keys(merged).filter((key) => patch[key] !== undefined).slice(0, 8).join(',') })
        } catch {}
        return reply(res, 200, { ok: true, ...knowledge.status() })
      } catch (error) {
        return reply(res, 400, { ok: false, error: String(error?.message || error) })
      }
    },
  }

  // 鱼的记录：主人让它记下的东西，一条一条；可改可删。
  // 另有小本本：没被回复的请求，只有主人解释且鱼认可才划掉。
  const worldRecords = {
    kind: 'exact',
    path: `${prefix}/world/records`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      if (!records) return reply(res, 200, { ok: false, error: '记录未接入' })
      if (req.method === 'GET') {
        try {
          // 读之前先补记过期的请求：面板看到的就是最新的小本本。
          if (world && typeof records.sweepPendingWishes === 'function') {
            try { records.sweepPendingWishes(() => world.listWishes({ limit: 300 })) } catch {}
          }
          return reply(res, 200, {
            ...records.summary(),
            items: records.listMemos({ limit: 300 }),
            grudges: records.listGrudges({ limit: 200 }),
          })
        } catch (error) {
          return reply(res, 500, { ok: false, error: String(error?.message || error) })
        }
      }
      if (req.method !== 'POST') return reply(res, 405, { ok: false, error: '请用 GET 或 POST' })
      try {
        const body = await readBody(req, 64 * 1024)
        const action = String(body.action || 'add')
        let result
        if (action === 'update') result = records.updateMemo(String(body.id || ''), { text: body.text })
        else if (action === 'remove') result = records.removeMemo(String(body.id || ''))
        else if (action === 'explain') result = records.explainGrudge(String(body.id || ''), body.text)
        else if (action === 'accept') result = records.acceptGrudge(String(body.id || ''), { note: body.note })
        else if (action === 'add') result = records.addMemo({ text: body.text, source: body.source })
        else return reply(res, 400, { ok: false, error: `未知 action：${action}` })
        // 小本本（记录/小怨气）也是动过的手：谁记的、记了哪条 id。正文不抄进时间线——正文就在记录页里。
        try {
          const rid = String((result && result.item && result.item.id) || body.id || '')
          world.appendSecurity?.({ role: 'owner', action: `record-${action}`, recordId: rid })
        } catch {}
        return reply(res, 200, { ...result, ...records.summary() })
      } catch (error) {
        reply(res, 400, { ok: false, error: String(error?.message || error) })
      }
    },
  }

  // 对人的记录（Sherlock）：按用户名排查「这个人在哪些公开站点有账号」，只报存在性。
  //
  // GET  = 看状态 + 已记的账（读本地，任何时候都能看）
  // POST = 动作：query 查一个人并落账 / note 改备注 / remove 删一条
  //
  // ★ 查（query）要过两道闸：配置 sherlock.enabled（默认关）+ 本机 loopback。
  //   读不需要开关——账已经记在本地了，主人要看随时能看，关掉只是不再对外发请求。
  const worldPersonRecords = {
    kind: 'exact',
    path: `${prefix}/world/person-records`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      if (!personRecords) return reply(res, 200, { ok: false, error: '对人的记录未接入' })

      if (req.method === 'GET') {
        try {
          // 状态是异步的（要起一次 python 探装没装），别让面板一直转圈。
          const status = sherlock ? await sherlock.status() : { ok: false, installed: false, error: 'Sherlock 未接入' }
          const cfg = configStore.getConfig?.().sherlock || {}
          return reply(res, 200, {
            ...personRecords.summary(),
            items: personRecords.list({ limit: 200 }),
            sherlock: {
              ...status,
              enabled: cfg.enabled === true,
              // 超时与站点白名单一起回给面板：铁律④——能在配置里改的，面板就要看得见、改得动。
              // （这两个键没有面板控件时，新机器默认查全量站点必然超时，主人还没处改。）
              timeoutSec: Number(cfg.timeoutSec) || 20,
              sites: Array.isArray(cfg.sites) ? cfg.sites : [],
            },
          })
        } catch (error) {
          return reply(res, 500, { ok: false, error: String(error?.message || error) })
        }
      }

      if (req.method !== 'POST') return reply(res, 405, { ok: false, error: '请用 GET 或 POST' })
      try {
        const body = await readBody(req, 32 * 1024)
        const action = String(body.action || 'query')

        if (action === 'query') {
          const cfg = configStore.getConfig?.().sherlock || {}
          if (cfg.enabled !== true) {
            return reply(res, 400, {
              ok: false,
              error: '对人的记录还没打开。在「鱼与平台 → 对人的记录」里打开开关后才能查询。',
            })
          }
          if (!sherlock) return reply(res, 400, { ok: false, error: 'Sherlock 未接入' })
          // 查询结果落账；失败原文照抄，不把「查不到」写成「没有」。
          const result = await sherlock.check({
            username: body.username,
            sites: Array.isArray(body.sites) && body.sites.length ? body.sites : undefined,
            timeoutSec: cfg.timeoutSec,
          })
          if (!result.ok) return reply(res, 400, result)
          const saved = personRecords.save({
            subject: body.subject || result.username,
            username: result.username,
            note: body.note || '',
            platforms: result.platforms,
            counts: result.counts,
          })
          // 查了谁、命中几个：进时间线（正文不抄，账本里有）。
          try {
            world.appendSecurity?.({
              role: 'owner',
              action: 'person-record-query',
              recordId: `${result.username}:${result.counts.claimed || 0}`,
            })
          } catch {}
          return reply(res, 200, { ...saved, sherlock: { durationMs: result.durationMs, version: result.version || '' } })
        }

        if (action === 'note') {
          const saved = personRecords.updateNote(String(body.id || ''), body.note)
          return reply(res, 200, saved)
        }

        if (action === 'remove') {
          const saved = personRecords.remove(String(body.id || ''))
          if (!saved.ok) return reply(res, 404, saved)
          try { world.appendSecurity?.({ role: 'owner', action: 'person-record-remove', recordId: String(body.id || '') }) } catch {}
          return reply(res, 200, saved)
        }

        return reply(res, 400, { ok: false, error: `未知 action：${action}` })
      } catch (error) {
        reply(res, 400, { ok: false, error: String(error?.message || error) })
      }
    },
  }

  // 鱼与外界的往来留存：本地工作区里的浏览 / 互动记录。
  // ★ 2026-12-01 文言中转（工单七 / 面板）：只读状态 —— 开关当前值 + 最近一次回退原因。
  //   为什么不复用 /world/activity：那要面板自己过滤文本，且默认 limit=30 会漏。
  //   这里只回三样：开没开、最近一条文言记录、最近一次回退原因（从 activity 文本里取）。
  const worldWenyan = {
    kind: 'exact',
    path: `${prefix}/world/wenyan`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      const enabled = (() => {
        try { return configStore.getConfig()?.qq?.outbound?.wenyanRelay === true } catch { return false }
      })()
      let items = []
      try { items = activity ? activity.list({ platform: 'qq', limit: 200 }) : [] } catch { items = [] }
      const 文言 = (items || []).filter((x) => String(x?.text || '').includes('[文言]'))
      const 回退 = 文言.find((x) => String(x.text || '').includes('回退'))
      const 成功 = 文言.find((x) => String(x.text || '').includes('两段成功'))
      return reply(res, 200, {
        ok: true,
        enabled,
        // 最近一条文言记录（不论成败），给面板显示「最近：…」
        last: 文言[0] ? { at: 文言[0].at || 文言[0].time || null, text: String(文言[0].text || '') } : null,
        lastFallback: 回退 ? { at: 回退.at || 回退.time || null, text: String(回退.text || '') } : null,
        lastSuccess: 成功 ? { at: 成功.at || 成功.time || null, text: String(成功.text || '') } : null,
      })
    },
  }

  const worldActivity = {
    kind: 'exact',
    path: `${prefix}/world/activity`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      if (!activity) return reply(res, 200, { ok: false, error: '留档未接入' })
      if (req.method === 'GET') {
        const url = new URL(req.url || '/', 'http://127.0.0.1')
        try {
          return reply(res, 200, {
            ...activity.status(),
            // 和主人相处：从同一份 QQ 留存里算，不另建台账。
            owner: activity.withOwnerStats ? activity.withOwnerStats() : null,
            items: activity.list({
              platform: url.searchParams.get('platform') || '',
              limit: Number(url.searchParams.get('limit') || 30),
            }),
          })
        } catch (error) {
          return reply(res, 500, { ok: false, error: String(error?.message || error) })
        }
      }
      if (req.method !== 'POST') return reply(res, 405, { ok: false, error: '请用 GET 或 POST' })
      try {
        const body = await readBody(req, 32 * 1024)
        const saved = activity.append({
          platform: body.platform,
          kind: body.kind,
          text: body.text,
          url: body.url,
          ref: body.ref,
          actor: body.actor,
        })
        reply(res, 200, saved)
      } catch (error) {
        reply(res, 400, { ok: false, error: String(error?.message || error) })
      }
    },
  }

  // 四个平台（QQ / B站 / 抖音 / 微信）的连接状态、账号情况与开关。
  // 微信那份只读快照由 wechatPlugin 提供（dsh-wechat-plugin 的插件 / 地址 / 状态接口 / 通道 / 账号）。
  const worldPlatforms = {
    kind: 'exact',
    path: `${prefix}/platforms`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      // QQ 桥的真实账号信息：登录号、目标会话、图片方向等
      const bridgeState = (() => {
        try { return qq && typeof qq.snapshot === 'function' ? qq.snapshot() : null } catch { return null }
      })()
      const extra = {
        qqBridge: bridgeState,
        // B 站的人设同步状态：只读展示（面板在 B 站卡账号区画一行）。
        biliPersona: (() => {
          try { return biliPersonaSync?.status?.() || null } catch { return null }
        })(),
      }

      if (req.method !== 'POST') {
        // 登录信息需要一次真实的 OneBot 查询；失败也不影响其它字段
        let login = null
        try {
          if (qq && typeof qq.loginInfo === 'function') {
            const result = await qq.loginInfo()
            login = result && result.ok ? result : { ok: false, error: result?.error || '拿不到登录信息' }
          }
        } catch (error) {
          login = { ok: false, error: String(error?.message || error) }
        }
        // 抖音设置要现读一次上游（它的当前值与「读不到」的原因），失败不影响其它字段。
        await platforms.refresh()
        return reply(res, 200, platforms.status({
          ...extra,
          qqBridge: bridgeState ? { ...bridgeState, login } : null,
          // 桥自己发 QQ，不经过本插件：出站闸状态要给面板看见、能点。
          qqGuard: (() => { try { return bridgeGuardStatus() } catch { return { installed: false, patched: false } } })(),
        }))
      }

      try {
        const body = await readBody(req, 64 * 1024)
        // 安全开关（总开关 / 试运行）直接写桥的配置文件
        if (body.action === 'bridge-switch') {
          const saved = qq.setSafetySwitch(String(body.name || ''), body.value === true)
          auditBridge(String(body.name || ''), body.value === true ? 'on' : 'off')
          return reply(res, 200, { ok: true, bridge: saved, ...platforms.status(extra) })
        }
        // 「账号情况」那几行要能直接改（发送到 / 目标会话 / 图片收·发）。
        // 只认 lib/qq.mjs 里那份白名单，别的一律 400，错误原因原样返回给面板。
        if (body.action === 'bridge-field') {
          const saved = qq.setBridgeField(String(body.name || ''), body.value)
          auditBridge(String(body.name || ''), 'set')
          return reply(res, 200, { ok: true, bridge: saved, ...platforms.status(extra) })
        }
        const id = String(body.id || '').trim()
        if (!id) return reply(res, 400, { ok: false, error: '缺少平台 id' })
        const patch = body.config || body.patch || {}
        // ★ 2026-12-01 文言中转（工单四）：面板上那个开关是**镜像键** ——
        //   平台字段只认顶层键，真值住在 config.qq.outbound.wenyanRelay（出口闸那层）。
        //   这里在保存平台之后把它同步过去，否则「面板能点、后端读不到」= 假控件。
        const mirror = patch && typeof patch === 'object' && Object.prototype.hasOwnProperty.call(patch, 'wenyanRelay')
        // 先推上游：推失败就整次报错，不把本地先改成一个上游没接受的值。
        await platforms.pushUpstream(id, patch)
        const saved = platforms.update(id, patch)
        if (id === 'qq' && mirror) {
          try {
            const on = patch.wenyanRelay === true
            configStore.saveConfig({ qq: { outbound: { wenyanRelay: on } } })
          } catch (error) {
            return reply(res, 400, { ok: false, error: '文言中转开关没写进配置：' + String(error?.message || error) })
          }
        }
        await platforms.refresh()
        // 改平台设置也要留痕：面板上动了哪些开关，时间线里要查得到。
        try {
          world.appendSecurity?.({
            role: 'owner',
            action: 'platform-change',
            recordId: id + (patch && typeof patch === 'object' ? ':' + Object.keys(patch).slice(0, 8).join(',') : ''),
          })
        } catch {}
        reply(res, 200, { ...saved, ...platforms.status(extra) })
      } catch (error) {
        reply(res, error.status || 400, { ok: false, error: String(error.message || error) })
      }
    },
  }

  // 鱼与 QQ 的聊天窗口：哪些群 / 好友可以让鱼说话，各自投进哪个 DSH 会话。
  // 唯一来源是 world 的聊天目标表（鱼的关系/chats.json）——群不是「人」，
  // 所以不复用 people.json，但同在一处真相：这里读写，qq 发送白名单也只认它。
  const qqChatRoute = {
    kind: 'exact',
    path: `${prefix}/qq/chat`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      if (!qqInbox) return reply(res, 200, { ok: false, error: '群聊模块未启用' })
      const chat = () => platforms.platform('qq')
      const view = () => ({
        ok: true,
        chat: qqInbox.status(),
        config: chat(),
        // 面板直接读这份白名单（含还没选房间的）：允许是允许，投递是投递，分开显示。
        targets: (() => {
          try { return world.chatWhitelist() } catch { return [] }
        })(),
        // 主人要从「自己已有的会话」里挑，不手填 id。
        sessions: (() => {
          try { return world.sessions() } catch { return [] }
        })(),
        ownerSession: (() => {
          try { return world.ownerSession() } catch { return '' }
        })(),
        // 主人绑定三处真源（桥 / 世界设置 / 关系表）：主人改用「鱼的设定 → 主人」，
        // 绑错了要能当场看出来，所以这份仍是只读的对照，不是第二个编辑入口。
        owner: (() => {
          try { return world.ownerBinding() } catch { return null }
        })(),
      })
      if (req.method === 'GET') return reply(res, 200, view())
      if (req.method !== 'POST') return reply(res, 405, { ok: false, error: '请用 GET 或 POST' })
      try {
        const body = await readBody(req, 64 * 1024)
        const action = String(body.action || '').trim()

        // 整体保存白名单：加一个群、去掉一个群、换房间，都走这一次写入。
        if (action === 'save') {
          const saved = world.updateChats(body.targets || [])
          // 白名单决定「谁能让鱼开口」，这事必须留痕；只记改完还剩几个目标，不抄群号。
          try {
            world.appendSecurity?.({ role: 'owner', action: 'chat-whitelist', recordId: String((saved.items || []).length) })
          } catch {}
          return reply(res, 200, { ...view(), saved: saved.items })
        }

        // 重置：把白名单清空，回到「一个都没加」的初始状态。
        // 出错卡住时要有条退路，不能只能靠改文件才能恢复。
        if (action === 'reset') {
          const cleared = world.updateChats([])
          try {
            world.appendSecurity?.({ role: 'owner', action: 'chat-whitelist', recordId: '0', tone: 'reset' })
          } catch {}
          return reply(res, 200, { ...view(), saved: cleared.items })
        }

        // 单改一个群的开口档位：不重写整张白名单，顺手也不容易写坏。
        // P7-4：单条增删/启用，逐条回报，不再逼前端整表覆盖。
        if (action === 'add') {
          const item = body.target && typeof body.target === 'object' ? body.target : null
          if (!item) return reply(res, 400, { ok: false, error: '缺 target' })
          const current = (() => { try { return world.chatWhitelist() } catch { return [] } })()
          const saved = world.updateChats([...current, item])
          const added = (saved.items || []).find((row) => row.chatKey === item.chatKey) || null
          return reply(res, 200, { ok: true, action, item: added, targets: saved.items })
        }
        if (action === 'remove') {
          const key = String(body.chatKey || '').trim()
          if (!key) return reply(res, 400, { ok: false, error: '缺 chatKey' })
          const current = (() => { try { return world.chatWhitelist() } catch { return [] } })()
          const saved = world.updateChats(current.filter((row) => row.chatKey !== key))
          return reply(res, 200, { ok: true, action, removed: key, targets: saved.items })
        }
        if (action === 'enable') {
          const key = String(body.chatKey || '').trim()
          if (!key) return reply(res, 400, { ok: false, error: '缺 chatKey' })
          const current = (() => { try { return world.chatWhitelist() } catch { return [] } })()
          const saved = world.updateChats(current.map((row) => row.chatKey === key ? { ...row, enabled: body.enabled !== false } : row))
          return reply(res, 200, { ok: true, action, item: (saved.items || []).find((row) => row.chatKey === key) || null, targets: saved.items })
        }

        if (action === 'mode') {
          const chatKey = String(body.chatKey || '').trim()
          const mode = String(body.mode == null ? '' : body.mode).trim()
          const saved = world.setChatMode(chatKey, mode)
          try { qqInbox.resetChatter?.(chatKey) } catch {}
          try { world.appendSecurity?.({ role: 'owner', action: 'chat-mode', recordId: chatKey }) } catch {}
          return reply(res, 200, { ...view(), saved: saved.items })
        }

        // 直接问协议端要「鱼自己有哪些群和好友」，主人在这里勾选，不用查号。
        if (action === 'targets') {
          const [groups, friends] = await Promise.all([
            qq.call('get_group_list', {}),
            qq.call('get_friend_list', {}),
          ])
          return reply(res, 200, {
            ok: true,
            groups: groups.ok
              ? (groups.data || []).map((row) => ({
                id: String(row.group_id ?? ''),
                name: String(row.group_name || row.name || ''),
                members: Number(row.member_count) || 0,
              })).filter((row) => row.id)
              : [],
            friends: friends.ok
              ? (friends.data || []).map((row) => ({
                id: String(row.user_id ?? ''),
                name: String(row.nickname || row.card_name || ''),
                remark: String(row.remark || ''),
              })).filter((row) => row.id)
              : [],
            errors: {
              groups: groups.ok ? '' : String(groups.error || '读取失败'),
              friends: friends.ok ? '' : String(friends.error || '读取失败'),
            },
          })
        }

        if (action === 'mode') {
          platforms.update('qq', { groupReplyMode: String(body.groupReplyMode || 'shy') })
          return reply(res, 200, view())
        }

        if (action === 'tick') {
          const result = await qqInbox.tick()
          return reply(res, 200, { ...view(), tick: result })
        }

        return reply(res, 400, { ok: false, error: `不支持的操作：${action || '（空）'}` })
      } catch (error) {
        reply(res, error.status || 400, { ok: false, error: String(error.message || error) })
      }
    },
  }

  // 体检：依赖体检离线，更新体检联网；两者都不自动安装任何东西。
  // ⭐ 2026-11-20（主人要求 A）：超窗未投的消息要能在面板看到、能手补。
  //   背景：桥（dsh-qq-bridge）投不进去的消息以前只写自己的日志就丢，
  //   主人看不到、也没法救。桥侧已改成进「未投队列」并暴露到 /dsh-qq-bridge/state，
  //   这里把它转成面板能直接用的形状。
  const qqUndelivered = {
    kind: 'exact',
    path: `${prefix}/qq/undelivered`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      if (!bridgeUndelivered) {
        // 桥没装 / 版本太旧：如实说「这个能力不可用」，不要假装没有未投消息。
        return reply(res, 200, { ok: false, installed: false, error: '没接上 QQ 桥（或桥版本太旧）' })
      }
      try {
        if (req.method === 'GET') {
          const st = await bridgeUndelivered.status()
          return reply(res, 200, { ok: true, installed: true, ...st })
        }
        if (req.method !== 'POST') return reply(res, 405, { ok: false, error: '请用 GET 或 POST' })
        const body = await readBody(req, 32 * 1024)
        const action = String(body.action || 'redeliver').trim()
        if (action === 'redeliver') {
          // 补投是「让鱼回应这条迟到的消息」，属于会改变外部状态的动作，要留痕。
          const r = await bridgeUndelivered.redeliver({
            id: body.id ? String(body.id) : '',
            all: body.all === true
          })
          if (r.ok) {
            try {
              world.appendSecurity?.({
                role: 'owner',
                action: 'qq-redeliver',
                recordId: body.all === true ? 'all' : String(body.id || ''),
              })
            } catch {}
            // 面板顺手把补投后的队列刷一遍，省一次请求
            const st = await bridgeUndelivered.status()
            return reply(res, 200, { ok: true, ...r, ...st })
          }
          return reply(res, 200, { ok: false, error: r.error || '补投失败', ...r })
        }
        return reply(res, 400, { ok: false, error: '不认识的 action：' + action })
      } catch (error) {
        return reply(res, 500, { ok: false, error: String(error?.message || error) })
      }
    },
  }

  // ★ 桥职责收窄第一步（2026-11-22 主人要求）：桥 → 鱼的消息入口。
  //   接口契约：{ chatKey, messageId, sender, text, files[], at }。
  //   只收本机 loopback（桥和鱼同机），且鱼侧 ingestFromBridge 还要过白名单 ——
  //   桥推什么不重要，鱼只认自己白名单里的会话。
  //   安全备注：目前只靠 loopback + 白名单；共享令牌（桥配置.令牌）留给桥侧接线时一起加。
  const fromBridge = {
    kind: 'exact',
    path: `${prefix}/qq/from-bridge`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      if (req.method !== 'POST') return reply(res, 405, { ok: false, error: '请用 POST' })
      if (!qqInbox || typeof qqInbox.ingestFromBridge !== 'function') {
        return reply(res, 501, { ok: false, error: '鱼的接收入口没接上（鱼的世界版本太旧）' })
      }
      try {
        const body = await readBody(req, 256 * 1024)
        if (!body || typeof body !== 'object') return reply(res, 400, { ok: false, error: 'body要是 JSON 对象' })
        // ★ 2026-12-02 安全工单 F：桥令牌共享密钥校验（桥配置「令牌」空则放行，向后兼容）。
        //   有令牌时，from-bridge 必须带对 x-bridge-token / body.token，否则 403 —— 防本机伪造注入。
        const needToken = readBridgeToken(home)
        if (needToken) {
          const got = String(req.headers?.['x-bridge-token'] || body.token || body['令牌'] || '')
          if (got !== needToken) {
            try { world.appendSecurity?.({ role: 'owner', action: 'bridge-token-denied', recordId: '' }) } catch {}
            return reply(res, 403, { ok: false, error: '桥令牌不对（鉴权失败）' })
          }
        }
        // ★ 多端铺路 ①（收侧）：桥推来的消息**经通道 registry 进**，不再由 HTTP 层直接点名 qq-inbox。
        //   平台字段的映射（`userId` → `sender`）与转发都收在 qq 通道的 `receive` 里 ——
        //   以后加 panel / mobile 只是多注册一个通道，这个入口不用改。
        //   没有 registry（测试替身 / 旧调用）就走原路，行为一字不变。
        const r = channelRegistry && typeof channelRegistry.receive === 'function'
          ? await channelRegistry.receive('qq', body)
          : await qqInbox.ingestFromBridge({
            chatKey: body.chatKey,
            messageId: body.messageId,
            sender: body.sender != null ? body.sender : body.userId,
            text: body.text,
            files: body.files,
            at: body.at,
          })
        if (r.ok) return reply(res, 200, r)
        if (r.code === 'not-allowed') return reply(res, 403, r)
        return reply(res, 400, r)
      } catch (error) {
        return reply(res, 500, { ok: false, error: String(error?.message || error) })
      }
    },
  }

  const doctorDependency = {
    kind: 'exact',
    path: `${prefix}/doctor/dependency`,
    handler: async (_req, res) => {
      try {
        const result = dependencyCheck({ home, profile, configStore })
        // 鱼箱隔离检查：确认它存在且不与任何工作区/代码目录重叠。
        const tank = sandbox ? sandbox.describe() : { root: '', exists: false }
        const worldStatus = (() => { try { return world.status() } catch { return null } })()
        const tankProblems = []
        if (!tank.root) tankProblems.push('鱼箱未初始化')
        else if (!tank.exists) tankProblems.push('鱼箱目录还不存在，首次读写时会创建')
        if (tank.root && worldStatus?.workspacePath) {
          const normalizedTank = tank.root.toLowerCase()
          const normalizedWs = String(worldStatus.workspacePath).toLowerCase()
          if (normalizedTank === normalizedWs) tankProblems.push('鱼箱不能和主人工件目录是同一个目录')
          if (normalizedWs.startsWith(normalizedTank + '\\') || normalizedWs.startsWith(normalizedTank + '/')) {
            tankProblems.push('主人工件目录落在鱼箱内，隔离不成立')
          }
        }
        reply(res, 200, {
          ...result,
          tank: {
            root: tank.root,
            exists: tank.exists,
            ok: tankProblems.length === 0,
            problems: tankProblems,
            policy: '鱼只能读写鱼箱内的相对路径；绝对路径、盘符、UNC、.. 穿越与符号链接逃逸一律拒绝',
          },
        })
      } catch (error) {
        reply(res, 500, { ok: false, error: String(error?.message || error) })
      }
    },
  }

  const doctorUpdate = {
    kind: 'exact',
    path: `${prefix}/doctor/update`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      try {
        const url = new URL(req.url || '/', 'http://127.0.0.1')
        const force = url.searchParams.get('force') === '1' || req.method === 'POST'
        reply(res, 200, await updateCheck({ home, profile, configStore, force }))
      } catch (error) {
        reply(res, 500, { ok: false, error: String(error?.message || error) })
      }
    },
  }

  // ---------- 会话体积（A22）：只读 Top5 + 会话归档工具的唯一出口 ----------
  // 宿主会话文件会长到几十 MB（实测单会话 42 MB），侧边栏/会话列表跟着卡。
  // 面板只许「看得见 + 点一下」，真搬交给 $DSH_HOME/tools/session-archive.mjs 干：
  //   ① GET  /sessions/usage   只读统计（**绝不 spawn**：路由里不碰文件，面板一开也不会动）
  //   ② GET|POST /sessions/archive  跑工具：默认 dry-run 只列清单；POST + mode=write + confirm=true 才真搬
  // 边界：只搬不删、可 --restore 搬回；面板负责把 dry-run 清单展示完再让人点确认。
  const sessionUsage = {
    kind: 'exact',
    path: `${prefix}/sessions/usage`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      if (req.method !== 'GET' && req.method !== 'HEAD') return reply(res, 405, { ok: false, error: '请用 GET' })
      try {
        return reply(res, 200, listSessionUsage({ home: home || DSH_HOME }))
      } catch (error) {
        return reply(res, 500, { ok: false, error: String(error?.message || error) })
      }
    },
  }
  const sessionArchive = {
    kind: 'exact',
    path: `${prefix}/sessions/archive`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      if (req.method === 'GET') {
        return reply(res, 200, await runSessionArchive({ mode: 'dry-run', home: home || DSH_HOME }))
      }
      if (req.method !== 'POST') return reply(res, 405, { ok: false, error: '请用 GET 或 POST' })
      let body = {}
      try {
        body = await readBody(req, 8 * 1024)
      } catch (error) {
        return reply(res, 400, { ok: false, error: String(error?.message || error) })
      }
      const mode = body && body.mode === 'write' ? 'write' : 'dry-run'
      // 真搬必须显式确认：没 confirm 就直接 400 退回去，**连工具都不调**（一个文件都不许动）。
      if (mode === 'write' && body.confirm !== true) {
        return reply(res, 400, {
          ok: false,
          needConfirm: true,
          error: '真搬要先看清 dry-run 清单，再带 confirm: true 提交；这次没有动任何文件',
        })
      }
      const result = await runSessionArchive({ mode, home: home || DSH_HOME })
      // 只在真的搬成之后记时间线；数字取工具回执里 moved 的条数与 MB（不拿 dry-run 清单冒充）。
      if (mode === 'write' && result.ok) {
        const moved = Array.isArray(result.data?.moved) ? result.data.moved : []
        const okMoved = moved.filter((item) => !item?.error)
        const freedMb = Math.round(okMoved.reduce((n, item) => n + (Number(item.mb) || 0), 0) * 10) / 10
        try {
          world.appendSecurity?.({ role: 'owner', action: 'sessions-archive', recordId: `搬走 ${okMoved.length} 个 / 腾出 ${freedMb} MB` })
        } catch {}
      }
      return reply(res, result.ok ? 200 : 502, result)
    },
  }

  // 协议端（SnowLuma）：面板上那个按钮走这里。
  // 不做自动守护（主人 2026-10-26）：点按钮 → 没在跑就拉起来 → 把 WebUI 地址回给
  // 面板，由它直接打开页面让人自己登录。GET 只回状态与地址，不动手。
  const protocol = {
    kind: 'exact',
    path: `${prefix}/protocol`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      if (!protocolSupervisor) return reply(res, 200, { ok: false, error: '协议端没有配置' })
      // WebUI 端口：协议端自己的 config/webui.json；读不到就用默认 5099。
      const webui = (() => {
        try {
          const dir = String(protocolSupervisor.dir || '')
          if (!dir) return 'http://127.0.0.1:5099'
          const raw = JSON.parse(readFileSync(join(dir, 'config', 'webui.json'), 'utf8'))
          const port = Number(raw && raw.port) || 5099
          return `http://127.0.0.1:${port}`
        } catch {
          return 'http://127.0.0.1:5099'
        }
      })()
      const protocolAlive = async () => {
        try { if (await protocolSupervisor.isRunning?.()) return true } catch {}
        try { if ((await protocolSupervisor.processCount?.()) > 0) return true } catch {}
        return false
      }
      try {
        if (req.method !== 'POST') {
          const running = await protocolAlive()
          return reply(res, 200, { ok: true, status: { ...protocolSupervisor.status(), running, alive: running }, webui })
        }
        const body = await readBody(req, 8 * 1024).catch(() => ({}))
        if (String(body.action || '') === 'stop') {
          let result
          try { result = await protocolSupervisor.stop() } catch (error) { result = { ok: false, error: String(error?.message || error) } }
          try { world.appendSecurity?.({ role: 'owner', action: 'protocol-stop', recordId: '' }) } catch {}
          const running = await protocolAlive()
          return reply(res, 200, { ok: true, status: { ...protocolSupervisor.status(), running, alive: running }, result, webui })
        }
        // 点按钮：进程已经在（含"起来了但还没登录"）就只把页面给出去；真没进程才拉。
        let result = { ok: true, alreadyRunning: true }
        try {
          if (!(await protocolAlive())) {
            result = await protocolSupervisor.launch({ force: true })
            // 只在真拉起来时留痕；已经在跑就不记（点了没干活不算动过的手）。
            try {
              world.appendSecurity?.({ role: 'owner', action: 'protocol-launch', recordId: '' })
            } catch {}
          }
        } catch (error) {
          result = { ok: false, error: String(error?.message || error) }
        }
        const runningNow = await protocolAlive()
        reply(res, 200, { ok: true, status: { ...protocolSupervisor.status(), running: runningNow, alive: runningNow }, result, webui })
      } catch (error) {
        reply(res, 500, { ok: false, error: String(error?.message || error) })
      }
    },
  }

  // 人设卡：按当前角色 id 存取，读取时一并返回角色列表便于切换。
  const fishPersona = {
    kind: 'exact',
    path: `${prefix}/fish/persona`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      const url = new URL(req.url || '/', 'http://127.0.0.1')
      if (req.method === 'GET') {
        // ?preset=<id>：取内置预设的正文（还没保存时也能先看/先填）。
        const presetId = String(url.searchParams.get('preset') || '').trim()
        if (presetId) {
          const preset = personaPreset(presetId)
          if (!preset) return reply(res, 404, { ok: false, error: '没有这个预设' })
          // 动态预设（人设只存一份）：正文取当前人设卡，不在代码里再留副本。
          const liveText = preset.dynamic ? String(personaStore?.get?.('default')?.text || '') : preset.text
          if (preset.dynamic && !liveText) {
            return reply(res, 409, { ok: false, error: '人设卡还没有内容：先在面板里写一份，或确认 default.md 存在' })
          }
          return reply(res, 200, {
            ok: true,
            presetId: preset.id,
            presetName: preset.name,
            text: liveText,
            bytes: Buffer.byteLength(liveText),
            presets: personaPresetList(),
          })
        }
        const current = fishRoles.current()
        const roleId = String(url.searchParams.get('role') || current?.id || 'default')
        const card = personaStore?.get(roleId) || null
        return reply(res, 200, {
          ok: true,
          roleId,
          current: current || null,
          text: card?.text || '',
          bytes: card?.bytes || 0,
          cards: personaStore?.list?.() || [],
          presets: personaPresetList(),
        })
      }
      if (req.method !== 'POST') return reply(res, 405, { ok: false, error: '请用 GET 或 POST' })
      try {
        const body = await readBody(req, 128 * 1024)
        const roleId = String(body.roleId || fishRoles.current().id || 'default')
        const saved = personaStore.set(roleId, body.text)
        // 人设是鱼的魂：改了哪张卡要留痕（正文不抄——卡就在设定页里）。
        try {
          world.appendSecurity?.({ role: 'owner', action: 'persona-set', recordId: roleId })
        } catch {}
        // B 站另有一份人设文件（bili-whale 的 ~/.bili-ai/persona.md）：保存后异步同步一次，
        // 失败只在 sync 内部记日志、不影响保存本身。
        try {
          void Promise.resolve(biliPersonaSync?.sync?.()).catch(() => {})
        } catch {}
        reply(res, 200, { ...saved, roleId })
      } catch (error) {
        reply(res, error.status || 400, { ok: false, error: String(error.message || error) })
      }
    },
  }

  // B 站人设同步：GET = 同步状态；POST = 把当前人设同步到 bili-whale 的 persona.md。
  // body 可空（= 同步当前人设）。只认本机。
  const biliPersona = {
    kind: 'exact',
    path: `${prefix}/bili-persona`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      if (!biliPersonaSync) return reply(res, 200, { ok: false, error: 'B 站人设同步模块不可用' })
      if (req.method !== 'POST') {
        return reply(res, 200, { ok: true, ...biliPersonaSync.status() })
      }
      const result = await biliPersonaSync.sync()
      return reply(res, result.ok ? 200 : 400, { ...result, status: biliPersonaSync.status() })
    },
  }

  // 基础设置：鱼的名字、对主人的称呼、外显角色卡。
  const fishProfile = {
    kind: 'exact',
    path: `${prefix}/fish/profile`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      if (!bridgeTokenOk(req, configStore)) return reply(res, 403, { ok: false, error: '缺少/错误的令牌（桥配置设了令牌就要求 x-bridge-token）' })
      // 主人绑定（QQ 号 + 会话）与「能选哪些会话」一起给：
      // 主人是在「鱼的设定」里改这两样的，不该为了它再跑去「鱼与世界」看只读的。
      const ownerBlock = () => {
        try { return world.ownerBinding() } catch { return null }
      }
      const sessionList = () => {
        try {
          // 换主人会话时要把所有会话都列出来：万一眼下的绑定已经失效，
          // 只列本工作区的会话就是一张空表，反而没法改回来。
          return world.sessions({ all: true })
        } catch { return [] }
      }
      if (req.method !== 'POST') {
        const cfg = configStore.getConfig()
        const ownerNow = ownerBlock()
        // GET 也要告诉界面当前是哪条回复路径，否则重启后界面只能靠猜。
        const boundSession = String(
          (ownerNow && ownerNow.session && (ownerNow.session.bridge || ownerNow.session.config)) || ''
        ).trim()
        return reply(res, 200, {
          ok: true,
          fish: cfg.fish,
          current: fishRoles.current(),
          roles: fishRoles.summary().roles,
          ownerTitle: cfg.fish?.ownerTitle || '主人',
          owner: ownerNow,
          replyMode: boundSession ? 'session' : 'api',
          // ★ 2026-12-02：下拉初值用**桥配置**（单一真源），不读插件侧旧值，免得「显示的和投递的不一样」。
          bridgeOwnerSession: (() => { try { return readOwnerSession(home).session } catch { return '' } })(),
          sessions: sessionList(),
        })
      }
      try {
        const body = await readBody(req, 32 * 1024)
        // ★ 安全同类二 B1：改主人绑定是高危写（绑错=鱼认错人），需一次确认。
        if (body.ownerQQ != null || body.ownerSession != null) {
          const guard = checkConfirm({ action: 'fish-profile', confirm: body.confirm, confirmActions: configStore.getConfig()?.security?.confirmActions })
          if (!guard.ok) return reply(res, 428, guard)
        }
        const patch = {}
        if (body.name != null) patch.name = String(body.name).trim().slice(0, 32)
        if (body.ownerTitle != null) patch.ownerTitle = String(body.ownerTitle).trim().slice(0, 16)
        if (body.persona != null) patch.persona = String(body.persona)
        const saved = configStore.saveConfig({ fish: patch })
        // 主人绑定走另一条路：真源是 QQ 桥。传了才改，没传就不碰。
        let owner = null
        // 实际采用的回复路径：'session' 投会话 / 'api' 直接调模型。界面要照着写。
        let replyMode = null
        let bridgeSync = null
        if (body.ownerQQ != null || body.ownerSession != null) {
          if (!world || typeof world.setOwner !== 'function') throw new Error('鱼的世界尚未绑定到工作区')
          // ★ 2026-12-02 修写序（工单 B）：先 setOwner —— 它才是会话存在性的权威校验，
          //   死会话会抛错 ⇒ 桥配置一个字都不动（旧写序先写桥 ⇒ 死会话把投递目标改坏，实测 17:37）。
          const prevSession = (() => { try { return String(world.ownerSession?.() || '') } catch { return '' } })()
          const applied = world.setOwner({
            privateQQ: body.ownerQQ == null ? undefined : String(body.ownerQQ).trim(),
            // ★ 传空串也是合法输入：等于「不用会话，API 直回」。所以不做真值过滤。
            targetSession: body.ownerSession == null ? undefined : String(body.ownerSession).trim(),
          })
          if (applied && applied.mode) replyMode = applied.mode
          else {
            // 兜底：老版本 setOwner 不返回 mode，就按「有没有会话」自己判。
            const bound = String(world.ownerSession?.() || '').trim()
            replyMode = bound ? 'session' : 'api'
          }
          owner = ownerBlock()
          // 会话存在性过了才写桥配置；写失败则回滚 setOwner（保持两边一致，判据2/3）。
          if (body.ownerSession != null) {
            bridgeSync = syncOwnerSession(home, String(body.ownerSession).trim())
            if (!bridgeSync.ok) {
              try { world.setOwner({ targetSession: prevSession }) } catch {}
              return reply(res, 200, { ok: false, error: '同步桥配置失败，已回滚：' + String(bridgeSync.error || '') })
            }
          }
        }
        // 改主人绑定是这台机器上最要紧的一次写入（绑错就等于鱼认错人），必须留痕。
        // 只记「改了什么」（主人QQ / 会话 / 名字 / 称呼 / 人设），不抄具体号。
        try {
          const touched = []
          if (body.ownerQQ != null) touched.push('主人QQ')
          if (body.ownerSession != null) touched.push('主人会话')
          if (body.name != null) touched.push('名字')
          if (body.ownerTitle != null) touched.push('称呼')
          if (body.persona != null) touched.push('人设')
          if (touched.length) {
            world.appendSecurity?.({ role: 'owner', action: 'profile-change', recordId: touched.join(',') })
          }
        } catch {}
        reply(res, 200, {
          ok: true,
          fish: saved.fish,
          current: fishRoles.current(),
          roles: fishRoles.summary().roles,
          owner,
          // 实际采用的回复路径。界面照它写「投会话：xxx」或「API 直回」，不许自己猜。
          replyMode,
          // 桥配置同步结果（备份路径 / 回读值），UI 可据此提示「已同步 / 需重启 DSH」。
          bridgeSync,
          // 改完把会话清单一起带回：会话 id 可能刚换过（旧会话被 DSH 清理）。
          sessions: sessionList(),
        })
      } catch (error) {
        reply(res, error.status || 400, { ok: false, error: String(error.message || error) })
      }
    },
  }

  // AstrBot 接入：设置、连通性测试、token 轮换、工具清单，以及入站消息。
  // QQ Agent 借手通道：配地址/token、试连、生成 token。只认本机。
  const qqagentConfig = {
    kind: 'exact',
    path: `${prefix}/qqagent`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      if (!qqagent) return reply(res, 500, { ok: false, error: 'QQ Agent 通道不可用' })
      if (req.method === 'GET') return reply(res, 200, qqagent.view())
      if (req.method !== 'POST') return reply(res, 405, { ok: false, error: '请用 GET 或 POST' })
      try {
        const body = await readBody(req, 16 * 1024)
        if (body.action === 'rotate-token') {
          try {
            world.appendSecurity?.({ role: 'owner', action: 'qqagent-setting', recordId: '换了 token' })
          } catch {}
          return reply(res, 200, qqagent.rotateToken())
        }
        if (body.action === 'test') {
          const health = await qqagent.health()
          const listing = health.ok ? await qqagent.tools() : { ok: false, tools: [] }
          return reply(res, health.ok ? 200 : 502, {
            ...qqagent.view(),
            health,
            tools: Array.isArray(listing.tools) ? listing.tools : [],
          })
        }
        // 保存通道设置：只记改了哪几个键，地址/token 一个字不抄。
        try {
          world.appendSecurity?.({ role: 'owner', action: 'qqagent-setting', recordId: Object.keys(body || {}).slice(0, 8).join(',') })
        } catch {}
        return reply(res, 200, qqagent.save(body || {}))
      } catch (error) {
        return reply(res, 400, { ok: false, error: String(error?.message || error) })
      }
    },
  }

  const astrbotConfig = {
    kind: 'exact',
    path: `${prefix}/astrbot`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      if (!astrbot) return reply(res, 500, { ok: false, error: 'AstrBot 模块不可用' })
      if (req.method === 'GET') return reply(res, 200, astrbot.view())
      if (req.method !== 'POST') return reply(res, 405, { ok: false, error: '请用 GET 或 POST' })
      try {
        const body = await readBody(req, 16 * 1024)
        if (body.action === 'rotate-token') {
          try {
            world.appendSecurity?.({ role: 'owner', action: 'astrbot-setting', recordId: '换了 token' })
          } catch {}
          return reply(res, 200, astrbot.rotateTokenWithSecret())
        }
        // 通道切换：astrbot / snowluma 二选一。切不过去要如实报错，不能显示切好了其实没切。
        if (body.transport) {
          try {
            world.appendSecurity?.({ role: 'owner', action: 'astrbot-setting', recordId: '通道 ' + String(body.transport) })
          } catch {}
          try {
            return reply(res, 200, astrbot.setTransport(body.transport))
          } catch (error) {
            return reply(res, 400, { ok: false, error: String(error?.message || error), ...astrbot.view() })
          }
        }
        if (body.action === 'test') {
          const health = await astrbot.health()
          return reply(res, health.ok ? 200 : 502, { ...astrbot.view(), health })
        }
        // 一键接入：没有 token 就生成 → 探测本机哪个端口有桥 → 探到就存地址并验证。
        // 返回值里的 step / next 是给界面直接显示的「现在该干什么」。
        if (body.action === 'connect') {
          if (!astrbot.view().hasToken) astrbot.rotateTokenWithSecret()
          const found = await astrbot.probe({ ports: body.ports })
          if (!found.ok) {
            // 没找到桥：不返回 token 明文。贴到没在跑的桥上没有意义，
            // 少一次明文外发就少一次泄露面。
            return reply(res, 200, {
              ...astrbot.view(),
              connect: {
                status: 'not-found',
                step: '没在本机找到桥插件',
                next: '先在 AstrBot 装「鱼世界桥」并重载插件，装好后回来再点一次。',
                tried: found.tried,
              },
            })
          }
          if (found.match === false) {
            // 探到了桥但 token 对不上：这一种必须主人动手把 token 送过去。
            // 旧的既然对不上就直接换一把新的，把新明文给出去，省得主人去猜哪把算数。
            const fresh = astrbot.rotateTokenWithSecret()
            return reply(res, 200, {
              ...astrbot.view(),
              connect: {
                status: 'token-mismatch',
                step: `在 ${found.base} 找到了桥，但 token 对不上`,
                next: '把下面这串新 token 复制进 AstrBot 的「鱼世界桥 → 配置 → token」，保存后回来再点一次。',
                base: found.base,
                token: fresh.token,
              },
            })
          }
          // 通了：地址、启用都顺手设好，QQ 通道留给主人决定。
          astrbot.save({ baseUrl: found.base, enabled: true })
          const who = found.nickname ? `${found.nickname}（${found.userId || '未知号'}）` : '已连接'
          return reply(res, 200, {
            ...astrbot.view(),
            connect: {
              status: 'connected',
              step: `已连上 ${found.base}`,
              account: who,
              hasAdapter: found.hasAdapter,
              next: found.hasAdapter
                ? '连通正常。想让大家改走 AstrBot，打开下面的「把 AstrBot 当作 QQ 通道」即可。'
                : '连通正常，但 AstrBot 里还没接入 OneBot（aiocqhttp）适配器，先在那边把 QQ 连上。',
            },
          })
        }
        if (body.action === 'tools') {
          const result = await astrbot.tools()
          return reply(res, result.ok ? 200 : 502, { ok: result.ok, error: result.error || '', tools: result.tools })
        }
        const saved = astrbot.save(body.patch || body.config || body)
        reply(res, 200, saved)
      } catch (error) {
        reply(res, 400, { ok: false, error: String(error.message || error) })
      }
    },
  }

  // AstrBot 桥把收到的 QQ 消息推进来。
  //
  // 这条路由和别的写接口不同：它不是「本机就等于可信」——能访问本机端口的进程很多，
  // 所以额外要求 bridge token。token 只在主人轮换时明文出现一次。
  // 主路径其实是轮询（见 index.js 的 AstrBot 收件箱），这条是给愿意配 webhook 的人用的。
  const astrbotInbound = {
    kind: 'exact',
    path: `${prefix}/astrbot/inbound`,
    handler: async (req, res) => {
      if (req.method !== 'POST') return reply(res, 405, { ok: false, error: '请用 POST' })
      if (!astrbot) return reply(res, 500, { ok: false, error: 'AstrBot 模块不可用' })
      const expected = astrbot.token()
      if (!expected) return reply(res, 403, { ok: false, error: '还没有配置 bridge token' })
      const provided = String(req.headers?.authorization || '').replace(/^Bearer\s+/i, '')
      if (provided !== expected) return reply(res, 403, { ok: false, error: 'token 不正确' })
      try {
        const body = await readBody(req, 512 * 1024)
        const chatKey = String(body.chatKey || '').trim()
        const message = body.message && typeof body.message === 'object' ? body.message : null
        if (!message) return reply(res, 400, { ok: false, error: '缺少 message' })
        // 复用与 QQ 桥完全相同的归一化逻辑，入站消息在两套通道下长得一样。
        const normalized = normalizeMessage(message, chatKey)
        const event = {
          id: normalized.id,
          sessionId: String(body.sessionId || ''),
          chatKey,
          text: normalized.text,
          // normalizeMessage 已经把图片段归一成 {url,file}，这里原样交出去。
          images: normalized.images,
          at: normalized.at || Date.now(),
          source: 'qq',
          via: 'astrbot',
          userId: normalized.userId,
          nickname: normalized.nickname,
          parts: normalized.parts,
        }
        bus?.emit?.('message.in', event)
        bus?.emit?.('session.update', { sessionId: event.sessionId, kind: 'message.in', at: event.at })
        // 真正投递给鱼：只有投递成功才算收到，否则桥插件会重试。
        let delivered = { ok: false, error: '投递未启用' }
        try {
          if (typeof deliverInbound === 'function') delivered = await deliverInbound(event)
        } catch (error) {
          delivered = { ok: false, error: String(error?.message || error) }
        }
        reply(res, delivered.ok ? 200 : 202, {
          ok: true,
          accepted: true,
          delivered: delivered.ok === true,
          deliveryError: delivered.ok ? '' : String(delivered.error || ''),
          id: event.id,
        })
      } catch (error) {
        reply(res, 400, { ok: false, error: String(error.message || error) })
      }
    },
  }

  // 「养鱼花费」只读卡的后端：复用 dsh-cost-meter 的进程内服务（ctx.provide('costMeter')）。
  // 服务可能不在（没装那个插件，或它是宿主加载顺序里晚到的可选项）——如实报「未安装」，
  // 不编数字、不给默认值（AGENTS §0③）。getState() 返回的 state 很大（90 天 history、
  // 余额、额度、配置），发出去之前必须裁剪（AGENTS §7）：只留当日/当月/总额的
  // 花费与调用数，外加 byProviderModel 里花钱最多的前几项。
  const cost = {
    kind: 'exact',
    path: `${prefix}/cost`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      // 两种形态都认：直接给服务对象（测试替身常用），或给取值函数（index.js 的懒探测，
      // 服务可能晚于鱼世界加载，请求那一刻再探）。
      let meter = null
      try { meter = typeof costMeter === 'function' ? costMeter() : costMeter } catch { meter = null }
      if (!meter || typeof meter.getState !== 'function') {
        // 区分「没装」和「装了但没加载」：插件在 profile 里却拿不到服务，
        // 多半是没启用或加载失败，别一律说成「未安装」（AGENTS §0③）。
        const installed = (() => {
          try {
            return existsSync(join(home, 'profiles', String(profile || ''), 'node_modules', 'dsh-cost-meter', 'package.json'))
          } catch { return false }
        })()
        return reply(res, 200, {
          ok: false,
          installed,
          error: installed
            ? 'dsh-cost-meter 已安装但没加载（在插件设置里启用它，或重启 DSH）'
            : '未安装 dsh-cost-meter，养鱼花费显示不了',
        })
      }
      let state = null
      try {
        state = await meter.getState()
      } catch (error) {
        return reply(res, 200, { ok: false, error: `dsh-cost-meter 读取失败：${String(error?.message || error)}` })
      }
      reply(res, 200, { ok: true, cost: trimCostState(state) })
    },
  }

  // 「鱼主动开口」只读卡的后端：只读 dsh-speak-up 自己的配置文件（上游经
  // ctx.provide 没有暴露服务，就直接读它的真源文件，AGENTS §2）。
  // ⚠ 绝不写这个文件——那是上游插件的地盘，鱼世界只当读者。
  // 白名单挑只读展示要用的键（开关 / 试运行 / 间隔 / 安静时段 / 命中线 / 目标会话），
  // 不整份倒出去：文件里可能混着上游以后新增的、不适合直接展示的字段。
  const speakUp = {
    kind: 'exact',
    path: `${prefix}/speak-up`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      const file = join(DSH_HOME, 'speak-up-config.json')
      if (!fileExists(file)) return reply(res, 200, { ok: false, installed: false, error: '未安装 dsh-speak-up' })
      let raw = null
      try {
        raw = JSON.parse(readFileSync(file, 'utf8'))
      } catch (error) {
        return reply(res, 200, { ok: false, installed: true, error: `speak-up 配置读不出来：${String(error?.message || error)}` })
      }
      const config = pickSpeakUpConfig(raw)
      // 目标会话失效：dsh-speak-up 的配置不会跟着 DSH 清理走，会话被回收后
      // 它还指着旧 id（表现：鱼不主动开口）。这里只标注，绝不改上游的文件。
      const staleTargets = []
      const targets = Array.isArray(config['目标会话']) ? config['目标会话'] : []
      for (const id of targets) {
        let alive = null
        try { alive = world?.isSessionAlive?.(id) } catch { alive = null }
        if (alive === false) staleTargets.push(String(id))
      }
      reply(res, 200, { ok: true, installed: true, config, staleTargets })
    },
  }

  // 「鱼的风格」只读卡的后端：dsh-fish-tone 自己管说话风格（prompt 段 fish-tone:voice +
  // fish_tone / fish_judge 工具），鱼世界只把「现在哪一档」读出来，不写它的配置。
  // 服务可能没装：如实报「未安装」，不画默认值冒充读到了（AGENTS §0③）。
  const tone = {
    kind: 'exact',
    path: `${prefix}/tone`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      let status = null
      try {
        // 两种形态都认：直接给服务对象（index.js），或给取值函数（测试替身）。
        const service = typeof fishTone === 'function' ? fishTone() : fishTone
        status = service && typeof service.status === 'function' ? service.status() : null
      } catch (error) {
        return reply(res, 200, { ok: false, installed: true, error: `dsh-fish-tone 状态读取失败：${String(error?.message || error)}` })
      }
      if (!status || typeof status !== 'object') {
        return reply(res, 200, { ok: false, installed: false, error: '未安装 dsh-fish-tone' })
      }
      reply(res, 200, status)
    },
  }

  // 微信：dsh-wechat-plugin 的只读状态（插件 / 地址 / 状态接口 / 通道 / 账号）。
  // 这里只读：不调它的 POST /toggle 或 /login/*、不写任何文件、不回显 token 或账号明文。
  // 面板的微信卡读的是 /platforms 里的 account（那份是缓存的快照），这条路由给
  // 手工排查用，也能让将来的面板卡片直接拿一份最新的。
  const wechatRoute = {
    kind: 'exact',
    path: `${prefix}/wechat`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      if (!wechatPlugin || typeof wechatPlugin.status !== 'function') {
        return reply(res, 200, { ok: false, installed: false, route: '/.dsh-wechat-plugin/status', error: '微信状态服务未接上' })
      }
      reply(res, 200, await wechatPlugin.status())
    },
  }

  // 引导状态（L4，2026-11-30 主人拍板：桌面/插件共用世界根那一份）。
  // 落点 `<世界根>/ui_state.json`；只放行两把引导键（fw.setup.hidden / fw.setup.collapsed）。
  const uiStateRoute = {
    kind: 'exact',
    path: `${prefix}/ui_state`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      let root = ''
      try { root = storage.root() } catch { root = '' }
      const file = uiStatePath(root || WORLD_ROOT_DEFAULT)
      if (req.method === 'GET') return reply(res, 200, { ok: true, path: file, ...readUiState(file) })
      if (req.method !== 'POST') return reply(res, 405, { ok: false, error: '请用 GET / POST' })
      try {
        const body = await readBody(req, 16 * 1024)
        return reply(res, 200, writeUiStateKey(file, String(body.key || ''), String(body.value ?? '')))
      } catch (error) {
        return reply(res, 400, { ok: false, verified: false, error: String(error?.message || error) })
      }
    },
  }

  // ★ A14（判据6）：面板「工具」页取数口——返回与 fish_world action=tools 同一份清单（数量+状态一致）。
  const worldTools = {
    kind: 'exact',
    path: `${prefix}/tools`,
    handler: async (req, res) => {
      if (!isLoopback(req)) return reply(res, 403, { ok: false, error: '只允许本机调用' })
      if (req.method !== 'GET') return reply(res, 405, { ok: false, error: '请用 GET' })
      if (!toolCatalog) return reply(res, 200, { ok: true, items: [], error: '工具目录没接上' })
      let r
      try { r = toolCatalog.list() } catch (e) { return reply(res, 200, { ok: true, items: [], error: '工具目录读取失败：' + String(e?.message || e) }) }
      return reply(res, 200, r)
    },
  }

  const routes = [uiStateRoute, fishworldMemeCapture, fishworldMemeStatus, state, capabilities, extensions, hub, memoryHub, memoryDigestRoute, hubToggle, hubTools, hubRelink, hubDeclare, memoryMerge, actions, persona, health, env, reload, toggle, send, config, extensionDetail, extensionSettings, marketLinks, marketInstall, stickerList, stickerImage, stickerCollect, stickerCollectBatch, stickerSend, stickerUpdate, stickerRemove, stickerLimit, stickerOrganize, stickerOrganizeAll, stickerBatch, stickerSync, bridgeGuard, stickerVisionConfig, stickerDir, linkList, linkCollect, linkUpdate, linkRemove, worldStatus, qzoneStatus, qzoneMsgList, qqProfile, qzoneAct, worldRelations, worldDiary, worldDiaryComment, worldDiaryReview, worldWishes, worldStickerWishes, stickerWishImage, worldGrowth, worldSlots, worldPlatforms, qqChatRoute, qqUndelivered, chatApiRoute, chatSuggest, worldWenyan, worldActivity, worldRecords, worldPersonRecords, worldTickets, worldTools, worldKnowledge, qqagentConfig, storageInfo, doctorStorage, fsRoots, fsList, depsInstall, doctorDependency, doctorUpdate, sessionUsage, sessionArchive, protocol, fishProfile, fishPersona, biliPersona, fishRolesRoute, fishPortrait, portraitUpload, portraitRemove, moodImage, roleImage, worldState, astrbotConfig, astrbotInbound, cost, speakUp, tone, wechatRoute, memoryActionRoute, galleryFile, fishworldQQStatus, fishworldQQState, fishworldQQConfig, fishworldQQField, fishworldQQRecv, fishworldQQForward, fishworldBiliConfig, fishworldBiliField, fishworldModelConfig, fishworldChat, fishworldDiaryComment, fishworldDiaryDates, fishworldDiaryDay, fishworldDiaryApprove, fishworldWishApprove, fishworldGrowthRevise, fishworldGrowthRetract, fishworldGalleryRemove, fishworldKbSearch, fishworldFeedback, fishworldQqInbox, fishworldNotes, fishworldNotesSave, fishworldNotesDelete, fishworldNotesMove, fishworldSnapshot, fishworldKbUpdate, fromBridge]

  // 每条路由都过一道兜底：handler 里任何没接住的异常（最常见的是世界还没绑定工作区，
  // world.* 一律先 requireReady() 抛错）原本会一路冒到宿主，被包成一句干巴巴的
  // 「HTTP 400」——真实原因丢掉，主人只看到「读取失败：HTTP 400」，只能猜。
  // 放在这里而不是每条 handler 里写 try：以后新加的路由自动也有，不会漏。
  return routes.map((route) => ({
    ...route,
    // 具名函数：测试可以据此确认每条路由真的过了这层包装（匿名箭头函数看不出来）。
    handler: async function guardedRoute(req, res) {
      try {
        return await route.handler(req, res)
      } catch (error) {
        // 已经写出响应头就不能再写第二次（会变成更难查的 write-after-end）
        if (res.headersSent) {
          try { res.end() } catch {}
          return
        }
        const status = Number(error?.status) || 500
        reply(res, status, { ok: false, error: String(error?.message || error || '未知错误') })
      }
    },
  }))
}
