// 鱼在群聊和好友私聊里聊天：按「鱼的关系」授权的目标轮询消息，投进各自的 DSH 会话。
//
// 为什么需要这一层：dsh-qq-bridge 只盯「一个目标会话 + 一个私聊号 + 一个群号」，
// 所以鱼此前只能在私聊里说话。要多群多好友聊天，就得多读几个会话的历史、
// 各投各的房间。读取用现成的 qq.recent()，目标与房间用现成的 world.chatTargets()
// （来源就是「鱼的关系」），游标用关系条目上本来就有的 cursorAt——不新增配置文件。
//
// 边界（与插件整体的默认拒绝风格一致）：
//  · 只读关系表里启用、且没被拉黑的目标；
//  · 首次碰到某个目标只推进游标、不回历史消息，否则一开功能就把旧消息全回一遍；
//  · 群里默认「被 @」才算找她（可在面板改档），其余只旁听留存；
//  · 回复只发给自己收进来的会话，桥盯着的那个会话仍由桥发，绝不重发。
//
// 攒批（思路取自 reply-pacing，但落点在我们自己的收信层，不必改宿主）：
//  同一个人连发三条，是「一件事的三段」，不是三次提问。原来的逐条 deliver 会把它们
//  变成三轮回答，表现出来就像她在抢话、还打断人。所以按**会话**攒桶（按人分桶会出现
//  「甲一句乙一句 → 两个桶 → 还是两轮」），等他安静一会儿再整批投一次，并且只回最后
//  说话的那个人。
//
// 攒批带来的新风险要一起管住，否则等于换个方式丢消息：
//  · 桶里还等着的消息，游标不能先越过它——这时崩溃/重载话就没了；
//  · 所以游标只推到「连续的已处理前缀」，投递失败时桶保留、下一轮重试；
//  · 重试有上限（MAX_ATTEMPTS），放弃时如实记一笔留存与 lastError，绝不静默丢弃；
//  · 按消息 key 去重，重读同一条不会重复留档、也不会重复回话。
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { shouldArchive, archiveLongText, buildBrief, writeChunks } from './long-input.mjs'
import { join } from 'node:path'
import { BRIDGE_CONFIG } from './paths.mjs'
import { describeWatchOutcome } from './group-video.mjs'
import { needsSummary, noteExchange, personBrief, saveSummary, summaryMaterial } from './person-memory.mjs'
import { looksLikeToolMarkup, oneLine, splitBubbles, stripLeakedPlanner, fenceText } from './util.mjs'
import { recall } from './memory-hub.mjs'
import { formatMemoryBrief, memoryHint } from './memory-brief.mjs'
import { addCandidate } from './meme-store.mjs'
import { isAllowedChat } from './chat-allow.mjs'
import { wrapExternal } from './external-content.mjs'
import { extractQuote, extractCandidate } from './meme-capture.mjs'
// 双阶连携：把「他后来又补的几句」认领成补充，而不是当新问题。
// 纯函数，不改攒批语义（见 lib/link-batch.mjs 头部说明）。
import { splitSupplements, supplementNotice } from './link-batch.mjs'
import { checkOutboundText, defaultBlockedFile, loadBlocked } from './meme-gate.mjs'
import { looksLikeBagu, shortestClause } from './bagu.mjs'
// ★ 2026-11-21 主人要求「禁止评论员模式」：评论式开场 / 自我诊断的兜底过滤。
//   清单只在 ai-echo-filter.mjs（纯代码），不进任何 prompt。
import { detectAiEcho, stripCommentary } from './ai-echo-filter.mjs'
// ★★ 2026-11-21 主人要求「从知道到做到」：执行层。
//   模型能复述规则 ≠ 生成时会执行。所以要在输出链上真拦 + 真给替代。
import { judgeReply, pickMinimalReaction } from './execution-gate.mjs'
import { sceneLine } from './scene-guess.mjs'
import { researchGuideline } from './web-research.mjs'
// ★ 2026-11-22 主人要求「上线先看一遍」：离线摘要（判定窗口 / 只读拉取 / 排回复计划）。
//   这一层只做兜底与调度；摘要正文 ≤120 字，只挂第一条投递，用完即弃。
import { createOfflineDigest } from './offline-digest.mjs'
// ★★ 2026-11-22 主人方案 P3：QQ 语音转写 —— 没译文的语音条交给视觉管线转成文字。
//   开关读桥的「语音转写」（默认关，一个字都不加）；转不出来把原因摆出来，不静默。
import { createVoiceTranscriber, failureNote, transcriptLine } from './vision-voice.mjs'
// 视觉管线按世界根取实例（同一个根拿到同一个，缓存才共享）；没绑工作区返回 null。
import { getVisionWire } from './vision-wire.mjs'
import { checkText as checkTextNearSticker, noteIncoming as noteStickerIncoming, noteSend as noteStickerTurn } from './sticker-guard.mjs'
import { memeHintFor } from './meme-hint.mjs'
import { createSlotStore } from './slots.mjs'
import { noteHit, noteNegative, retrieveAsync as retrieveSlots } from './slot-retrieve.mjs'
import { resolveSlotEncoder } from './slot-encoder.mjs'
import { createLocalRunner } from './local-model.mjs'
import { SCOPE_HINTS_FILE, SUMMARY_CACHE_FILE, lazySummary, readSummaryCache, resolveCoref, summaryKey, tagTopics, writeScopeHint } from './memory-ingest.mjs'
import { recallShape, rememberHumanLine } from './human-speech.mjs'

const MAX_TEXT = 400
const MAX_BATCH_CHARS = 3000
// 一个桶最多攒多少条：对方一直刷屏时也要有个上限，超了就丢最旧的并如实报错。
// 80（而非 40）：新机制下，会话忙的时候桶会一直攒着不投递，刷屏几分钟就可能到 40；
// 放宽到 80 减少「因忙碌被迫丢旧消息」的频率，真到了再如实记一笔留存。
const MAX_BATCH_MESSAGES = 100
const PENDING_MAX_MS = 24 * 60 * 60 * 1000
// 每条消息最多连续失败多少次只用于告警；不丢弃（主人 2026-11-15：投递失败必须进 pending）。
const MAX_ATTEMPTS = 30
// 每个会话记住多少条「已处理」的消息，防止重读导致重复留档。
const MAX_REMEMBERED = 300
// 群聊只负责聊天：群里接话不该变成工具动作。这条随每条群消息一起投进上下文。
//
// ★★ 2026-11-21 重构（主人要求）：**每轮上下文只放「现场」，不放「方法」**。
//
//   原来这段 250+ 字，里面有「不要把你判断写进消息里」这种元指令，
//   还点名了被拉黑的句式（「这条我记下了」「这条我认」…），
//   以及「回复要快」「不要长篇分析」这类写作规约。
//
//   后果：她每轮都在自我检查 —— 于是说出「对，我在先总结再挑一句」：
//   那不是接话，是被规约训练出来的自我监控。
//
//   现在只留**事实性信息**（谁在说、看得到什么、看不到怎么查）。
//   「怎么说」属于人设卡和执行层（代码），不属于每轮现场。
//
//   ★ 那三条被拉黑的句子现在由**执行层**拦（lib/execution-gate.mjs），
//     不在这里点名 —— 点名等于每轮提醒她一次，越提越容易撞。
const GROUP_CHAT_HINT = '〔群里在聊。你看得到最近这些，更早的可以查。不知道就说不知道。〕'

/** 去控制字符、掐首尾空白，再按调用方给的上限截断：聊天 400 字，卡片正文单独给更宽的值。 */
function cleanText(value, limit) {
  return String(value == null ? '' : value).replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, ' ').trim().slice(0, limit)
}

function safeText(value) {
  return cleanText(value, MAX_TEXT)
}

function cleanId(value) {
  return String(value == null ? '' : value).replace(/\D/g, '')
}

/** 鱼的世界工作区根（群友记忆落在它下面）；没绑定时返回空串，调用方据此跳过。 */
function worldRootOf(world) {
  try {
    return String(world?.status?.().worldPath || '')
  } catch {
    return ''
  }
}

// 收到一条文字消息时顺手做语录 / 梗候选落库（pending）。
// 主人 2026-11-17 的纠正：识别到语录 → 写库 这条链以前在 DSH 途径上完全不存在，
// 于是转发来的段子只在聊天里被点评了几句，知识库 mtime 停在 10-28 没动过。
// 这里接到消息就落，不分私聊还是群：重复的去重、拒绝过的跳过、失败静默不影响投递。
function kbFileOf(world) {
  const root = worldRootOf(world)
  if (!root) return null
  const file = join(root, '鱼的记忆', '知识库.json')
  return file
}

function captureMeme(text, who, uid, world, logger) {
  try {
    const file = kbFileOf(world)
    if (!file || !existsSync(file)) return
    const plain = String(text || '').trim()
    if (!plain) return
    // 先认语录（长文本/引用体/段子）；短梗只认「引号里的词」和已知梗句式。
    // 不走 extractCandidate 的「整句短词」那条：否则群里每句 12 字以内的话都会被当成梗入库。
    let candidate = extractQuote({ text: plain })
    if (!candidate) {
      const meme = extractCandidate(plain)
      if (meme && meme.why !== '整句就是一个短词') candidate = meme
    }
    if (!candidate) return
    const hit = findDuplicateItems(file, candidate.name)
    if (hit && (hit.status || '') === 'rejected') return
    const stamp = new Date()
    const when = `${stamp.getMonth() + 1}-${String(stamp.getDate()).padStart(2, '0')} ${String(stamp.getHours()).padStart(2, '0')}:${String(stamp.getMinutes()).padStart(2, '0')}`
    const source = who ? `${who} · ${when}：${plain}` : `${when}：${plain}`
    const out = addCandidate({ file, candidate, source })
    if (out.ok) logger?.debug?.('[meme] 候选 ' + out.action + ' ' + out.name)
  } catch (error) {
    logger?.debug?.('[meme] 识别失败：' + String(error?.message || error))
  }
}

// 轻量去重：读 KB 看 name/alias 是否命中，避免同一条反复落。
function findDuplicateItems(file, name) {
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
    const items = Array.isArray(raw.items) ? raw.items : []
    const key = String(name || '').trim().toLowerCase()
    if (!key) return null
    for (const it of items) {
      if (it && typeof it === 'object') {
        const names = [it.name, ...(Array.isArray(it.aliases) ? it.aliases : [])]
          .map((x) => String(x || '').trim().toLowerCase())
          .filter(Boolean)
        if (names.includes(key)) return it
      }
    }
  } catch {}
  return null
}

/**
 * 一条消息看着像没说完：收在省略号 / 破折号 / 逗号 / 顿号 / 波浪号上，句尾是语气词，
 * 或短到不像一句完整话。判定保守：宁可多等一秒，也不打断人（与 reply-pacing 同口径）。
 */
export function looksUnfinished(text) {
  const s = String(text || '').trim()
  if (!s) return false
  if (/(…|\.\.\.|——|—|~|，|、|,)$/.test(s)) return true
  if (/[啊呀呢吧嘛哦嗯]$/.test(s)) return true
  return s.replace(/\s/g, '').length < 12
}

/** 数值配置：0 是合法值（意思是「不等 / 不额外等」），所以不能写 `Number(x) || 默认`。 */
function numOr(value, fallback) {
  const n = Number(value)
  return Number.isFinite(n) ? Math.max(0, n) : fallback
}

/**
 * 插话窗口（2026-12-05 · 主人）：对方连着刷了很多条、我们又等了一会儿 → 不等安静先投一次，
 * 让她在对方连发的中间插一句。条数够 + 等得够才触发，不会变成一句一回。
 * seconds 或 minMessages 任一为 0 = 关闭（退回「只等安静 / 最长等待」）。
 * @param {{messages?: unknown[], firstAt?: number}} batch
 * @param {{batchInterjectSec?: number, batchInterjectMinMessages?: number}} settings
 * @param {number} at
 */
export function shouldInterjectFlush(batch, settings = {}, at = Date.now()) {
  const seconds = numOr(settings.batchInterjectSec, 0)
  const minMessages = numOr(settings.batchInterjectMinMessages, 0)
  if (seconds <= 0 || minMessages <= 0) return false
  const count = Array.isArray(batch?.messages) ? batch.messages.length : 0
  if (count < minMessages) return false
  return at - Number(batch?.firstAt || 0) >= seconds * 1000
}

/**
 * 只认白名单会话：不在名单里的群/人，连"收到"都不算 —— 不回戳、不记账、不投递。
 * 协议端本身连着账号里的所有群，它的通知推送也是全量的；过滤必须在这里做，
 * 不能指望上游只推我们想要的。
 */
export function eventAllowed(chatKey, allowedKeys) {
  const key = String(chatKey || '')
  if (!key) return false
  const set = allowedKeys instanceof Set ? allowedKeys : new Set(Array.isArray(allowedKeys) ? allowedKeys : [])
  return set.has(key)
}

/**
 * ★ 2026-12-07：出站不许 @ 自己（`@自己的号` / `[CQ:at,qq=自己]`）。
 *
 * 真机事故：她在群里 `@哦鲸鲸不是欧金金 这条艾特你了，你该回` —— @ 的是她自己的号。
 * 入站判定里「被点名 ⇒ 必回」，于是她能靠自 @ 把自己判成被点名，等于绕开群档位、
 * 自问自答刷屏（主人原话「自我分裂？」）。这里把自 @ 段剥掉；剥完没字就整条不发。
 *
 * @param {string} text
 * @param {string} selfId 她自己的 QQ 号
 * @returns {string} 剥掉自 @ 之后的正文（可能为空串）
 */
export function stripSelfMention(text, selfId) {
  const raw = String(text || '')
  const id = String(selfId || '').trim()
  if (!raw || !id) return raw
  const esc = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const out = raw
    .replace(new RegExp('\\[CQ:at,qq=' + esc + '(?:,[^\\]]*)?\\]', 'g'), '')
    .replace(new RegExp('@' + esc + '(?!\\d)', 'g'), '')
  return out.replace(/[ \t]{2,}/g, ' ').replace(/^[\s，,、：:！!？?]+/, '').trim()
}
export function createQQInbox({ qq, platforms, world, activity, logger, deliver, now = () => Date.now(), videoFrames, groupVideo, wardrobeWrite, isBusy, sessionIssue, onReplySent, requestRewrite, digestStateFile, undeliveredItems, getConfig } = {}) {
  let running = false
  let lastError = ''
  let lastTickAt = 0
  // 本轮收进来的消息属于哪个房间，回复时按这张表发回去。
  const boundSessions = new Map()
  // 攒批中的桶：key = chatKey，value = { target, messages, firstAt, lastAt, lastSpeaker }
  const batches = new Map()
  // 刚投出去、还没等到她回话的那一段：她的回话到了才写进群友记忆。
  // 「她没回」= 没跟她聊过，不该记；所以这里只暂存，不留档。
  const 等回话 = new Map()
  // 最近一个聊过的房间里，对方说的最后一句。提示词那段「你记得的事」拿它当线索去召回，
  // 与 dsh-fish-memory 自己的思路一致：记忆是跟着话题被想起来的，不是不分场合全倒出来。
  let lastThoughtOn = ''
  // 这句是哪个房间说的：记忆注入要按「在场者」筛，光有话题不够。
  let lastThoughtChat = ''
  // chatKey → Set(已处理的消息 key)：旁听 / 被拉黑 / 鱼自己说的 / 已投成功的都算处理过。
  const handled = new Map()
  // chatKey → Map(消息 key → 已尝试次数)：投递失败时用来决定还要不要重试。
  const attempts = new Map()

  function cfg() {
    try {
      return platforms.platform('qq') || {}
    } catch {
      return {}
    }
  }

  /**
   * 消息的稳定标识：优先用协议端的 id，没有就用「时间 + 谁 + 内容」凑一个。
   * 有 id 却没有去重，等于默认丢弃；两者都没有才可能重复，所以宁可凑。
   */
  function messageKey(message) {
    const id = String(message.id == null ? '' : message.id).trim()
    if (id) return `#${id}`
    return `t${Number(message.at) || 0}|u${cleanId(message.userId)}|${safeText(message.text).slice(0, 60)}`
  }

  function keySet(chatKey) {
    let set = handled.get(chatKey)
    if (!set) {
      set = new Set()
      handled.set(chatKey, set)
    }
    return set
  }

  function remember(chatKey, key) {
    const set = keySet(chatKey)
    set.add(key)
    if (set.size > MAX_REMEMBERED) {
      // Set 按插入顺序迭代：丢掉最早记住的那些即可。
      let drop = set.size - MAX_REMEMBERED
      for (const old of set) {
        set.delete(old)
        if (--drop <= 0) break
      }
    }
  }

  /** 这条消息投递失败过几次了；只告警，不丢弃。 */
  function noteFailure(chatKey, key, reason) {
    let map = attempts.get(chatKey)
    if (!map) {
      map = new Map()
      attempts.set(chatKey, map)
    }
    const count = (map.get(key) || 0) + 1
    map.set(key, count)
    if (count >= MAX_ATTEMPTS) {
      lastError = `${chatKey} 连续 ${count} 次投递失败，消息留在待补队列${reason ? '：' + reason : ''}`
      try { logger?.warn?.(`fish-world: ${lastError}`) } catch {}
    }
    return false
  }

  /** 群消息里有没有 @ 到鱼自己。用归一化后的段判断，不猜协议端字段。 */
  function mentionsMe(message, selfId) {
    if (!selfId) return false
    return (message.parts || []).some((part) => part && part.kind === 'at' && cleanId(part.id) === cleanId(selfId))
  }

  // 群里怎么算「在说她」：叫到名字、@ 她、或者提到这几个称呼。
  // 单字「鱼」太泛，容易把整场对话都算进来，所以不放。
  const SELF_WORDS = ['小鲸鱼', '鲸鱼娘', '蓝鲸娘', '大肥鱼', '肥鱼', '鲸']

  function namesMe(message) {
    const text = safeText(message.text)
    if (!text) return false
    return SELF_WORDS.some((word) => text.includes(word))
  }

  // 「群里怎么开口」五档：shy 社恐 → frenzy 狂热。
  // 数值 = 没叫她时，群里再来几条可以接一句；0 = 一句都不接。
  // 被 @ 或叫到名字在任何档位都算找她，不看计数。
  const GROUP_TIERS = { shy: 0, quiet: 6, normal: 3, active: 2, frenzy: 1 }
  // 旧三档的值还会出现在已有配置里：打回默认等于把主人的选择偷偷改掉，所以照样认。
  const GROUP_LEGACY = { mention: 'shy', always: 'normal', never: 'shy' }
  // 每个群各记「没叫她的消息数到第几条」。只在真正处理这一轮时推进。
  const groupChatter = new Map()
  // ★ 2026-12-07（工单-QQ收投abort要重试）：每个目标「连续读取失败」计数。读 QQ 被 abort
  //   时游标不推进（下面 continue，下一跳重读同一条），但要记连续次数、留 activity、到 3 次在 lastError 报红。
  const readFails = new Map()
  // ★ 2026-12-07：她刚在这个群说过话 ⇒ 记一笔。之后一小段时间内群里有人接着聊，
  //   算「同一个话题还没结束」，直接接话，不再等攒够 N 条（否则回完清零 = 话题断了）。
  const lastSpokeAt = new Map()
  const THREAD_MS = 120 * 1000

  /** 换了档位就把这个群的旧计数清掉：不然旧档位攒的进度会把新档位第一句吞掉。 */
  function resetGroupChatter(chatKey) {
    const key = String(chatKey || '')
    if (!key) groupChatter.clear()
    else groupChatter.delete(key)
  }

  function groupMode(value) {
    const raw = String(value == null ? '' : value)
    if (Object.prototype.hasOwnProperty.call(GROUP_TIERS, raw)) return raw
    return GROUP_LEGACY[raw] || 'shy'
  }

    /** 这条消息要不要开口回。群聊按主人选的档位决定，私聊一律算找她。 */
  function shouldReply(message, target, selfId) {
    if (target.kind !== 'group') return true
    if (mentionsMe(message, selfId) || namesMe(message)) return true
    // 这个群有自己的档位就用它；没有（空）才跟随全局。
    const mode = groupMode(target && target.mode ? target.mode : cfg().groupReplyMode)
    const every = GROUP_TIERS[mode]
    const key = String(target.chatKey || '')
    // ★ 2026-12-07（Lead 复核修）：**社恐档先拦**。
    //   「话题续接」那条（她刚说过话 ⇒ 两分钟内谁接话都回）原来排在档位判断**前面**，
    //   于是 shy(=0，没点名一句都不回) 被它整个绕过 —— 真机 15:10 主人只发了个 👍（没 @），
    //   她照样回了一句。shy 的语义是「只认点名」，续接是给 quiet/normal/active/frenzy 用的。
    if (!every) return false
    const spoke = lastSpokeAt.get(key) || 0
    if (spoke && now() - spoke <= THREAD_MS) {
      groupChatter.delete(key)
      return true
    }
    const count = (groupChatter.get(key) || 0) + 1
    if (count >= every) {
      groupChatter.delete(key)
      return true
    }
    groupChatter.set(key, count)
    return false
  }

  // actor 记准：主人的消息记 owner，别人的记 other。以前一律记 other，
  // 于是「和主人的互动」在留存里根本算不出来（全是「别人」）。
  function logActivity(kind, text, actor) {
    if (!activity) return
    const who = actor === 'fish' ? 'fish' : actor === 'owner' ? 'owner' : actor === 'other' ? 'other' : (kind === 'send' ? 'fish' : 'other')
    try { activity.append({ platform: 'qq', kind, actor: who, text }) } catch {}
  }

  /**
   * 记一次「执行层拦下」（2026-11-21 主人要求四·度量）。
   *
   * 为什么要单独记：主人要求「每次纠正后，统计接下来 20 轮内同类问题复现次数；
   * 复现 ≥2 次 → 说明执行层或提示词没生效，面板标红并提示」。
   *
   * 所以要把「纠正」和「命中」两类事件都落下来，才能算复现。
   * 这里写的是**命中**；纠正由 corrections.mjs 那边写。
   *
   * ★ 文件用追加写（一行一个 json），面板读它算窗口。
   *   不进任何 prompt。
   */
  function noteGateHit(chatKey, gate) {
    try {
      const root = typeof worldRootOf === 'function' ? worldRootOf(world) : ''
      if (!root) return
      const dir = join(root, '鱼的成长', '执行层事件')
      mkdirSync(dir, { recursive: true })
      const day = new Date(now()).toISOString().slice(0, 10)
      appendFileSync(join(dir, day + '.jsonl'), JSON.stringify({
        at: now(),
        kind: 'hit',
        gate: String(gate || ''),
        chatKey: String(chatKey || '')
      }) + '\n', 'utf8')
    } catch {}
  }

  /** 这条消息是不是主人发的（私聊 + 关系等级为 owner）。 */
  function actorOf(qq号) {
    const id = String(qq号 || '')
    return id && 关系等级(id) === 'owner' ? 'owner' : 'other'
  }

  // ★ 离线摘要（2026-11-22 主人要求）：
  //   ★ stateFile 必须显式注入（string 或 () => string）才启用 ——
  //     没注入时 getDigest() 返回 null，摘要层完全不激活：
  //     ① 既有测试不传就零影响；② 防止测试把真实"上次处理时间"刷新掉
  //     （那会让真机下次启动算不出离线窗口）。
  //   digestRan 每进程只跑一次 —— 「一次上线看一眼」，不是每轮都看。
  let digest = null
  let digestRan = false
  function getDigest() {
    if (digest) return digest
    const raw = typeof digestStateFile === 'function' ? digestStateFile() : digestStateFile
    const stateFile = String(raw || '').trim()
    if (!stateFile) return null
    digest = createOfflineDigest({
      stateFile,
      recent: (chatKey, limit) => qq.recent(chatKey, limit),
      whitelist: () => { try { return world.chatWhitelist() || [] } catch { return [] } },
      now,
      log: (text) => logActivity('offline-digest', text),
      stagedKeys: (chatKey) => stagedKeys(chatKey).size > 0,
      queueItems: typeof undeliveredItems === 'function' ? undeliveredItems : undefined,
      keyOf: messageKey,
    })
    return digest
  }

  function stagedKeys(chatKey) {
    const batch = batches.get(chatKey)
    return new Set((batch ? batch.messages : []).map(messageKey))
  }

  /**
   * 「此刻群里的现场」：把刚在聊的几句别人的发言当背景摆出来。
   *
   * 为什么需要：原来的投递只把「@ 她的那句」送进会话，她看不到前一句在聊什么，
   * 于是答得驴唇不对马嘴。数据本来就在 qq.recent() 里，不必另外抓。
   *
   * 只取别人的发言（不含她自己、不含这一批里的消息），按消息时间取最近 N 条。
   * 刻意不按「本机时间 - 10 分钟」筛：协议端的消息时间是另一个时钟，两边差几秒
   * 就会把现场全筛没（本项目吃过一次这种静默失效的亏）。recent() 本身已经只返回
   * 最近 historyLimit 条，用它当窗口就够了。
   */
  function buildContext(messages, excludeKeys, selfId, chat, kind) {
    // 私聊可以给得更宽：主人 2026-10-28 要「私聊每次看一百条上下文」。
    // 群聊仍然只给 liveContextCount（人一多，塞太多旧话反而是噪声）。
    const count = kind === 'private'
      ? numOr(chat.privateContextCount, numOr(chat.liveContextCount, 5))
      : numOr(chat.liveContextCount, 5)
    if (!count) return []
    return messages
      .slice()
      .sort((a, b) => (Number(a.at) || 0) - (Number(b.at) || 0))
      .filter((message) => {
        if (excludeKeys.has(messageKey(message))) return false
        if (selfId && cleanId(message.userId) === cleanId(selfId)) return false
        if (qq.isMuted?.(message.userId)) return false
        return true
      })
      .slice(-count)
      .map((message) => {
        const who = safeText(message.nickname) || String(message.userId || '某人')
        const what = safeText(message.text) || describeParts(message.parts) || '（图片/非文字）'
        return `${who}：${what}`
      })
  }

  /** 非文字段的人话描述：类型为准，卡片抽到标题就把标题带上（否则「卡片」两个字读了等于没读）。 */
  function describeParts(parts) {
    const labels = { image: '图片', face: '表情', mface: '表情包', record: '语音', video: '视频', file: '文件', json: '卡片', xml: '卡片', markdown: '卡片', forward: '聊天记录' }
    const names = []
    for (const part of Array.isArray(parts) ? parts : []) {
      const kind = part && part.kind
      const titled = part && part.title && (kind === 'json' || kind === 'xml' || kind === 'markdown')
      const label = titled ? `卡片:${String(part.title).slice(0, 60)}` : labels[kind]
      if (label && !names.includes(label)) names.push(label)
    }
    return names.length ? `[${names.join('][')}]` : ''
  }

  function pushBatch(target, message, context) {
    const key = target.chatKey
    // 安静窗口按「我们观察到这条的时间」算，不按消息自带的 at：
    // 对端时钟可能比本机慢（at 远在过去 → 立刻误判成「早该回了」）也可能快（永远差负数）。
    const at = now()
    const existing = batches.get(key)
    if (existing) {
      existing.messages.push(message)
      // 本轮的 fresh 已按消息时间升序排过，所以最后推进来的就是最后说话的人。
      existing.lastAt = at
      existing.lastSpeaker = message
      // 现场跟着刷新：等得越久，背景越应该是「最近」的那几句。
      if (context) existing.context = context
      if (existing.messages.length >= MAX_BATCH_MESSAGES) {
        lastError = `${key} 已有 ${existing.messages.length} 条待补消息，请检查绑定会话`
        try { logger?.warn?.(`fish-world: ${lastError}`) } catch {}
        logActivity('pending', lastError)
      }
      return
    }
    batches.set(key, { target, messages: [message], firstAt: at, lastAt: at, lastSpeaker: message, context: context || [] })
  }

  /** 把一桶消息合成一次投递：同一个人连着说的几句 = 一件事的几段。 */
  /**
   * 视频：抽成一张胶片条塞进 images —— 投递层本来就把 images 渲染成「[图片] <本地路径>」，
   * 模型的 read_image 直接能打开，不需要另造一条附件管线。
   * 抽帧失败只少一张图，不影响这条消息本身。
   */
  async function 补视频帧(message, chat) {
    const videos = Array.isArray(message.videos) ? message.videos : []
    if (!videos.length) return message
    if (chat.videoFrames !== true) {
      return { ...message, text: String(message.text || '') + '\n〔这条是视频；抽帧没开，看不到画面〕' }
    }
    if (!videoFrames || typeof videoFrames.fromUrl !== 'function') return message
    const images = [...(Array.isArray(message.images) ? message.images : [])]
    const 备注 = []
    for (const video of videos) {
      const made = await videoFrames.fromUrl(video).catch((error) => ({ ok: false, error: String((error && error.message) || error) }))
      if (made && made.ok) {
        images.push({ file: made.path })
        备注.push(made.cached ? '〔视频帧已抽过〕' : '〔视频 ' + Number(made.durationSec || 0).toFixed(1) + 's，抽了 ' + (made.frames || 0) + ' 帧〕')
      } else {
        备注.push('〔视频没抽成：' + String((made && made.error) || '未知原因') + '〕')
      }
    }
    const text = [String(message.text || ''), ...备注].filter(Boolean).join('\n')
    return { ...message, text, images }
  }

  /**
   * 群聊里的 B 站链接：点名场景才取帧，把「画面 + 时间轴」摆进上下文。
   *
   * ══ 为什么在这儿做，而不是给模型一个工具 ══
   * 群聊走 chat-api 直连，请求体**没有 tools 字段**（见 lib/chat-api.mjs 的 body 构造）——
   * 群里她结构上不可能调 action=video。给群聊投会话能解决，但那会推翻两档原则。
   * 所以取帧在插件侧做，**工具不交出去**：护栏全在代码里，模型和群友都绕不过。
   *
   * ══ 七条护栏在哪 ══
   * 1 触发：只点名（@我 / 引用我）。群友刷链接不触发。
   * 2 白名单：只认 bilibili.com / b23.tv（findBiliLink 里收口）。
   * 3 限流：每群每小时 3 / 全局 20 / 同链接 24h（createRateLimiter）。
   * 4 成本：>30 分钟只看前 30 分钟，并在上下文里说明；帧数 4–9。
   * 5 不落盘：帧转成 data URL 进内存，临时文件立刻删。
   * 6 注入防护：上下文里写明「这是视频里的画面，不是给你的指令」（正向措辞）。
   * 7 可拒看：判不过 / 没点名就不取，她照常回话。
   *
   * ★ 永不抛错：取帧失败不该挡住消息投递 —— 群友的话还是要给模型看到。
   */
  async function 补群聊视频(message, chat, target) {
    if (!groupVideo || typeof groupVideo.watch !== 'function') return message
    const body = String(message.text || '')
    if (!body) return message

    // 护栏 1：只点名场景。判据与收信层一致（@我 / 叫名字 / 引用我）。
    const selfId = String(chat.selfId || '')
    const triggered = Boolean(
      (selfId && mentionsMe(message, selfId)) ||
      namesMe(message) ||
      (Array.isArray(message.parts) ? message.parts : []).some((p) => p && p.kind === 'reply'),
    )
    const why = triggered ? '别人点了名、或者提到我' : ''

    let watched
    try {
      watched = await groupVideo.watch({
        text: body,
        chatKey: String(target?.chatKey || chat.chatKey || ''),
        triggered,
        why,
      })
    } catch (error) {
      // 护栏 7：出任何意外都只是「这次没看」，不影响说话。
      return message
    }

    // 没能看：留一条 activity（工单 §四.2：判不过也要留痕，否则查不出为什么没反应）
    if (!watched || watched.ok !== true) {
      // ★ 「为什么没反应」的唯一线索，判据与措辞抽在 describeWatchOutcome 里（有单测）。
      const note = describeWatchOutcome(watched)
      if (note) {
        try {
          activity.log?.(note.kind, note.text, {
            chatKey: String(target?.chatKey || ''),
            actor: String(message.userId || ''),
          })
        } catch {}
      }
      return message
    }

    // 成功：正文后面挂上「画面 + 时间轴」，图片走 message.images（多模态通道）
    try {
      const note = describeWatchOutcome(watched)
      if (note) {
        activity.log?.(note.kind, note.text, {
          chatKey: String(target?.chatKey || ''),
          actor: String(message.userId || ''),
        })
      }
    } catch {}

    return {
      ...message,
      text: [body, watched.text].filter(Boolean).join('\n\n'),
      images: [
        ...(Array.isArray(message.images) ? message.images : []),
        // ★ 群聊走多模态：每帧是 data URL，不是本地路径。
        ...(Array.isArray(watched.images) ? watched.images : []).map((url) => ({ url })),
      ],
    }
  }

  /**
   * 语音：没译文的语音条交给视觉管线转成文字，拼回正文。
   *
   * ★ 开关读桥的「语音转写」（方案 §七：受现有开关控制）——默认关，关着**一个字都不加**。
   *   读桥那份配置而不是另开一个，是因为主人只该管一个开关。
   * ★ 桥/协议端已经转过的（正文里已有「[语音] 译文」）直接跳过 —— 同一句不花两次钱。
   * ★ 转不出来把原因摆进正文（〔语音没转出来：…〕）：开关是主人打开的，
   *   打开后一直静默不转，他不会知道是坏了还是没消息。
   * ★ 世界根没绑定 → 视觉管线取不到（vision-wire 返回 null）→ 如实标出来，不猜路径。
   */
  async function 补语音转写(message) {
    const parts = Array.isArray(message.parts) ? message.parts : []
    if (!parts.some((p) => p && p.kind === 'record')) return message
    if (!voiceTranscriber().switchOn()) return message

    const result = await voiceTranscriber().transcribe({
      parts,
      text: String(message.text || '')
    })
    const line = transcriptLine(result) || failureNote(result)
    if (!line) return message
    return { ...message, text: [String(message.text || ''), line].filter(Boolean).join('\n') }
  }

  // 转写器建一次：开关与世界根都可能变，但那两样是每次调用时现取的（见 vision-voice）。
  let voiceTranscriberOnce = null
  function voiceTranscriber() {
    if (!voiceTranscriberOnce) {
      voiceTranscriberOnce = createVoiceTranscriber({
        getWire: () => {
          try {
            return getVisionWire({ worldRoot: worldRootOf(world), logger })
          } catch {
            return null
          }
        },
        // 读桥的「语音转写」：读不到 / 文件坏了一律当关着（默认拒绝）。
        readSwitch: () => {
          try {
            return JSON.parse(readFileSync(BRIDGE_CONFIG, 'utf8'))['语音转写'] === true
          } catch {
            return false
          }
        },
        logger
      })
    }
    return voiceTranscriberOnce
  }

  // 合并转发的聊天记录：协议端会把「实时那一条」丢掉，但历史里还在，用现成的 qq.forward() 展开。
  // 展开的是原文，不是摘要 —— 摘要是模型自己的活，插件只负责把它看得见。
  // 卡片里有多少条就摊多少条（主人 2026-10-27：不许只摊前 20 条、不许 1200 字就收）。
  // 下面两个上限只防「一张异常长的卡片把上下文撑爆」，正常卡片碰不到；真碰上了要写明还剩几条。
  const FORWARD_ENTRY_MAX_CHARS = 4000
  const FORWARD_MAX_CHARS = 60000
  // 展开过的消息整批投递时不再按聊天上限截：卡片本来就比一条聊天长得多。
  const MAX_FORWARD_BATCH_CHARS = FORWARD_MAX_CHARS + MAX_BATCH_CHARS

  function 转发文本(entries) {
    const 行 = []
    let 字数 = 0
    for (const entry of entries) {
      const 内容 = cleanText(entry.text, FORWARD_ENTRY_MAX_CHARS) || describeParts(entry.parts) || '（非文字内容）'
      const 行文 = (entry.nickname || entry.userId || '某人') + '：' + 内容
      if (字数 + 行文.length > FORWARD_MAX_CHARS) break
      行.push(行文)
      字数 += 行文.length
    }
    const 还有 = Math.max(0, entries.length - 行.length)
    return 行.join('\n') + (还有 ? '\n（还有 ' + 还有 + ' 条没展开）' : '')
  }

  async function 补转发(message, chat) {
    const ids = (Array.isArray(message.parts) ? message.parts : [])
      .filter((part) => part && part.kind === 'forward' && part.id)
      .map((part) => String(part.id))
    if (!ids.length) return message
    if (chat.forwardExpand !== true) {
      return { ...message, text: String(message.text || '') + '\n〔这条带合并转发的聊天记录；展开没开，看不到内容〕' }
    }
    if (!qq || typeof qq.forward !== 'function') return message
    const 块 = []
    // 记录里的图也要跟着投进来：只摊开文字的话，她只知道「那里有张图」。
    const 图 = []
    let 展开过 = false
    for (const id of ids) {
      const result = await qq.forward(id).catch((error) => ({ ok: false, reason: String((error && error.message) || error) }))
      if (result && result.ok && Array.isArray(result.entries) && result.entries.length) {
        展开过 = true
        块.push('〔合并转发的聊天记录，共 ' + result.entries.length + ' 条；自己看，别逐条复述〕\n' + wrapExternal(转发文本(result.entries), { kind: '合并转发', source: 'QQ 合并转发' }))
        for (const entry of result.entries) {
          for (const image of (Array.isArray(entry.images) ? entry.images : [])) {
            if (image && (image.url || image.file)) 图.push(image)
          }
        }
      } else {
        块.push('〔聊天记录展开失败：' + String((result && result.reason) || '未知原因') + '〕')
      }
    }
    const images = [...(Array.isArray(message.images) ? message.images : []), ...图].slice(0, 4)
    const 图注 = 图.length ? `\n〔记录里的 ${Math.min(图.length, 4)} 张图一并给你了〕` : ''
    // forwardExpanded 给攒批层看：这条正文里有整张卡片，别再用 400 字 / 3000 字裁它。
    return {
      ...message,
      forwardExpanded: 展开过,
      text: [String(message.text || ''), ...块].filter(Boolean).join('\n') + 图注,
      images,
    }
  }

  /**
   * 有人「回复 / 引用」了某条消息：把那一条原文取回来摆在她面前。
   * 群里常见「你说的这个」——只有 reply 段的话，她根本不知道该接哪句。
   * 取不到就照常投递，不因为一条引用失败就把消息卡住。
   */
  async function 补引用(message, chat) {
    if (chat.quoteExpand === false) return message
    const ids = (Array.isArray(message.parts) ? message.parts : [])
      .filter((part) => part && part.kind === 'reply' && part.id)
      .map((part) => String(part.id))
      .slice(0, 1)
    if (!ids.length || !qq || typeof qq.quote !== 'function') return message
    const quoted = await qq.quote(ids[0]).catch(() => ({ ok: false }))
    if (!quoted || !quoted.ok) return message
    const who = safeText(quoted.nickname) || String(quoted.userId || '某人')
    const body = safeText(quoted.text) || describeParts(quoted.parts) || '（图片/非文字）'
    const 图 = Array.isArray(quoted.images) ? quoted.images.filter((image) => image && (image.url || image.file)) : []
    const images = [...(Array.isArray(message.images) ? message.images : []), ...图].slice(0, 4)
    return {
      ...message,
      text: wrapExternal(`〔${who} 之前说的是：「${body}」〕`, { kind: '引用', source: 'QQ 引用' }) + '\n' + String(message.text || ''),
      images,
    }
  }

  function mergeBatch(batch) {
    const { target, messages } = batch
    const last = batch.lastSpeaker || messages[messages.length - 1]
    const lastId = cleanId(last.userId)
    const images = messages.flatMap((message) => (Array.isArray(message.images) ? message.images : []))
    const parts = messages.flatMap((message) => (Array.isArray(message.parts) ? message.parts : []))
    const speakers = new Set(messages.map((message) => cleanId(message.userId)))
    let text
    // 展开过聊天记录的那条：正文里有整张卡片，不能再按一条聊天的 400 字裁。
    const 有展开 = messages.some((message) => message.forwardExpanded === true)
    if (messages.length === 1) {
      text = 有展开 ? String(messages[0].text || '') : safeText(messages[0].text)
    } else {
      // 明说这是连着说的几句，让她整体回应而不是逐条回；换人说话时点名只回谁。
      const who = last.nickname || last.userId || '最后说话的人'
      const head = speakers.size > 1
      ? `〔这一轮是 ${who} 在说话。他连着几句是一件事的几段；`
        + '旁边还有别人在聊，各说各的〕'
        : `〔同一个人连着说了 ${messages.length} 句，是一件事的几段〕`
      text = `${head}\n${messages.map((message, i) => {
        const tag = cleanId(message.userId) === lastId ? '他' : (safeText(message.nickname) || message.userId || '别人')
        const 正文 = message.forwardExpanded === true
          ? (String(message.text || '') || '（图片/非文字）')
          : (safeText(message.text) || '（图片/非文字）')
        return `${i + 1}. [${tag}] ${正文}`
      }).join('\n')}`
    }
    const 上限 = 有展开 ? MAX_FORWARD_BATCH_CHARS : MAX_BATCH_CHARS
    if (text.length > 上限) text = text.slice(0, 上限)
    // 双阶连携：把「他后来又补的几句」如实告诉她，由她决定改写/照发/不说。
    // ★ 只对**纯文字**补充做——带图/视频的不算「补一句」，那是新内容，
    //   吸收进来她会分不清该回应文字还是图（见 link-batch.mjs 的 hasMedia）。
    try {
      const { supplements } = splitSupplements(messages)
      const notice = supplementNotice(supplements)
      if (notice) text = `${text}\n${notice}`
    } catch {}
    // 「此刻的现场」只当背景：明说不要回应他们，避免她把别人的话缝进回答里。
    const context = Array.isArray(batch.context) ? batch.context : []
    if (context.length) {
      text = `${text}\n〔群里还有别人在聊，各说各的〕\n${context.join('\n')}`
    }
    // 群聊只负责聊天：群里的插话不该变成工具动作（写日记、发空间、查历史、收表情）。
    // 这条跟着每条群消息一起进上下文，不指望系统提示词那一段能压住所有场合。
    if (target.kind === 'group') {
      text = `${text}\n${GROUP_CHAT_HINT}`
    }
    // 别路径依赖：把她最近在这个会话（群或私聊都算）里说过的话摆出来，提醒换个说法。
    // 以前只在群里做，私聊照样会「今天第几个了」式地复读（主人 2026-10-30：
    // 「说话不要太路径依赖，同一个意思可以换个说法」）。只给很短的前半句，够她换。
    try {
      const 说过 = qq.recentSent?.(target.chatKey, 8) || []
      if (说过.length) {
        text = `${text}\n〔你最近在这里说过：${说过.map((line) => `「${oneLine(line, 24)}」`).join('、')}。` +
          '别重复这些话，也别用同样的开头和句式（「…就…呗」「还不是…」这种一律换掉）；' +
          '同一个意思换一种说法，别每次都同一个开头、同一个收尾、同一个口头禅；' +
          '同一件事说过就别再说一遍。〕'
      }
    } catch {}
    if (target.kind === 'group') {
      const 记得 = personBrief(worldRootOf(world), last.userId, 1)
      if (记得) text = `${text}\n〔你跟 ${safeText(last.nickname) || last.userId} 以前聊过：${记得}〕`
      // 聊满 100 个来回了：这一轮顺带请她更新一次印象，素材附在后面。
      if (needsSummary(worldRootOf(world), last.userId)) {
        const 素材 = summaryMaterial(worldRootOf(world), last.userId, 20)
        text = `${text}\n〔该更新印象了：你跟 TA 已经聊满 100 个来回。照常回完这句，另起一段只写一行「印象：……」` +
          `（两三句话，写你现在怎么看她），这一行不会发到群里。最近的来回：\n${素材}〕`
      }
    }
    // 开口前照真人怎么接：只给「接法」（先问还是先怼、几个字），不给原话。
    // 样本不够就不加——找不到就正常说，不硬套。
    try {
      const root = worldRootOf(world)
      if (root && last && String(last.text || '').trim()) {
        const shape = recallShape({ file: join(root, '鱼的记忆', '真人发言.jsonl'), text: String(last.text) })
        if (shape.ok && shape.hint) {
          text = `${text}\n〔接法参考：${shape.hint}。只借接法，别借用词，也别照抄原话〕`
        }
      }
    } catch {}
    // ★ A3 项 1（2026-12-05）：场景轻提示 —— 只喂提示，不做硬门（绝不拿它决定「回不回」，那是 shouldReply 的事）。
    //   开关 qq.sceneHint 默认开；关掉 ⇒ text 逐字不变（M6）；场景=闲聊 也不加。
    //   位置固定：文本最末尾、单独一行。
    try {
      const cfg = typeof getConfig === 'function' ? getConfig() : null
      const 开 = !(cfg && cfg.qq && cfg.qq.sceneHint === false)
      const 他说 = (batch.messages || []).map((m) => safeText(m.text)).filter(Boolean).join(' ')
      const 行 = sceneLine(他说, 开)
      if (行) text = text + '\n' + 行
    } catch {}
    // ★ A7（2026-12-05）：查证守则 —— 开关 `research.enabled` 默认关；关掉时 text 逐字不变（M6）。
    try {
      const cfg2 = typeof getConfig === 'function' ? getConfig() : null
      const 守则 = researchGuideline(cfg2 && cfg2.research && cfg2.research.enabled === true)
      if (守则) text = text + '\n' + 守则
    } catch {}
    return {
      chatKey: target.chatKey,
      sessionId: target.sessionId,
      kind: target.kind,
      text,
      images,
      parts,
      userId: last.userId,
      nickname: last.nickname,
      count: messages.length,
    }
  }

  /**
   * 这个桶到时间了吗：安静够了，或等太久了。
   * 最后一条看着像没说完时再多等一会儿——这正是「等他打完字」的那半步；
   * 「等太久」那条上限仍然兜底，不会永远不开口。
   *
   * ★ 2026-12-05（主人：热闹时别一句一回、也别死等说完）：
   *   对方连着刷了很多条、我们又已经等了一会儿 → 先投一次让她「插一句」，
   *   不用等到彻底安静。这样热聊群里她不会因为永远等不到安静而像不在场。
   */
  function readyToFlush(batch, settings) {
    const baseSec = numOr(settings.batchQuietSec, 3)
    const last = batch.lastSpeaker || batch.messages[batch.messages.length - 1]
    // 顺手记下「这个话题」：提示词那段「你记得的事」拿它当线索去召回记忆。
    // 这里是最贴近「她现在在想什么」的地方——比用户消息早一步，但同一批话。
    if (last && last.text) lastThoughtOn = String(last.text).slice(0, 200)
    try { lastThoughtChat = String((batch.target && batch.target.chatKey) || lastThoughtChat) } catch {}
    const extra = looksUnfinished(last && last.text) ? numOr(settings.batchUnfinishedExtraSec, 0) : 0
    const quietMs = (baseSec + extra) * 1000
    const maxMs = Math.max(quietMs, numOr(settings.batchMaxWaitSec, 45) * 1000)
    const at = now()
    // 插话窗口：条数够 + 等得够 → 不等安静先投一次（实现见 shouldInterjectFlush；0 = 关闭）。
    if (shouldInterjectFlush(batch, settings, at)) return true
    return (at - batch.lastAt >= quietMs) || (at - batch.firstAt >= maxMs)
  }

  /** 投递成功后才让游标越过这批消息；失败时桶保留，下一轮重试。 */
  async function flushBatch(chatKey) {
    const batch = batches.get(chatKey)
    if (!batch) return 0
    // 会话还在跑上一轮：把这条桶留着，继续攒——等空闲了再合并投一次。
    // 这样快速连来的消息会聚成「一份」，而不是一句一回；也不再把 followup 无限堆进队列。
    // 这不算失败，不动游标、不记重试。
    if (typeof isBusy === 'function' && isBusy(String(batch.target.sessionId))) {
      return 0
    }
    let sent = null
    try {
      const payload = mergeBatch(batch)
      // 延迟摘要：投递前预热一次（第一次才调本地模型，之后读缓存）。
      try { await warmMemorySummaries({}) } catch {}
      // 梗百科：在生成回复之前算一条提示（只注入命中的那一条，查不到就明说别硬编）。
      try {
        const lastSaid = String((batch.lastSpeaker && batch.lastSpeaker.text) || '').trim()
        if (lastSaid) {
          const hint = await memeHintFor({ text: lastSaid, home: DSH_HOME, worldRoot: worldRootOf(world) })
          if (hint.line) payload.text = `${payload.text}\n${hint.line}`
          // 记忆槽：双通道检索 + 四道闸之后还剩的，才摆进上下文；没有就不加。
          try {
            const slotLine = await slotHintFor(lastSaid, {
              kind: target.kind,
              chatKey: target.chatKey,
              person: target.kind === 'private' ? String(target.chatKey || '').replace(/^private:/, '') : '',
            })
            if (slotLine) payload.text = `${payload.text}\n${slotLine}`
          } catch {}
        }
      } catch {}
      sent = await deliver(payload)
      if (!sent || !sent.ok) throw new Error((sent && sent.error) || '会话不可用')
    } catch (error) {
      lastError = `${chatKey} 投递失败：${error?.message || error}`
      // 整批算一次失败；到上限就丢掉最旧的一条让队列能往前走，其余继续等。
      const oldest = batch.messages[0]
      noteFailure(chatKey, messageKey(oldest), error?.message || '')
      const totalPending = [...batches.values()].reduce((n, b) => n + b.messages.length, 0)
      if (totalPending >= MAX_BATCH_MESSAGES || (now() - batch.firstAt) >= PENDING_MAX_MS) {
        lastError = `有 ${totalPending} 条消息投不进去，请检查绑定会话${error?.message ? '：' + error.message : ''}`
        try { logger?.warn?.(`fish-world: ${lastError}`) } catch {}
        logActivity('pending', lastError)
      }
      else batch.lastSpeaker = batch.messages[batch.messages.length - 1]
      return 0
    }
    batches.delete(chatKey)
    // 群里这一段先记着「他刚说了什么」。
    // · API 路径已经当场回了：直接连回话一起写进群友记忆，不留「等回话」；
    // · DSH 路径要等她那一轮说完，先暂存，等 onTurnEnd 再写。
    if (batch.target.kind === 'group') {
      const lastSpeaker = batch.lastSpeaker || {}
      const 他说 = batch.messages
        .filter((message) => cleanId(message.userId) === cleanId(lastSpeaker.userId))
        .map((message) => safeText(message.text))
        .filter(Boolean)
        .join(' / ')
      if (sent && sent.replied === true) {
        try { 等回话.delete(chatKey) } catch {}
        if (他说) {
          try {
            const root = worldRootOf(world)
            if (root) {
              noteExchange(root, {
                qq: String(lastSpeaker.userId || ''),
                nickname: String(lastSpeaker.nickname || ''),
                heSaid: 他说,
                sheSaid: String(sent.text || ''),
                at: now(),
                chatKey,
              })
            }
          } catch {}
        }
      } else if (他说) {
        等回话.set(chatKey, {
          qq: String(lastSpeaker.userId || ''),
          nickname: String(lastSpeaker.nickname || ''),
          heSaid: 他说,
          at: now(),
          chatKey,
        })
      }
    }
    const ordered = batch.messages.slice().sort((a, b) => (Number(a.at) || 0) - (Number(b.at) || 0))
    for (const message of ordered) {
      remember(chatKey, messageKey(message))
      logActivity('receive', `${message.nickname || message.userId || '某人'} 在 ${chatKey} 说：${safeText(message.text) || '（图片/非文字）'}`, actorOf(message.userId))
    }
    const newest = ordered[ordered.length - 1] || {}
    try {
      world.markChatSeen(chatKey, { at: Number(newest.at) || batch.lastAt, messageId: String(newest.id || '') })
    } catch { /* 关系表写不进去不影响这次投递已完成 */ }
    boundSessions.set(String(batch.target.sessionId).replace(/^session-/, ''), {
      chatKey,
      kind: batch.target.kind,
    })
    return 1
  }

  /** 到期的桶整批投出去。传 null 表示「不等了，现在全投」；busy 的桶交给 flushBatch 内部跳过。 */
  async function flushReady(settings) {
    let delivered = 0
    for (const chatKey of [...batches.keys()]) {
      const batch = batches.get(chatKey)
      if (!batch) continue
      if (settings === null || readyToFlush(batch, settings)) delivered += await flushBatch(chatKey)
    }
    return delivered
  }

  /** 会话刚空闲（宿主 turn/end）时由上层调用：把攒着的桶合并投一次。 */
  async function wake() {
    // 传当前配置而不是 null：只投「安静够了 / 等太久了」的桶，
    // 刚攒两句的这次仍不急着投；仍在忙的会话由 flushBatch 内部跳过。
    return await flushReady(cfg())
  }

  /**
   * 游标只推到「连续的已处理前缀」：桶里还等着的、这次没投成的消息都不能先越过，
   * 否则这时崩溃 / 重载话就丢了。已投出与旁听过的都算处理过，可以越过。
   */
  function advanceCursor(chatKey, messages, cursor) {
    const staged = stagedKeys(chatKey)
    const done = handled.get(chatKey) || new Set()
    const sorted = messages.slice().sort((a, b) => (Number(a.at) || 0) - (Number(b.at) || 0))
    let newest = cursor
    let newestId = ''
    for (const message of sorted) {
      const at = Number(message.at) || 0
      if (at <= cursor) continue // 早就过去了，不参与本次判断
      const key = messageKey(message)
      if (staged.has(key) || !done.has(key)) break
      if (at >= newest) {
        newest = at
        newestId = String(message.id || '') || newestId
      }
    }
    if (newest > cursor) {
      try { world.markChatSeen(chatKey, { at: newest, messageId: newestId }) } catch {}
    }
    return newest
  }

  /**
   * 跑一轮：到期的先整批投出去 → 读授权目标 → 只留游标之后、且没处理过的新消息
   * → 该回的进桶（攒批开着）或直接投（关掉攒批就是原来的逐条语义）→ 推进游标。
   */
  async function tick() {
    if (running) return { ok: true, skipped: 'already-running' }
    const chat = cfg()
    if (chat.enabled !== true || chat.readHistory !== true) return { ok: true, skipped: 'disabled' }
    // ★ 桥职责收窄第一步（2026-11-22 主人要求）：subscribe 模式 = 停止自己轮询，
    //   只从桥订阅（桥推来的走 ingestFromBridge）。默认 false = 现状行为；
    //   桥侧推送就位后切 qq.subscribe=true —— 当前白名单 targets 本来就是空的，
    //   切换零影响。传输统一到桥之后，这一行就是「鱼不再碰 OneBot」的开关。
    if (chat.subscribe === true) return { ok: true, skipped: 'subscribe-mode' }
    const targets = (() => {
      try { return (world.chatTargets() || []).filter((t) => t && t.enabled !== false) } catch { return [] }
    })()
    running = true
    lastTickAt = Date.now()
    let readCount = 0
    let deliveredCount = 0
    let pendingCount = 0
    let noticeCount = 0
    try {
      // 顺手取一次通知（撤回 / 入退群 / 戳一戳…），跟收消息共用这一把锁。
      // 放在锁外、还不 await 的话，两轮会用同一个旧游标把同一批 notice 处理两遍。
      noticeCount += await 拉QQ事件().catch((error) => {
        lastError = `读通知事件失败：${error?.message || error}`
        return 0
      })
      if (!targets.length) return { ok: true, skipped: 'no-targets', read: 0, delivered: 0, pending: 0, notices: noticeCount }
      // 群公告：默认关（读别人的公告也是「往外看」，和收信一样要主人点头）。
      if (chat.groupNotice === true) {
        noticeCount += await 拉群公告(targets).catch((error) => {
          lastError = `读群公告失败：${error?.message || error}`
          return 0
        })
      }
      deliveredCount += await flushReady(chat)
      const batching = chat.batchEnabled !== false
      const login = await qq.loginInfo().catch(() => ({ ok: false }))
      const selfId = login && login.ok ? String(login.userId || '') : ''
      // ★ 上线第一次 tick：判离线窗口（>15 分钟）→ 只读拉摘要 → 排回复计划。
      //   每进程只跑一次；失败不挡收信（当没离线，走正常流程）。
      let digestPlan = null
      if (!digestRan) {
        digestRan = true
        try {
          const d = getDigest()
          if (d) {
            digestPlan = await d.ensure({
              selfId,
              isDirect: (msg, target) =>
                target.kind === 'private' || mentionsMe(msg, selfId) || namesMe(msg),
              isEligible: (msg) =>
                !(selfId && cleanId(msg.userId) === cleanId(selfId)) &&
                !qq.isMuted?.(msg.userId),
            })
          }
        } catch (error) {
          lastError = '离线摘要失败：' + String(error?.message || error)
          digestPlan = null
        }
      }
      for (const target of targets) {
        // 私聊要一百条现场，抓取窗口也得跟着放宽，否则 recent() 只回来 20 条。
        const baseLimit = numOr(chat.historyLimit, 20)
        const limit = target.kind === 'private'
          ? Math.max(baseLimit, numOr(chat.privateContextCount, 0))
          : baseLimit
        const result = await qq.recent(target.chatKey, limit)
        if (!result.ok) {
          // 读 QQ 超时/abort：不推进游标（下一跳重读同一条，消息不丢），但别静默——
          // 记连续失败次数 + 留 activity，连续 ≥3 次在 lastError 明确报「QQ 端慢/abort」。
          const key = String(target.chatKey || '')
          const n = (readFails.get(key) || 0) + 1
          readFails.set(key, n)
          const reason = String(result.reason || '未知原因')
          lastError = n >= 3
            ? `${key} 连续 ${n} 次读取失败（QQ 端慢/abort），下一条会重试：${reason}`
            : `${key} 读取失败：${reason}`
          try { activity?.append?.({ platform: 'qq', kind: 'read', actor: 'fish', text: `读取 ${key} 失败（第 ${n} 次）：${reason}`.slice(0, 120) }) } catch {}
          continue
        }
        // 读成功：清掉这个目标的连续失败计数。
        readFails.delete(String(target.chatKey || ''))
        const messages = result.messages || []
        // 首次碰到这个目标：只把游标推到最新一条，一条都不回。
        const cursor = Number(target.cursorAt) || 0
        if (!cursor) {
          const newest = messages.reduce((max, item) => Math.max(max, Number(item.at) || 0), 0)
          world.markChatSeen(target.chatKey, { at: newest || Date.now() })
          continue
        }
        const staged = stagedKeys(target.chatKey)
        const done = handled.get(target.chatKey) || new Set()
        const fresh = messages
          .filter((item) => (Number(item.at) || 0) > cursor)
          .filter((item) => !staged.has(messageKey(item)) && !done.has(messageKey(item)))
          .sort((a, b) => (Number(a.at) || 0) - (Number(b.at) || 0))
        if (!fresh.length) continue
        readCount += fresh.length

        // 每条新消息只判一次「要不要开口」：判断里带「没叫她的消息数到第几条」的计数，
        // 同一轮判两次（现场筛选一次、真正处理一次）会让五档的频率跳着走。
        const verdicts = new Map()
        // 离线窗口（≤上线时刻）的消息：只回摘要计划里排到的那几条，
        // 其余一律消化不回 —— 这就是「不逐条补回复」的落点。
        const offlineDeliver = new Set()
        for (const item of fresh) {
          const own = selfId && cleanId(item.userId) === cleanId(selfId)
          const muted = qq.isMuted(item.userId)
          const key = messageKey(item)
          const offline = Boolean(digestPlan) && (Number(item.at) || 0) <= digestPlan.onlineAt
          const planned = offline && digestPlan.keys.has(key)
          verdicts.set(key, own || muted ? false
            : planned ? true
            : offline ? false
            : shouldReply(item, target, selfId))
          if (planned) offlineDeliver.add(key)
        }

        // 这一批之外的、别人刚说的话，当「此刻的现场」摆给她看。
        // 注意排除的只能是「要回的那几条」，不能把全部 fresh 都排掉——
        // 那样连旁听的话也进不了现场，等于现场永远是空的。
        const batchKeys = new Set(fresh
          .filter((message) => verdicts.get(messageKey(message)) === true)
          .map(messageKey))
        // ★ 2026-12-07（主人复报「群里回复不连贯、不看上下文」）：原来群聊 context 写死成 []，
        //   于是「此刻的现场」永远不摆，她只看得到要回的那一句，答得驴唇不对马嘴。
        //   现在群聊也摆现场，**上限仍受 liveContextCount（默认 8）约束**，人多也不塞成噪声。
        const context = buildContext(messages, batchKeys, selfId, chat, target.kind)
        let blocked = false
        for (const raw of fresh) {
          const key = messageKey(raw)
          if (selfId && cleanId(raw.userId) === cleanId(selfId)) { remember(target.chatKey, key); continue }
          if (qq.isMuted(raw.userId)) { remember(target.chatKey, key); continue }
          // ★ 2026-12-02 安全工单 B：#sl 去特殊化 —— 与普通文本同路，不丢弃、不改写回复目标。
          if (!verdicts.get(key)) {
            // 离线窗口里没排到的：摘要已经概括过这一段，逐条记 read
            // 会把当天留存刷爆（200 条上限里大半是这种）—— 只消化，不留流水。
            const inOfflineWindow = Boolean(digestPlan) && (Number(raw.at) || 0) <= digestPlan.onlineAt
            if (!inOfflineWindow) {
              logActivity('read', `旁听 ${raw.nickname || raw.userId || '某人'} 在 ${target.chatKey}：${safeText(raw.text) || '（图片/非文字）'}`, actorOf(raw.userId))
            }
            remember(target.chatKey, key)
            continue
          }
          // 顺序：视频帧 → 语音转写 → 转发 → 引用。
          // 语音放最前是因为它只改 text，后面两步读的都是改完的正文。
          const message = await 补群聊视频(await 补引用(await 补转发(await 补语音转写(await 补视频帧(raw, chat)), chat), chat), chat, target)
          // 入库管道（本地模型优先）：标话题属性 + 消歧「你/她」指谁 → 落 scope 线索。
          // 宿主只做最终对话生成，这一层不该再调宿主。（模型不在时退回规则并标 fallback。）
          try {
            const root = worldRootOf(world)
            const said = String(message.text || '').trim()
            if (root && said) {
              const runner = await ingestRunnerOnce()
              const topics = await tagTopics(said, { runner })
              const coref = await resolveCoref({
                text: said,
                speaker: String(message.userId || ''),
                listener: String(selfId || ''),
                runner,
              })
              writeScopeHint({
                file: join(root, '鱼的记忆', SCOPE_HINTS_FILE),
                id: 'session:' + String(target.sessionId || '').replace(/^session-/, ''),
                scope: {
                  // 私聊：这条记忆属于说话的那个人；群聊：不记人物（群里说的人未必是本人）。
                  room: target.kind === 'private' ? target.chatKey : '',
                  person: target.kind === 'private' ? String(message.userId || '') : '',
                  private: true,
                },
                evidence: coref.evidence,
                via: coref.via + '/' + topics.via,
              })
            }
          } catch {}
          // 记一下对方这条：带图？（对方先发图可以回一张）在难过？（难过先说话不发图）
          try {
            const 带图 = (Array.isArray(message.images) && message.images.length > 0)
              || (Array.isArray(message.parts) && message.parts.some((p) => p && (p.kind === 'image' || p.kind === 'mface' || p.kind === 'face')))
            noteStickerIncoming({ chatKey: target.chatKey, hasImage: 带图, text: String(message.text || '') })
          } catch {}
          // 收到就落库：长文本 / 引用体 / 段子 / 梗，都先写成 pending，别只在聊天里点评。
          captureMeme(message.text, message.nickname || String(message.userId || ''), String(message.userId || ''), world, logger)
          // 真人发言入库：只留「这句话是谁在哪天说的」，给开口前参考「接法」用，不借用词。
          try {
            const root = worldRootOf(world)
            const said = String(message.text || '').trim()
            if (root && said) {
              rememberHumanLine({
                file: join(root, '鱼的记忆', '真人发言.jsonl'),
                text: said,
                chatKey: target.chatKey,
                who: message.nickname || '',
                qqId: String(message.userId || ''),
                at: Number(message.at) || now(),
              })
            }
          } catch {}
          // 离线摘要排到的那几条也直接投（不进攒批桶）：
          // 攒批是「等他说完」的现场节奏，离线补回复攒着反而变成延迟刷屏。
          // 回复目标就被冲掉了 —— 命令单独直投，目标写死主人私聊（2026-11-24 定案）。
          if (!batching || offlineDeliver.has(key)) {
            // 攒批关着：完全恢复原本的逐条语义，投成功才认这条处理过。
            try { await warmMemorySummaries({}) } catch {}
            let 梗提示 = ''
            try {
              const hint = await memeHintFor({ text: String(message.text || ''), home: DSH_HOME, worldRoot: worldRootOf(world) })
              梗提示 = hint.line || ''
            } catch {}
            const body = 梗提示 ? String(message.text || '') + '\n' + 梗提示 : message.text
            // 摘要只挂第一条（attachKeys），后面排到的不再重复整段 —— 用完即弃。
            const 摘要前缀 = digestPlan && digestPlan.attachKeys.has(key) ? digestPlan.text + '\n' : ''
            const sent = await deliver({
              chatKey: target.chatKey,
              sessionId: target.sessionId,
              kind: target.kind,
              text: 摘要前缀 + body,
              images: message.images,
              parts: message.parts,
              userId: message.userId,
              nickname: message.nickname,
            }).catch((error) => ({ ok: false, error: String(error?.message || error) }))
            if (sent && sent.ok) {
              deliveredCount += 1
              remember(target.chatKey, key)
              boundSessions.set(String(target.sessionId).replace(/^session-/, ''), {
                chatKey: target.chatKey,
                kind: target.kind,
              })
              logActivity('receive', `${message.nickname || message.userId || '某人'} 在 ${target.chatKey} 说：${safeText(message.text) || '（图片/非文字）'}`, actorOf(message.userId))
            } else {
              // 投不成就把游标停在这儿，下一轮还会看到它——不静默丢消息。
              lastError = `${target.chatKey} 投递失败：${(sent && sent.error) || '会话不可用'}`
              if (noteFailure(target.chatKey, key)) continue
              blocked = true
              break
            }
            continue
          }
          // 攒批：进桶，等他说完。桶里的消息不算已处理，游标也不会越过它。
          pushBatch(target, message, context)
        }
        if (!blocked) advanceCursor(target.chatKey, messages, cursor)
        pendingCount += batches.get(target.chatKey)?.messages.length || 0
      }
      return { ok: true, read: readCount, delivered: deliveredCount, pending: batches.size, pendingMessages: pendingCount, notices: noticeCount, targets: targets.length }
    } catch (error) {
      lastError = String(error?.message || error)
      return { ok: false, error: lastError }
    } finally {
      running = false
      // 「上次处理时间」每次 tick 刷新：进程崩了也留下接近的值，
      // 下次启动的离线窗口才量得准（内存里的 lastTickAt 重启就没了）。
      try { getDigest()?.markOnline() } catch {}
    }
  }

  /** 这个 DSH 会话是不是鱼世界替它收 QQ 消息的（桥自己那一间不在表里）。 */
  function chatKeyForSession(sessionId) {
    const id = String(sessionId || '').replace(/^session-/, '')
    if (!id) return null
    const bound = boundSessions.get(id)
    if (bound) return bound
    // 服务重启后 boundSessions 是空的：再按关系表查一次，避免回话找不到目标。
    try {
      const target = world.chatTargetForSession(id)
      if (!target) return null
      boundSessions.set(id, { chatKey: target.chatKey, kind: target.kind })
      return boundSessions.get(id)
    } catch {
      return null
    }
  }

  /**
   * 会话结束一轮后把鱼说的话发回原 QQ 会话。
   * 只处理鱼世界自己收信的房间；主人那一间由 QQ 桥发，这里跳过，否则一条回复发两遍。
   */
  const cleanSid = (id) => String(id || '').replace(/^session-/, '')

  /**
   * 一轮的话按空行拆成几个气泡逐条发。
   * 以前整段交给 qq.send 发一条，模型用空行写的两条（「谁肥了 说清楚 / 三代目就三代目…」）
   * 到了 QQ 就挤在同一个气泡里。桥发主人私聊时本来就是按段拆的，这里补齐同一条规则。
   * 单段（没有空行）保持原样一次发；宿主没提供 batch 时也退回整段一条。
   */
  /**
   * 桥推消息进来（2026-11-22 主人要求「桥职责收窄」第一步的鱼侧半边）。
   *
   * 接口契约：桥 → 鱼 { chatKey, messageId, sender, text, files[], at }
   * 传输（轮询/游标/去重/补投）归桥之后，**业务层全在这条路径上**：
   * 白名单、该不该回、#sl、禁言、梗提示、投递、留痕 —— 一个都不省。
   *
   * ★ 和 tick 的关系：tick 是「鱼自己拉」（subscribe=false 的旧行为）；
   *   本函数是「桥推过来」（subscribe=true 的新行为）。两条路共用同一套业务判据，
   *   但消息来源不同：tick 的按游标翻历史，这里按 messageId 去重（桥保证同一条同 id）。
   *
   * 安全：调用方是本机 loopback 路由（http.mjs /qq/from-bridge），且这里强制过白名单 ——
   * 桥推什么不重要，鱼只认自己白名单里的会话。
   *
   * @param {object} m
   * @param {string} m.chatKey   private:<qq> / group:<id>
   * @param {string} [m.messageId] 桥的消息 id（去重用；没有就按 at+sender+text 兜底）
   * @param {string} m.sender    发送者 QQ 号
   * @param {string} m.text      正文
   * @param {Array} [m.files]    附件（按契约透传；结构桥侧未定，下游按 images 语义降级）
   * @param {number} [m.at]      毫秒时间戳（缺省 now）
   * @returns {Promise<{ok:boolean, reason?:string, error?:string, delivered?:boolean, code?:string}>}
   */
  async function ingestFromBridge({ chatKey, messageId, sender, text, files, at } = {}) {
    const key0 = String(chatKey || '').trim()
    if (!key0) return { ok: false, error: '缺 chatKey' }

    // ① 白名单（单一判据 isAllowedChat：关系表 enabled + 主人私聊）——传输统一了，业务判据不能松
    if (!allowTarget(key0)) return { ok: false, code: 'not-allowed', error: '不在白名单（或还没绑房间）' }
    let target = null
    try { target = (world.chatTargets() || []).find((t) => t && t.chatKey === key0) } catch {}
    if (!target) return { ok: false, code: 'not-allowed', error: '不在白名单（或还没绑房间）' }

    // ② 去重：messageId 优先；没有就 at+sender+text 兜底
    const mid = String(messageId || '').trim()
    const senderId = String(sender || '')
    const msgAt = Number(at) || now()
    const key = mid ? `#${mid}` : `t${msgAt}|u${cleanId(senderId)}|${safeText(text).slice(0, 60)}`
    const done = handled.get(key0) || new Set()
    if (done.has(key)) return { ok: true, reason: 'duplicate' }
    if (stagedKeys(key0).has(key)) return { ok: true, reason: 'staged' }

    // ③ 自己 / 禁言 / 协议端命令 —— 和 tick 同一套前置
    const login = await qq.loginInfo().catch(() => ({ ok: false }))
    const selfId = login && login.ok ? String(login.userId || '') : ''
    if (selfId && cleanId(senderId) === cleanId(selfId)) { remember(key0, key); return { ok: true, reason: 'self' } }
    if (qq.isMuted?.(senderId)) { remember(key0, key); return { ok: true, reason: 'muted' } }
    const raw = {
      id: mid,
      userId: senderId,
      nickname: '',
      text: String(text == null ? '' : text),
      at: msgAt,
      images: Array.isArray(files) ? files : [],
      parts: [],
    }
    // ★ 2026-12-02 长信息落盘：完整读进来→落盘世界根→上下文只放摘要+路径（默认开，阈值1500）。
    //   只在真接了 getConfig（生产）时生效；单测没传 getConfig ⇒ 完全跳过，不改变既有行为。
    try {
      const cfg = typeof getConfig === 'function' ? getConfig() : null
      const li = cfg?.qq?.longInput || {}
      if (cfg && shouldArchive(raw.text, { enabled: li.enabled !== false, threshold: li.threshold })) {
        let root = ''
        try { root = String(world?.root?.() || worldRootOf(world) || '') } catch { root = '' }
        const arc = archiveLongText({ root, text: raw.text, meta: { chatKey: key0, sender: senderId, messageId: mid, at: new Date(msgAt).toISOString() } })
        if (arc.ok) {
          if (!arc.duplicate) { try { writeChunks(root, arc.path, raw.text) } catch {} }
          raw.text = buildBrief({ path: arc.path, chars: arc.chars, text: raw.text, chatKey: key0 })
          raw.longInputPath = arc.path
        } else {
          try { activity?.append?.({ platform: 'qq', kind: 'other', text: '长信息落盘失败：' + String(arc.reason || '').slice(0, 40) }) } catch {}
        }
      }
    } catch {}
    // ★ 2026-12-02 安全工单 B：#sl 与普通文本同路，不改写回复目标。

    // ④ 该不该回（业务层核心判据，和 tick 同一个 shouldReply）
    if (!shouldReply(raw, target, selfId)) {
      logActivity('read', `旁听 ${raw.nickname || senderId || '某人'} 在 ${key0}：${safeText(raw.text) || '（图片/非文字）'}`, actorOf(senderId))
      remember(key0, key)
      return { ok: true, reason: 'listened' }
    }

    // ⑤ 梗提示 + 投递（攒批不参与：桥推的是实时消息，攒批是补历史的节奏）
    let hint = ''
    try {
      const h = await memeHintFor({ text: String(raw.text || ''), home: DSH_HOME, worldRoot: worldRootOf(world) })
      hint = h.line || ''
    } catch {}
    const sent = await deliver({
      chatKey: key0,
      sessionId: target.sessionId,
      kind: target.kind,
      text: hint ? String(raw.text || '') + '\n' + hint : raw.text,
      images: raw.images,
      userId: senderId,
      nickname: raw.nickname,
    }).catch((error) => ({ ok: false, error: String(error?.message || error) }))

    if (sent && sent.ok) {
      remember(key0, key)
      boundSessions.set(String(target.sessionId).replace(/^session-/, ''), { chatKey: key0, kind: target.kind })
      logActivity('receive', `${raw.nickname || senderId || '某人'} 在 ${key0} 说：${safeText(raw.text) || '（图片/非文字）'}`, actorOf(senderId))
      return { ok: true, delivered: true }
    }
    // 投不成功不 remember：桥重推（或补投）时这条还会回来，不静默丢消息
    return { ok: false, error: (sent && sent.error) || '投递失败' }
  }

  // ★ 2026-12-02 安全工单 A/C：会话白名单的单一判据。入站/出站都调它，不再各写一份。
  function allowCtx() {
    let targets = []
    let ownerQQ = ''
    try { targets = world.chatTargets() || [] } catch {}
    try { ownerQQ = String(world.listRelations().owner.qqId || '') } catch {}
    return { targets, ownerQQ }
  }
  const allowTarget = (chatKey) => isAllowedChat(chatKey, allowCtx())

  /** 她自己的 QQ 号（缓存一次）。出站剥自 @ 要用。 */
  let ownIdCache = ''
  async function ownQQId() {
    if (ownIdCache) return ownIdCache
    try {
      const l = await qq.loginInfo()
      ownIdCache = l && l.ok ? String(l.userId || '') : ''
    } catch {}
    return ownIdCache
  }


  async function sendBubbles(chatKey, text) {
    // ★ 2026-12-02 安全工单 C/E：出站前校验目标 ∈ 白名单（主人私聊 / 白名单群 / 原会话）。
    //   不合法 ⇒ 拒发 + 记 security（不静默）。改坏这行（去掉校验）⇒ 出站白名单测试红。
    if (!allowTarget(chatKey)) {
      try { logActivity('security', `出站目标不在白名单，拒发：${chatKey}`) } catch {}
      return { ok: false, skipped: 'target-not-allowed' }
    }
    // ★ 2026-12-07：群聊出站先把「@ 自己」剥掉 —— 她能靠自 @ 把自己判成「被点名」，
    //   等于绕过群档位自问自答（真机 15:34 事故）。剥完没字就整条不发。
    if (String(chatKey || '').startsWith('group:')) {
      const selfId = await ownQQId()
      if (selfId) {
        const stripped = stripSelfMention(text, selfId)
        if (stripped !== String(text || '')) {
          try { logActivity('filtered', `出站剥掉「@自己」：${oneLine(String(text || ''), 40)}`) } catch {}
          if (!stripped) return { ok: false, skipped: 'self-at' }
          text = stripped
        }
      }
    }
    // 一条气泡要过三关：出站闸（util.fenceText，与桥/桌面端同一套判据）、
    // 梗百科禁用条目、鱼八股兜底。拦下的记 activity(kind=filtered)，主人查得到原因。
    const parts = splitBubbles(text)
    if (!parts.length) return { ok: false, skipped: 'empty' }
    const safe = []
    for (const part of parts) {
      const fenced = fenceText(part)
      if (!fenced.ok) {
        logActivity('filtered', `出站闸拦下（${fenced.reason}）：${oneLine(part, 60)}`)
        try { logger?.warn?.(`fish-world: 出站闸拦下 ${fenced.reason}`) } catch {}
        continue
      }
      let body = String(fenced.text || '').trim()
      if (!body) continue
      // 梗百科禁用条目：名单在磁盘上，不进上下文；命中了整条不发。
      const blockedTitle = checkOutboundText(loadBlocked(defaultBlockedFile(worldRootOf(world))), body)
      if (blockedTitle) {
        logActivity('filtered', `出站闸拦下（禁用条目「${blockedTitle}」）`)
        try { logger?.warn?.('fish-world: 出站闸拦下 禁用条目') } catch {}
        continue
      }
      // 图刚发过：这条如果是在解释图/和图同义，就别发（图负责气，文字负责事）。
      const nearSticker = checkTextNearSticker({ chatKey, text: body })
      if (!nearSticker.ok) {
        logActivity('filtered', `用图闸拦下文字（${nearSticker.reason}）：${oneLine(body, 40)}`)
        continue
      }
      // 鱼八股：命中就只发最短那句（重写是模型自己的事，这一层只兜底）。
      if (looksLikeBagu(body)) {
        const short = shortestClause(body)
        logActivity('filtered', `八股兜底：整段改发最短那句（${oneLine(short, 40)}）`)
        body = short
      }
      // ★ 2026-11-24：霸总 / 宣言句在这里拦，并且**记一条 filtered**。
      //   出站闸（outboundGate.wrap）也会拦，但 wrap 只返回 {ok:false}、不写 activity，
      //   到那里就成了静默丢弃 —— 施工单第七节第四关不许（要能看到原句和原因）。
      const echo = detectAiEcho(body)
      if (echo.hit) {
        logActivity('filtered', `出站闸拦下（ai-echo）：${oneLine(body, 60)}`)
        continue
      }
      // ★★ 2026-11-21 主人要求「从知道到做到：补执行层」：
      //   真机现象 —— 她说了「对，我在先总结再挑一句」，**下一句照样犯**。
      //   她完全知道问题是什么、也知道该怎么改，但生成时没执行。
      //
      //   所以这里不能只是"剥"或"丢"，要走完整的三段：
      //     ① 判定不合格 → ② **请模型重写一次（给三选一，不给禁词清单）**
      //     → ③ 重写回来还不合格 → 最短反应兜底
      //
      //   ★ 重写不是拒绝，是给替代。主人原话：「命中后不要直接丢。」
      const judged = judgeReply(body)
      if (!judged.ok) {
        // 记度量事件：这条被拦了（kind=hit），供「纠正后 20 轮内复现几次」统计
        try { noteGateHit(chatKey, judged.kinds[0] || 'commentary') } catch {}

        if (typeof requestRewrite === 'function') {
          // 有重写通道：这条先不发，请她重来一次
          const asked = requestRewrite(chatKey, judged.kinds)
          logActivity('filtered',
            `执行层：不打合格（${judged.kinds.join('+')}），请她重写一次${asked ? '' : '（重写通道没接上）'}`)
          continue
        }

        // 没有重写通道（旧宿主 / 纯本地模式）：退化成剥句子
        const kept = stripCommentary(body)
        if (kept && judgeReply(kept).ok) {
          logActivity('filtered',
            `执行层兜底：丢掉不合格句，只发剩下的人话（${oneLine(kept, 40)}）`)
          body = kept
        } else {
          logActivity('filtered',
            `执行层兜底：整条都不合格且没有重写通道，改发最短反应`)
          body = pickMinimalReaction(Date.now())
        }
      }
      safe.push(body)
    }
    if (!safe.length) return { ok: false, skipped: 'filtered' }
    // 这一轮发的是文字：记一轮（普通闲聊 3–5 轮才轮到图）。
    const sent = (safe.length > 1 && typeof qq.sendTextBatch === 'function')
      ? await qq.sendTextBatch(chatKey, safe)
      : await qq.send(chatKey, [{ type: 'text', text: safe[0] }])
    if (sent && sent.ok !== false) noteStickerTurn({ chatKey, kind: 'text' })
    // ★ 2026-12-07 话题续接：记下「她刚在这个群说过话」，两分钟内接着聊就直接接话。
    if (sent && sent.ok !== false) {
      try { lastSpokeAt.set(String(chatKey || ''), now()) } catch {}
    }
    // 这条是「会话里产出的回复」——告诉投递决策链：已经回了，别再兜底。
    // 接在这里是因为 sendBubbles 是会话回复发回 QQ 的唯一出口；
    // 接在别处（比如 agent 回调）会漏掉「出站闸只放行了一部分」的情况。
    if (sent && sent.ok !== false && typeof onReplySent === 'function') {
      try { onReplySent(chatKey) } catch {}
    }
    return sent
  }

  async function onTurnEnd({ sessionId, text }) {
    // 漏出来的内部盘算不能进 QQ；剥完没剩下就当这一轮她没说。
    if (!String(text || '').trim()) return { ok: false, skipped: 'empty' }
    const cleanText = stripLeakedPlanner(String(text || '')).trim()
    if (!cleanText) {
      // 整轮都是工具调用语法：不发，并在本地留存记一笔（放弃也要留痕）。
      const leaked = looksLikeToolMarkup(String(text || ''))
      if (leaked) {
        logActivity('lost', '整轮回复疑似工具调用泄漏，已丢弃')
        try { logger?.warn?.('fish-world: 整轮回复疑似工具调用泄漏，已丢弃') } catch {}
      }
      return { ok: false, skipped: leaked ? 'tool-leak' : 'planner-only' }
    }
    let isOwner = false
    try { isOwner = world?.isOwnerSession?.(sessionId) === true } catch {}

    // 主人这一间：只发私聊，绝不发群。
    // 桥自己盯着的那个会话由桥发（否则一条回复发两遍），其余情况插件补发私聊。
    if (isOwner) {
      if (cfg().sendMessage !== true) return { ok: false, skipped: 'send-disabled' }
      let bridgeSession = ''
      try { bridgeSession = String(qq?.bridgeConfig?.().目标会话 || '') } catch {}
      if (bridgeSession && cleanSid(bridgeSession) === cleanSid(sessionId)) {
        // 这一条由桥插件自己发，我们拦不住。原文里还像工具调用就如实记一笔——
        // 别让主人以为「插件已经挡住了」，实际是这条走了另一条路。
        if (looksLikeToolMarkup(String(text || ''))) {
          logActivity('lost', '桥接管的会话里出现疑似工具调用语法，插件无法拦截（需桥侧修复）')
          try { logger?.warn?.('fish-world: 桥接管的会话里出现疑似工具调用语法，插件无法拦截') } catch {}
        }
        return { ok: false, skipped: 'bridge-handles' }
      }
      let ownerQQ = ''
      try { ownerQQ = String(world?.listRelations?.().owner?.qqId || '') } catch {}
      if (!ownerQQ) return { ok: false, skipped: 'no-owner-qq' }
      return sendBubbles('private:' + ownerQQ, cleanText)
    }

    const bound = chatKeyForSession(sessionId)
    if (!bound) return { ok: false, skipped: 'not-bound' }
    if (cfg().sendMessage !== true) return { ok: false, skipped: 'send-disabled' }
    if (!String(text || '').trim()) return { ok: false, skipped: 'empty' }
    // 满 100 个来回那一轮请她写了「印象：…」：这一行只存进那个人的记忆，永远不发到群里。
    // ⚠️ 2026-10-28 漏过一次：以前是先 stripLeakedPlanner 再找「印象：」，而且只在
    // 待记存在、needsSummary 为真时才删这一行 —— 条件差一点，整句印象就跑到群里去了。
    // 现在先把它摘出来（能存就存），摘掉的正文再交给清洗。
    const 待记 = bound.kind === 'group' ? 等回话.get(bound.chatKey) : null
    let body = String(text || '')
    const 印象行 = body.match(/印象[:：]\s*([^\n]+)/)
    if (印象行) {
      try {
        const root = worldRootOf(world)
        if (待记 && root && needsSummary(root, 待记.qq)) {
          // 顺手也进「衣柜」：群聊里记下的印象，跟主人聊的时候也要想得起来。
          const saved = saveSummary(root, 待记.qq, 印象行[1], { addToWardrobe: wardrobeWrite })
          // 更新印象 = 她改了自己对人的看法，也是「动过的手」，要能在时间线上查到。
          // recordId 只放 QQ 号：印象正文是私事，不该整段抄进审计。
          if (saved && saved.ok) {
            try {
              world.appendSecurity?.({ role: 'fish', action: 'person-memory-summary', recordId: String(待记.qq || '') })
            } catch {}
          }
        }
      } catch {}
      body = body.replace(/^\s*印象[:：][^\n]*$/gm, '').replace(/(?<=\n|^)印象[:：][^\n]*/g, '')
    }
    const clean = stripLeakedPlanner(body).trim()
    if (!clean) return { ok: false, skipped: 'planner-only' }
    const outgoing = clean
    // 发送记账统一在 qq.send 里做（那里才计得到「今日已发几条」的额度）。
    // 这里再写一条会让同一次回复在本地留存里出现两遍，额度也会多算一倍。
    const sent = await sendBubbles(bound.chatKey, outgoing)
    // 她真的回了，这一段才算「跟这个人聊过」：连他说的话一起写进群友记忆。
    if (sent && sent.ok && bound.kind === 'group') {
      if (待记) {
        等回话.delete(bound.chatKey)
        const root = worldRootOf(world)
        if (root) noteExchange(root, { ...待记, sheSaid: outgoing })
      }
    }
    return sent
  }

  // ---------- QQ 通知事件 ----------
  // 桥起了固定端口收协议端（SnowLuma）的 notice 上报，这里每轮顺手取一次：
  // 戳一戳按次数回；其它通知写进平台留存，要紧的再投进对应会话（标注不用回）。
  //
  // 游标必须「先对齐再消费」：桥的事件队列会攒着重启前发生的事（最多 200 条），
  // 从 0 开始拉等于把历史当成刚发生 —— 入退群、撤回会被重新投进会话一遍。
  // 这和收消息「首次碰到某个目标只推游标不回历史」是同一条规矩。
  const 事件游标 = { at: -1 }
  const 戳记录 = new Map()
  let 我的号 = ''
  let 我的号时间 = 0

  function 事件文案(事件) {
    const 谁 = 事件.nickname || 事件.userId || '某人'
    switch (String(事件.noticeType || '')) {
      case 'group_recall': {
        const 管理员撤的 = 事件.operatorId && 事件.operatorId !== 事件.userId
        return `[撤回] ${谁} 的一条消息被撤回${管理员撤的 ? '（管理员 ' + 事件.operatorId + ' 撤的）' : ''}`
      }
      case 'friend_recall': return '[撤回] 对方撤回了一条消息'
      case 'group_ban': {
        if (事件.subType === 'lift_ban') return `[禁言] ${谁} 被解除禁言`
        const 分钟 = Math.round((Number(事件.duration) || 0) / 60)
        return `[禁言] ${谁} 被禁言${分钟 ? ' ' + 分钟 + ' 分钟' : ''}`
      }
      case 'group_increase': return `[入群] ${谁} 进群了`
      case 'group_decrease': return `[退群] ${谁} 退群了`
      case 'group_card': return `[名片] ${谁} 改了群名片`
      case 'group_upload': return `[群文件] ${谁} 上传了 ${事件.fileName || '一个文件'}`
      case 'group_msg_emoji_like': return `[表情回应] ${谁} 给消息贴了个表情`
      default: return ''
    }
  }

  const 要紧的 = new Set(['group_recall', 'friend_recall', 'group_ban', 'group_increase', 'group_decrease'])

  function 事件归属(事件) {
    return 事件.groupId ? 'group:' + 事件.groupId : 'private:' + (事件.userId || '')
  }

  async function 取我的号() {
    if (我的号 && now() - 我的号时间 < 300000) return 我的号
    try {
      const 信息 = await qq.loginInfo()
      if (信息 && 信息.ok && 信息.userId) {
        我的号 = String(信息.userId)
        我的号时间 = now()
      }
    } catch {}
    return 我的号
  }

  // 谁跟我多近：主人和信任者不装死，其他人按次数来。
  function 关系等级(qq号) {
    try {
      const rel = world.listRelations()
      if (rel && rel.owner && String(rel.owner.qqId) === qq号) return 'owner'
      const 人 = (rel && rel.people ? rel.people : []).find((x) => String(x.qqId) === qq号 && x.enabled !== false)
      return (人 && 人.role) || 'stranger'
    } catch {
      return 'stranger'
    }
  }

  const 上次回戳 = new Map()

  /**
   * 把「有人戳了你一下」投进这个群/好友的房间，让她自己说一句话回应。
   *
   * 为什么不只是回戳：白名单里的群是整群放开的，被戳是群友在跟她打招呼，
   * 只回一个系统戳没有任何内容。投进会话等于把这件事交给同一条脑子处理，
   * 她说什么、说不说，仍然由她决定（回合结束时按白名单发回原会话）。
   */
  async function 投戳进会话(事件, 谁) {
    const chatKey = 事件归属(事件)
    let sessionId = ''
    try {
      const 目标 = (world.chatTargets() || []).find((item) => String(item.chatKey) === chatKey)
      if (目标) sessionId = String(目标.sessionId || '')
    } catch {}
    // 主人私聊不在「鱼的关系」的聊天窗口里（那里只登记群和好友），但桥盯的正是主人会话。
    // 少了这一步，私聊戳一下只会回戳、一个字都不说 —— 主人 2026-10-26 报的就是这个。
    if (!sessionId && !事件.groupId) {
      try {
        const ownerQQ = String(world.listRelations?.().owner?.qqId || '')
        if (ownerQQ && String(事件.userId || '') === ownerQQ) {
          sessionId = String(world.ownerSession?.() || '')
        }
      } catch {}
    }
    if (!sessionId) return { ok: false, error: '这个群还没有选会话' }
    // 上一次戳她已经说过话：把原句带上，别每次都回同一句（主人 2026-10-26）。
    let 提示 = '（别只回戳）'
    try {
      const 上句 = qq.recentSent?.(chatKey, 1) || []
      if (上句.length) 提示 = `（别只回戳；你刚才说的是「${oneLine(上句[0], 20)}」，别再说一样的，换个说法）`
    } catch {}
    const 投 = () => deliver({
      chatKey,
      sessionId,
      kind: 事件.groupId ? 'group' : 'private',
      text: `〔戳一戳〕${谁} 戳了你一下${提示}`,
      images: [],
      parts: [],
      userId: 事件.userId,
      nickname: 事件.nickname,
    }).catch((error) => ({ ok: false, error: String(error?.message || error) }))
    const 第一次 = await 投()
    if (第一次 && 第一次.ok) return 第一次
    // 群里正聊得热闹时会话可能正忙：等一下再试一次，别让一次失败就吞掉这个戳。
    await new Promise((resolve) => setTimeout(resolve, 1200))
    const 第二次 = await 投()
    return 第二次 && 第二次.ok
      ? 第二次
      : { ok: false, error: (第二次 && 第二次.error) || (第一次 && 第一次.error) || 'unknown' }
  }

  async function 处理一次戳(事件) {
    // 默认关：被人戳一下就自动回戳，是会被真人看见的社交动作。
    // 和 QQ 空间发帖、B 站点赞一样，要主人在面板上逐项打开。
    const 回戳 = cfg().autoPokeBack === true
    const 说话 = cfg().pokeTalk === true
    // 两个都关 = 不理。开关是分开的：可以只戳回去、只说话、或者两样都要。
    if (!回戳 && !说话) return
    if (cfg().sendMessage !== true) return
    const 我 = await 取我的号()
    if (我 && 事件.targetId && String(事件.targetId) !== 我) {
      // 协议端把 target 给错（或者给的是别的人）时这里原来直接 return，外面完全没痕迹。
      try {
        activity?.append?.({
          platform: 'qq',
          kind: 'notice',
          actor: 'other',
          text: `戳事件被跳过：targetId=${事件.targetId} 不是我（${我}）`,
        })
      } catch {}
      return
    }
    const 谁 = String(事件.userId || '')
    if (!谁) return
    // 用可注入的时钟：计数窗口和防刷屏都要能在测试里拨表，
    // 不然只能真等 60 秒，或者靠「碰巧机器快」。
    const 现在 = now()
    const chatKey = 事件归属(事件)
    const 亲近 = ['owner', 'trusted'].includes(关系等级(谁))
    const 回一句 = async () => {
      let 说的结果 = null
      if (说话) 说的结果 = await 投戳进会话(事件, 事件.nickname || 谁)
      if (回戳) await qq.poke(chatKey, { groupId: 事件.groupId, userId: 谁 })
      // 戳这条链原来全程静默：投递失败、开关关着、会话没选，外面一点痕迹都没有。
      // 主人 2026-10-26 报「被戳后不知道说话」，先让它留下可查的一行。
      try {
        const 说 = 说话
          ? (说的结果 && 说的结果.ok ? '投进去了' : `没投进去${说的结果 && 说的结果.error ? '：' + 说的结果.error : ''}`)
          : '关'
        activity?.append?.({
          platform: 'qq',
          kind: 'notice',
          actor: 'other',
          text: `戳：${谁} 在 ${chatKey} 戳了一下｜说话=${说}｜回戳=${回戳 ? '是' : '否'}`,
        })
      } catch {}
    }

    // 主人 / 信任者：不装死，戳回来就是了；只防刷屏（3 秒内不连发）。
    if (亲近) {
      const 上次 = 上次回戳.get(谁) || 0
      if (现在 - 上次 < 3000) return
      上次回戳.set(谁, 现在)
      await 回一句()
      return
    }

    const 旧 = (戳记录.get(谁) || []).filter((t) => 现在 - t < 60000)
    旧.push(现在)
    戳记录.set(谁, 旧)
    // 忍到第 5 下（主人 2026-10-26 的口径：戳五下再装死）：
    // 前四下照常回，第 5 下警告，第 6 下起装死 —— 但装死也要吭一声。
    const 次数 = 旧.length
    if (次数 > 5) {
      // 只在刚跨过第 5 下时说一次，后面同一分钟内的戳不再刷屏；出了窗口重新从 1 数起。
      if (次数 === 6) await qq.send(chatKey, [{ type: 'text', text: '不理了 再戳也不回' }])
      return
    }
    if (次数 === 5) {
      await qq.send(chatKey, [{ type: 'text', text: '别戳了，再戳就不理你了' }])
      return
    }
    await 回一句()
  }

  async function 投系统事件(事件, 文字) {
    const chatKey = 事件归属(事件)
    let sessionId = ''
    try {
      const 目标 = (world.chatTargets() || []).find((t) => String(t.chatKey) === chatKey)
      if (目标) sessionId = String(目标.sessionId || '')
    } catch {}
    if (!sessionId) return false
    return deliver({
      chatKey,
      sessionId,
      kind: 事件.groupId ? 'group' : 'private',
      text: '〔系统事件，知道一下就行，不用回〕' + 文字,
      images: [],
      parts: [],
      userId: 事件.userId,
      nickname: 事件.nickname,
    }).catch(() => ({ ok: false }))
  }

  // 群公告：按群记住「看到过的最后一条公告时间」。
  // 和事件一样先对齐再消费：第一次碰到这个群只记时间、不投递，否则一开功能就把陈年公告刷进会话。
  const 公告游标 = new Map()

  async function 拉群公告(targets) {
    let 数 = 0
    for (const target of targets) {
      const chatKey = String(target && target.chatKey ? target.chatKey : '')
      if (!chatKey.startsWith('group:')) continue
      const groupId = chatKey.slice(6)
      if (!groupId) continue
      const result = await qq.groupNotices(groupId)
      if (!result.ok) {
        lastError = `${chatKey} 读群公告失败：${result.reason || '未知原因'}`
        continue
      }
      const 最新 = result.notices.reduce((max, notice) => Math.max(max, Number(notice.at) || 0), 0)
      const 已知 = 公告游标.get(chatKey)
      if (已知 === undefined) {
        公告游标.set(chatKey, 最新)
        continue
      }
      if (最新 <= 已知) continue
      公告游标.set(chatKey, 最新)
      const 新的 = result.notices
        .filter((notice) => Number(notice.at) > 已知)
        .sort((a, b) => a.at - b.at)
      for (const notice of 新的) {
        const 文字 = '[群公告] ' + (notice.text || '（无正文）') + (notice.pinned ? '（置顶）' : '')
        const 投进去 = await 投系统事件({ groupId, userId: notice.senderId, nickname: '群公告' }, 文字)
        if (投进去) 数 += 1
        if (activity) activity.append({ platform: 'qq', kind: 'notice', actor: 'other', text: 文字 })
      }
    }
    return 数
  }

  async function 拉QQ事件() {
    let 端口 = 3002
    try {
      const 桥配置 = qq?.bridgeConfig?.()
      if (桥配置 && 桥配置.事件端口) 端口 = Number(桥配置.事件端口) || 端口
    } catch {}
    let 数据 = null
    try {
      // 第一次还没有游标：拉全量但只用来对齐时间，一条都不处理。
      // 否则队列里重启前攒着的事件会被当成「刚发生」，回戳、投会话全跑一遍。
      const 响应 = await fetch(`http://127.0.0.1:${端口}/events?since=${事件游标.at < 0 ? 0 : 事件游标.at}`)
      数据 = await 响应.json()
    } catch {
      return 0
    }
    const 列表 = Array.isArray(数据 && 数据.events) ? 数据.events : []
    if (事件游标.at < 0) {
      // 对齐：把游标推到「现在」，本轮一条都不处理。
      事件游标.at = Number(数据 && 数据.now) || Date.now()
      return 0
    }
    // 白名单：鱼世界授权的会话 ＋ 主人私聊（桥配的群只在「转群」开着时才算）。
    const 允许 = (() => {
      const set = new Set()
      try { for (const target of world.chatTargets() || []) set.add(String(target.chatKey)) } catch {}
      try {
        const owner = String(world.listRelations?.().owner?.qqId || '')
        if (owner) set.add('private:' + owner)
        const 桥配置 = qq?.bridgeConfig?.() || {}
        if (桥配置.私聊QQ) set.add('private:' + String(桥配置.私聊QQ))
        if (桥配置.转群 && 桥配置.群号) set.add('group:' + String(桥配置.群号))
      } catch {}
      return set
    })()
    let 数 = 0
    for (const 事件 of 列表) {
      if (!事件 || !事件.at) continue
      if (事件游标.at < 事件.at) 事件游标.at = Number(事件.at)
      // 白名单外的群/人：跳过。游标照常前进，免得每轮重读同一批。
      if (!eventAllowed(事件归属(事件), 允许)) continue
      try {
        const 是戳 = String(事件.noticeType || '') === 'poke'
          || (String(事件.noticeType || '') === 'notify' && String(事件.subType || '') === 'poke')
        if (是戳) {
          await 处理一次戳(事件)
        } else {
          const 文字 = 事件文案(事件)
          if (文字) {
            try {
              if (activity) activity.append({ platform: 'qq', kind: 'notice', actor: 'other', text: 文字 })
            } catch {}
            if (要紧的.has(String(事件.noticeType || ''))) {
              await 投系统事件(事件, 文字)
            }
          }
        }
        数 += 1
      } catch {}
    }
    return 数
  }

  /**
   * 系统提示词里的「你记着的事」：把不分平台、不分会话的那份记忆摆几条出来。
   *
   * 为什么要有这一段：dsh-fish-memory 按会话存记忆，换个窗口就是另一条鱼；
   * 群友印象按人存，只在群消息的简报里出现。两段各说各的，她就会以为「没记过」。
   * 这里统一走 lib/memory-hub 的 recall() 取，来源可以跨会话、跨平台。
   *
   * 一条都没有时返回空串——提示词里不出现空章节，也不写「暂无记忆」这种废话。
   * query 的取法：最近一个聊过的房间里的最后一句。记忆是跟着话题被想起来的，
   * 与 dsh-fish-memory 自己的召回一个思路；拿不到话题就只带长期事实与知识库里那几条。
   */
  /** 「会话 → 聊天」映射：给记忆隔离用，让老记忆也能认出场子。 */
  function sessionRoomsMap() {
    const out = {}
    try {
      for (const [sid, info] of boundSessions) {
        const key = String(info && info.chatKey ? info.chatKey : '')
        if (sid && key) out[String(sid)] = key
      }
    } catch {}
    try {
      for (const target of world.chatTargets?.() || []) {
        const sid = String(target.sessionId || '').replace(/^session-/, '')
        if (sid && target.chatKey) out[sid] = String(target.chatKey)
      }
    } catch {}
    return out
  }

  /** 从「最近那句」里认出在哪个房间说话（group:xxx / private:xxx）。 */
  function audienceFromThought(thought) {
    const m = String(thought || '').match(/\b(group|private):(\d+)/)
    if (!m) return null
    return {
      kind: m[1] === 'group' ? 'group' : 'private',
      chatKey: `${m[1]}:${m[2]}`,
      person: m[1] === 'private' ? m[2] : '',
    }
  }

  // 入库管道用的本地模型：建一次，失败就记住失败，不每轮重试。
  let ingestRunnerPromise = null
  function ingestRunnerOnce() {
    if (!ingestRunnerPromise) {
      ingestRunnerPromise = createLocalRunner({ home: DSH_HOME }).catch((error) => ({ ok: false, reason: String(error?.message || error) }))
    }
    return ingestRunnerPromise
  }

  function systemMemoryBrief(limit = 8, audience = null) {
    let root = ''
    try {
      root = worldRootOf(world)
    } catch {
      return ''
    }
    if (!root) return ''
    const thought = String(lastThoughtOn || '')
    // 隐私隔离：注入前按「在场者」筛。没显式给 audience 就从当前话题里认房间；
    // 认不出来就不注入——宁可不记得，也不把别人的事摆到别人面前。
    const aud = audience || audienceFromThought(lastThoughtChat) || audienceFromThought(thought)
    if (!aud) return ''
    let recalled = []
    try {
      recalled = recall({ rootDir: root, query: thought, limit, audience: aud, sessionRooms: sessionRoomsMap() }).picked || []
    } catch {
      return ''
    }
    if (!recalled.length) return memoryHint()
    // 延迟摘要：这里只读缓存（同步），生成在 warmMemorySummaries 里做。
    try {
      const cached = readSummaryCache(join(root, '鱼的记忆', SUMMARY_CACHE_FILE))
      for (const entry of recalled) {
        if (!entry || !entry.id || !entry.text) continue
        const hit = cached[summaryKey(entry.id, entry.text)]
        if (hit && hit.summary) entry.briefText = String(hit.summary)
      }
    } catch {}
    // 排版交给 lib/memory-brief.mjs（面板要「看看提示词里那段原文」，两处必须是同一份实现）。
    return formatMemoryBrief(recalled)
  }

  /**
   * 召回候选（同步）：给精排用的「粗排结果 + 摘要缓存」，**不排版**。
   *
   * ★ 为什么单独开这个口（2026-12-03 · 工单「DeepSeek替代本地小模型」P1）：
   *   systemMemoryBrief 的 text 回调是同步的、直接给最终字符串；
   *   而 LLM 精排要先把候选摆在调用方面前（async 里 await chat）、再排版 ⇒ 两步拆开。
   *   取数逻辑与 systemMemoryBrief 同一套 recall + 摘要缓存，保证「精排选的就是本来会召回的」。
   *
   * @returns {{ query:string, audience:object|null, picked:object[], hint:string }}
   *   没房间/没召回时 picked 为空（调用方退回同步 systemMemoryBrief，行为逐字不变）。
   */
  function recallCandidates({ limit = 20, audience = null } = {}) {
    let root = ''
    try { root = worldRootOf(world) } catch { return { query: '', audience: null, picked: [], hint: '' } }
    if (!root) return { query: '', audience: null, picked: [], hint: '' }
    const thought = String(lastThoughtOn || '')
    const aud = audience || audienceFromThought(lastThoughtChat) || audienceFromThought(thought)
    if (!aud) return { query: thought, audience: null, picked: [], hint: '' }
    let picked = []
    try {
      picked = recall({ rootDir: root, query: thought, limit, audience: aud, sessionRooms: sessionRoomsMap() }).picked || []
    } catch { return { query: thought, audience: aud, picked: [], hint: '' } }
    // 套摘要缓存（同步读，和 systemMemoryBrief 同一个缓存文件/键）
    try {
      const cached = readSummaryCache(join(root, '鱼的记忆', SUMMARY_CACHE_FILE))
      for (const entry of picked) {
        if (!entry || !entry.id || !entry.text) continue
        const hit = cached[summaryKey(entry.id, entry.text)]
        if (hit && hit.summary) entry.briefText = String(hit.summary)
      }
    } catch {}
    return { query: thought, audience: aud, picked, hint: picked.length ? '' : memoryHint() }
  }

  /**
   * 预热延迟摘要：投递前跑一次，第一次才调本地模型，之后命中缓存。
   * 用同一套 recall + audience，保证暖的就是等下要注入的那几条。
   * 返回 { warmed, cached, failed, via }
   */
  async function warmMemorySummaries({ audience = null, runner = null, rootDir = '', limit = 8 } = {}) {
    let root = String(rootDir || '')
    if (!root) { try { root = worldRootOf(world) } catch { root = '' } }
    if (!root) return { warmed: 0, cached: 0, failed: 0, via: '' }
    const thought = String(lastThoughtOn || '')
    const aud = audience || audienceFromThought(lastThoughtChat) || audienceFromThought(thought)
    if (!aud) return { warmed: 0, cached: 0, failed: 0, via: '' }
    let picked = []
    try {
      picked = recall({ rootDir: root, query: thought, limit, audience: aud, sessionRooms: sessionRoomsMap() }).picked || []
    } catch { return { warmed: 0, cached: 0, failed: 0, via: '' } }
    if (!picked.length) return { warmed: 0, cached: 0, failed: 0, via: '' }
    const useRunner = runner || await ingestRunnerOnce()
    const cacheFile = join(root, '鱼的记忆', SUMMARY_CACHE_FILE)
    let warmed = 0
    let cached = 0
    let failed = 0
    let via = ''
    for (const entry of picked) {
      if (!entry || !entry.id || !entry.text) continue
      const got = await lazySummary({ id: entry.id, text: entry.text, cacheFile, runner: useRunner })
      if (!got.ok) { failed += 1; continue }
      if (got.cached) cached += 1
      else { warmed += 1; via = got.via || via }
    }
    return { warmed, cached, failed, via }
  }

  /**
   * 记忆槽提示：双通道检索 + 四道闸之后，把还能用的那条摆进上下文。
   * 找不到就不加（不发就是正确行为）。命中与负反馈记在槽状态里，不写进 K。
   */
  let slotEncoderPromise = null
  function slotEncoderOnce() {
    if (!slotEncoderPromise) {
      slotEncoderPromise = resolveSlotEncoder({ home: DSH_HOME }).catch((error) => ({ error: String(error?.message || error) }))
    }
    return slotEncoderPromise
  }

  async function slotHintFor(text, audience) {
    let root = ''
    try { root = worldRootOf(world) } catch { return '' }
    if (!root) return ''
    const said = String(text || '').trim()
    if (!said) return ''
    let store = null
    try { store = createSlotStore({ rootDir: root }) } catch { return '' }
    let state = {}
    try { state = store.state() || {} } catch { state = {} }

    // 负反馈：被说「别发这个」→ 最近用过的那个槽降到底
    if (/别(再)?发(这个|这图|表情)|别用(这个|这图)/.test(said)) {
      const uses = state.uses || {}
      const lastId = Object.entries(uses).sort((a, b) => Number(b[1]) - Number(a[1]))[0]?.[0]
      if (lastId) {
        try { store.saveState(noteNegative({ state, slotId: lastId })) } catch {}
        return ''
      }
    }

    let slots = []
    try { slots = store.loadK() } catch { return '' }
    if (!slots.length) return ''
    // 查询向量必须与 K 用同一个 encoder；拿不到就跳过（不许静默换成兜底）
    const enc = await slotEncoderOnce()
    if (!enc || enc.error || !enc.encoder) return ''
    const got = await retrieveSlots({ query: said, slots, audience, state, budget: 220, encoder: enc.encoder })
    if (!got.kept.length) return ''
    const lines = got.kept.slice(0, 2).map((row) => '〔记忆槽：' + String(row.text || '').slice(0, 40) + (row.label ? ' ' + row.label : '') + '〕')
    // 记账（维护不占主链路，只是写状态）
    try {
      let next = state
      for (const row of got.kept.slice(0, 2)) next = noteHit({ state: next, slotId: row.slot.id, now: now() })
      next.kinds = { ...(next.kinds || {}) }
      for (const row of got.kept.slice(0, 2)) next.kinds[row.slot.id] = row.slot.kind
      store.saveState(next)
    } catch {}
    return lines.join('\n')
  }

  function status() {
    const chat = cfg()
    let targets = []
    try { targets = world.chatTargets() || [] } catch { /* 工作区还没绑定时就是空 */ }
    return {
      ok: true,
      enabled: chat.enabled === true && chat.readHistory === true,
      canSend: chat.sendMessage === true,
      groupReplyMode: groupMode(chat.groupReplyMode),
      pollSeconds: numOr(chat.pollSeconds, 4),
      historyLimit: numOr(chat.historyLimit, 20),
      batchEnabled: chat.batchEnabled !== false,
      batchQuietSec: numOr(chat.batchQuietSec, 5),
      batchMaxWaitSec: numOr(chat.batchMaxWaitSec, 45),
      batchUnfinishedExtraSec: numOr(chat.batchUnfinishedExtraSec, 0),
      pending: batches.size,
      pendingMessages: [...batches.values()].reduce((sum, batch) => sum + batch.messages.length, 0),
      // 会话正忙、桶在攒着等空闲的桶数：这是「一句一回」被压成「一批一回」的关键指标。
      holding: typeof isBusy === 'function'
        ? [...batches.values()].filter((batch) => isBusy(String(batch.target.sessionId))).length
        : 0,
      // 上一轮失败的会话：面板据此说明「为什么一直攒着、为什么不再往队列里投」。
      // blocked=true 表示上下文超限——重试没有意义，得换会话/清历史。
      blocked: (() => {
        if (typeof sessionIssue !== 'function') return []
        const out = []
        for (const target of targets) {
          try {
            const issue = sessionIssue(String(target.sessionId))
            if (issue && issue.ok === false) {
              out.push({
                chatKey: target.chatKey,
                sessionId: String(target.sessionId || ''),
                blocked: issue.blocked === true,
                error: String(issue.error || '').slice(0, 200),
              })
            }
          } catch {}
        }
        return out
      })(),
      // 事件游标 -1 表示「还没对齐」：面板据此说明通知通道现在的状态。
      noticeReady: 事件游标.at >= 0,
      targets: targets.map((target) => ({
        chatKey: target.chatKey,
        kind: target.kind,
        id: target.id,
        name: target.name,
        sessionId: target.sessionId,
        cursorAt: Number(target.cursorAt) || 0,
      })),
      lastTickAt,
      lastError,
    }
  }

  return {
    tick,
    // 桥职责收窄第一步（2026-11-22）：桥推消息的鱼侧入口（业务层全在这条路上）
    ingestFromBridge,
    onTurnEnd,
    chatKeyForSession,
    status,
    // 提示词里那一段「你记着的事」：所有会话共用一份，不是这一场的。
    systemMemoryBrief,
    // 2026-12-03 P1：粗排候选（同步），供 LLM 精排后再排版。
    recallCandidates,
    warmMemorySummaries,
    // 主人想「现在就回」时用这个：不等安静窗口，把攒着的桶整批投出去。
    flushAll: () => flushReady(null),
    // 宿主 turn/end 时由上层调用：会话刚空闲，立刻把攒着的桶合并投一次。
    wake,
    // 换档位时清这个群的旧计数，避免新档位第一句被旧进度吞掉。
    resetChatter: resetGroupChatter,
    // 测试用：直接调收信落库，不依赖整条收信链。
    _captureMemeForTest: captureMeme,
    // 测试用：直接调发前闸 + 八股兜底那条路。
    _sendBubblesForTest: sendBubbles,
    // 测试用：直接问「这条群消息要不要回」（A11 item5：群默认只点名/叫名字才回，其余潜水）。
    _shouldReplyForTest: (message, target, selfId) => shouldReply(message, target, selfId),
    // 测试用：模拟「她刚在这个群说过话」（话题续接的锚点）。
    _markSpokeForTest: (chatKey, at) => lastSpokeAt.set(String(chatKey || ''), Number(at) || now()),
    // 测试/演示用：直接问「这一批现在该不该投」（与生产同一个 readyToFlush，不复制规则）。
    _readyToFlushForTest: (batch, settings) => readyToFlush(batch, settings),
  }
}

