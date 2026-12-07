// dsh-fish-world —— 宿主半边。
//
// 作用：在 dsh-qq-bridge（DSH ↔ QQ）之上给鱼一个自己的世界（日记、请求、成长、宝库）
// 之间，组装「鱼的世界」：
//   · 发现并加载 QQ Agent 0.5 / 0.4 风格的 skill/plugin；
//   · 把扩展工具注册成 DSH 工具，让模型能直接调用；
//   · 把扩展的 prompt 片段接进 DSH 系统提示词；
//   · 给扩展一个受控的 QQ 发送口（仍受 bridge 总开关/试运行约束）；
//   · 把鱼自己的角色（名字 + 图）暴露成能力；
//   · 设置页「鱼的世界」与主界面右侧面板（市场、扩展设置、心情、收藏、QQ 空间）。
//
// 不复制 bridge 的收消息轮询：bridge 已经把 QQ 消息注入 DSH 会话，适配器只旁听
// session/event 里的 source.kind === 'qq'，再转成 message.in 事件给扩展。
import { readFileSync } from 'node:fs'
import { serveFishworld } from './static-serve.mjs'
import { randomUUID } from 'node:crypto'
import { dirname, extname, join } from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { DSH_HOME } from './paths.mjs'
import { createConfigStore } from './config.mjs'
import { createBus } from './bus.mjs'
import { createQQ } from './qq.mjs'
import { createAstrbot } from './astrbot.mjs'
import { createFishRoles } from './fish-roles.mjs'
import { createPersonaStore, personaForPrompt } from './persona.mjs'
// 鱼卡 v3（主人规格 §5 的 11 步装配）：只在 deliverViaChatApi 这条链上用，
// 解析/选择/风格各是一层，装配把它们按顺序拼起来。
import { assemblePrompt } from './fishcard-assemble.mjs'
// 注入提示词前剥掉 front-matter 与 `<!-- -->` 注释（正文一个字不动）——
// 系统提示词与 whale-task 两条路共用它（`8227111` 只修了 parseCard，这两条路不走 parseCard）
// `parseCard` 用来读 front-matter 里的**生成设置**（model/temperature/maxTokens，跟预设走）
import { stripCard, parseCard } from './fishcard.mjs'
// §3 扫描窗口的深度（`keys=` 扫最近几条）—— 从选择器导出，两处必须同值
import { SCAN_DEPTH } from './fishcard-select.mjs'
// 多端铺路 ①（主人 2026-11-23 施工单）：入口 = 通道。
// qq 通道在这里注册（它的「发」就是统一的 deliverAny）；qq-inbox 的收不抽走，
// 只把投递出口接到 registry —— 验收 1 要求这条链路的输出与改动前逐字节一致。
import { createChannelRegistry } from './channel.mjs'
// 惦记档（§5）：落点 `<世界根>/鱼的状态/惦记.json`（主人 2026-11-23 拍板）
import { listThoughts, markPicked } from './fishcard-thought.mjs'
// 条件档开关（酒馆做法三）+ 命中记录（做法二的「上次触发」）
import { readSwitches } from './fishcard-switch.mjs'
import { noteHits } from './fishcard-panel.mjs'
import { createBiliPersonaSync } from './bili-persona-sync.mjs'
import { createMemoryDigest } from './memory-digest.mjs'
import { createGrowthStore } from './growth.mjs'
import { createCorrectionStore } from './corrections.mjs'
import { createCorrectionHintReader } from './correction-hint.mjs'
import { createSandbox } from './sandbox.mjs'
import { createPlatforms } from './platforms.mjs'
import { createDouyinSettings } from './douyin-settings.mjs'
import { createPortrait } from './portrait.mjs'
import { createLinkLibrary } from './links.mjs'
import { createStickers } from './stickers.mjs'
import { createStickerWishes } from './sticker-wishes.mjs'
import { createNotesStore } from './notes-store.mjs'
import { createStickerVision } from './sticker-vision.mjs'
import { createStorage } from './storage.mjs'
import { createActivityStore } from './activity.mjs'
import { createRecordStore } from './records.mjs'
import { createPersonRecordStore } from './person-records.mjs'
import { createSherlock } from './sherlock.mjs'
import { createKnowledge } from './knowledge.mjs'
import { createVideoFrames } from './video-frames.mjs'
import { createGroupVideoWatcher } from './group-video.mjs'
import { createGroupFrameGrabber } from './group-frames.mjs'
import { createRunner as createMediaRunner } from './media-tools.mjs'
import { createMediaTools } from './media-tools.mjs'
import { createCutout } from './cutout.mjs'
import { createToolCatalog } from './tool-catalog.mjs'
import { createTranscribe } from './transcribe.mjs'
import { createQQAgent } from './qqagent.mjs'
import { createProtocolSupervisor, countProtocolProcesses } from './protocol-supervisor.mjs'
import { createLoader } from './loader.mjs'
import { buildEcosystemTool } from './tool.mjs'
import { createOutboundGuard } from './tool-guard.mjs'
import { buildRoutes } from './http.mjs'
import { createMarket } from './market.mjs'
import { createWorldStore } from './world.mjs'
import { wishNudge } from './wish-nudge.mjs'
import { failureHealth, shouldHold } from './session-health.mjs'
import { createChatApi, shouldUseChatApi as shouldRouteToChatApi, ownerRouteInfo } from './chat-api.mjs'
import { buildWhaleTaskTools, createWhaleTask, createWhaleTaskStore } from './whale-task.mjs'
import { createOutboundGate } from './outbound-gate.mjs'
// ★ 2026-12-01 鱼的工单：纯模块，从私聊/日记里认出「要办的事」，只写本地文件。
import { maybeCreateTicket, activityLine as gongdanActivityLine, listTickets, observeTarget } from './gongdan.mjs'
import { checkTaskAction } from './task-guard.mjs'
import { appendLatency, latencyLogPath, latencyRecord } from './latency-log.mjs'
// ★ 2026-12-01 文言中转（工单）：纯模块 + 只读用的 ai-echo 判定（不改它的规则）
import { shouldRelay, extractFacts, checkFidelity, checkStyle } from './wenyan-relay.mjs'
import { detectAiEcho } from './ai-echo-filter.mjs'
import { createDeliveryRouter } from './delivery-router.mjs'
import { createHeartbeatWriter, defaultHeartbeatFile } from './heartbeat.mjs'
import { createBridgeUndelivered } from './bridge-undelivered.mjs'
import { createChatActions, msgIdsOf } from './chat-actions.mjs'
// ★ 2026-11-21 主人要求「从知道到做到」：重写指令（只给三个动作，不给禁词清单）
import { buildRewriteInstruction } from './execution-gate.mjs'
import { createHistoryRecall } from './history-recall.mjs'
import { createProfileEdit } from './profile-edit.mjs'
import { createActionAdapter, createMemberLookup } from './action-adapter.mjs'
import { createMediaInput } from './media-input.mjs'
import { createChatContext } from './chat-context.mjs'
import { createQzoneService } from './qzone.mjs'
import { createEnvironment } from './env.mjs'
import { createMobile } from './mobile.mjs'
import { createFishTone } from './fish-tone.mjs'
// 心情内置（2026-11-24）：dsh-feiyu-mood 的判断 + 衰减 + 时间线搬进本插件，
// 来历与差异见 docs/inlined.md；这里只负责装配。
import { createMoodWriter } from './mood.mjs'
import { createQQInbox } from './qq-inbox.mjs'
import { rerankMemoryBrief } from './memory-rerank.mjs'
import { redactForCloud } from './privacy-redact.mjs'
import { createWritingRecall } from './writing-recall.mjs'
import { createWeChatPlugin } from './wechat-plugin.mjs'
import { wardrobeStatus, writeToWardrobe } from './fish-memory-bridge.mjs'
import { createIdleCompactor } from './idle-compact.mjs'
import { SCOPE_HINTS_FILE, writeScopeHint } from './memory-ingest.mjs'
import { apply as applyAnimationCore } from './core-plugins/read-animation/index.js'
// ★ 主人方案 P3：DSH 会话（粘贴的图 / 附件）算进视觉缓存 —— 模块与 15 条判据已就绪，
//   这里是它唯一的装配点（core-plugins 无自动发现、loader 只加载用户扩展）。
import { installSessionVision } from './vision-session.mjs'
import { getVisionWire } from './vision-wire.mjs'
import { cleanForSend, imagesOf, serviceOf, splitBubbles, stripLeakedPlanner, textOf } from './util.mjs'

export const name = 'fish-world'

// 声明当前桌面 profile 一定存在的服务。
// agents / sessions / workspaceRegistry 是必需项：世界要靠它们把主人会话
// 解析到具体工作区；不声明就拿不到，日记、请求、成长全都无法初始化。
// sessionTitle：面板列「能绑哪些房间」时要读宿主生成的会话标题，
// 否则只能读到 id，界面上就是一排「未命名会话」。
// llm / timer：心情内置（lib/mood.mjs）要用宿主自己的模型每轮判断涨跌，
// 以及按半衰期定时衰减 —— 缺一个，心情就只剩迁移来的死数据。
export const inject = ['tools', 'webServer', 'agents', 'sessions', 'sessionTitle', 'workspaceRegistry', 'llm', 'timer']

const FISHWORLD_ROOT = '/dsh-fish-world/fishworld'
const WHALE_WIDGET_PATH = '/dsh-whale/widget.js'

// 2026-11-09（0.3.0）：旧 HTML 面板（ui/panel.js 便当盒）整块下线 —— 用户要求
// 「老版本备份一个得了，全部用新版」。面板只剩 ui/fishworld（Flutter 构建产物）。
// 旧面板源码 + 备份在 `发布\fish-world-old-panel-20261109.zip` 与 git 历史（<=0.2.17）。

// 2026-11-09（0.3.0）：旧面板的 uiAsset / panelSource / tokensCss / panelCss /
// inlineScript / floatingPanelInjectText / settingsPage 已全部移除 —— 面板只剩
// ui/fishworld（Flutter 产物），静态资源由 4a) 的 prefix 路由提供。

// 2026-11-09（0.3.0）：registerSettingsAndMoodBadge 已删除 —— 旧面板路由与
// webserver/index-inject 浮动注入都不再需要（面板只剩 iframe 里的 Flutter 页）。

export function createAdapter(ctx, options = {}) {
  // The host calls apply(ctx) with no options, so every service must receive a
  // resolved home instead of undefined: createStickers joins it directly and a
  // missing value used to abort the whole server half before routes/tools were
  // registered (client.js still loaded, which made the plugin look installed).
  const home = options.home || DSH_HOME
  const configStore = options.configStore || createConfigStore({ home })
  const cfg = configStore.getConfig()
  const logger = ctx.logger || console
  const disposers = []
  const mobile = createMobile({
    home,
    getConfig: () => configStore.getConfig(),
    logger,
    getState: () => {
      try { return world.status() } catch { return { ok: false } }
    },
    chat: async (text) => {
      try {
        const owner = world.ownerSession()
        if (!owner) return { ok: false, error: '还没有绑定主人会话' }
        // 手机说的话投进电脑上正在用的那条主人会话；等同一轮的 assistant 回复再回给手机。
        // 不另开 chatApi，避免手机上聊的和电脑上看到的不是同一只鱼。
        const wanted = String(text || '').trim()
        if (!wanted) return { ok: false, error: '空消息' }
        let finish = null
        const waitReply = new Promise((resolve) => {
          finish = resolve
          const timer = setTimeout(() => { try { off() } catch {} ; resolve(null) }, 120000)
          const off = bus.on('message.out', (payload) => {
            const sid = String((payload && payload.sessionId) || '')
            if (sid !== owner && sid !== 'session-' + owner && sid !== owner.replace(/^session-/, '')) return
            clearTimeout(timer); try { off() } catch {} ; resolve(payload || null)
          })
        })
        const sent = await deliverInbound({ text: wanted, images: [], direct: true, sessionId: owner })
        if (!sent || sent.ok === false) { try { finish(null) } catch {} ; return { ok: false, error: String((sent && sent.error) || '投递到电脑会话失败') } }
        const reply = await waitReply
        return reply && reply.text ? { ok: true, text: String(reply.text).slice(0, 4000) } : { ok: false, error: '电脑会话超时没回（可以看电脑端是否在忙）' }
      } catch (e) { return { ok: false, error: String((e && e.message) || e) } }
    },  })
  const assistantBySession = new Map()
  // 运行时环境自检：只在前置插件缺失 / 接线异常时提醒，装齐了完全静默。
  const environment = createEnvironment({
    home,
    profile: options.profile,
    configStore,
    logger,
  })
  // 鱼的风格：dsh-fish-tone 的只读状态（档位 / 种子 / 语法 / 标记）。
  // 说话风格由它自己那一份管，鱼世界不复制规则，只把现状读出来。
  const fishTone = createFishTone({ home, profile: environment?.profile, logger })

  function pushDisposable(value) {
    if (typeof value === 'function') disposers.push(value)
    else if (value && typeof value.dispose === 'function') disposers.push(() => value.dispose())
  }

  // 宿主附件服务：ctx 是带闸门的代理，**没 inject 过的服务连读属性都会抛**
  // `cannot get property "attachments" without inject`。群消息带图投递就是这么整条失败的
  // （2026-10-28 group:681145756）。这里正经声明一次依赖，拿到真服务后图片才能变成 image 块；
  // 拿不到就退回写 `[图片] url` 的老办法，至少不影响文字投递。
  let 宿主附件 = null
  if (typeof ctx.inject === 'function') {
    try {
      ctx.inject(['attachments'], (inner) => {
        宿主附件 = inner?.attachments || null
      })
    } catch (error) {
      logger.warn?.(`fish-world: 注入 attachments 失败（群图会退化成路径文字）：${error?.message || error}`)
    }
  }

  if (cfg.enabled === false) {
    logger.info?.('fish-world: 配置里 enabled=false，本次不加载')
    return { name, disabled: true, configStore, status: () => ({ ok: true, disabled: true }) }
  }

  try {
    const core = applyAnimationCore(ctx, {
      maxFrames: 8,
      maxEdge: 640,
      background: 'white',
      maxInputBytes: 64 * 1024 * 1024,
      expandPastedAnimations: true,
    })
    pushDisposable(core)
  // 闲置压缩的检查节拍：每分钟看一眼谁闲够了；压缩本身只在满足条件时发生一次。
  try { idleCompactor.start({ intervalMs: 60 * 1000 }); pushDisposable(() => idleCompactor.stop()) } catch {}
  } catch (error) {
    // Animation support is optional on legacy hosts without the attachment seams.
    if (typeof ctx.get === 'function') {
      try { logger.warn?.(`fish-world: 动图解码能力不可用：${error?.message || error}`) } catch {}
    }
  }

  const bus = createBus({
    onError: (error, event) => {
      try { logger.warn?.(`fish-world: 事件 ${event} 的监听器出错：${error?.message || error}`) } catch {}
    },
  })

  // 鱼箱：鱼的独立工作区。所有"本机文件"访问都必须经过它，默认拒绝越界。
  const sandbox = createSandbox({ home })

  const astrbot = createAstrbot({ home, configStore, logger })
  // 聊天白名单与发送节奏都由主人控制，所以 qq 层要能读到 platforms 的配置；
  // 反过来 platforms 不依赖 qq，先建它不会形成循环。
  // 抖音设置经它自己的设置接口读写。1.4.5 起这些接口的真实入口是宿主的认证通道
  // （connection.rpc），裸 fetch 打到 webServer 会被 DSH 拒成 401 —— 所以优先走 RPC，
  // 拿不到才退回 webServer 的地址。
  const douyin = createDouyinSettings({
    getOrigin: () => ctx.webServer?.getOrigin?.(),
    getRpc: () => {
      // 必须走 serviceOf：connection 没在 inject 里，直接读该属性会抛
      // 「cannot get property without inject」；以前 try/catch 把异常吞掉又不再问
      // ctx.get，结果抖音永远拿不到 RPC。
      try {
        return serviceOf(ctx, 'connection')?.rpc || null
      } catch { return null }
    },
  })
  // 微信：只读 dsh-wechat-plugin 的状态。地址取宿主自己的 webServer（插件把路由注册在
  // 同一台 DSH 上，前缀 /.dsh-wechat-plugin），拿不到就传空串，由服务如实说「取不到地址」。
  const wechatPlugin = createWeChatPlugin({
    home,
    profile: environment?.profile,
    getOrigin: () => ctx.webServer?.getOrigin?.() || '',
    logger,
  })
  const platforms = createPlatforms({
    configStore,
    home,
    profile: environment?.profile,
    douyin,
    // 微信：只读展示 dsh-wechat-plugin 的状态（插件 / 地址 / 状态接口 / 通道 / 账号）。
    // 它不写任何文件，也不代管人格或凭据；鱼世界自己的读 / 发闸门仍在 platforms 里。
    wechatPlugin,
  })
  // 发送额度直接数 activity 台账里的 send 记录，不另开一套。
  // 聊天目标与拉黑名单直接读「鱼的关系」，也不另存一份。
  // 这些都依赖 storage / world，而它们又依赖 qq，所以一律给取值函数：
  // 等真正用到时（那时它们早就建好了）再取。
  const qq = createQQ({
    home,
    config: () => configStore.getConfig(),
    logger,
    sandbox,
    astrbot,
    platforms,
    journal: () => activity,
    chatSource: () => world.chatTargets(),
    relationSource: () => world.listRelations().people,
  })
  const fishRoles = createFishRoles({ home, logger })
  const personaStore = createPersonaStore({ home })
/**
 * A2（2026-12-05）：取人设**原文**给装配用 —— 三份拼接（default → rules → bans）。
 * 取不到（旧数据 / 只存了单份）就退回 `get().text`，保证与拆分前逐字一致。
 * ★ 只给「装配进提示词」用；面板编辑人设卡仍走 get()/set() 写主文件。
 */
function 取人设原文(roleId) {
  const id = String(roleId || 'default')
  try {
    const parts = typeof personaStore.getParts === 'function' ? personaStore.getParts(id) : null
    if (parts && parts.merged) return parts.merged
  } catch {}
  try { return String(personaStore.get(id)?.text || '') } catch { return '' }
}
  // 出口闸单点（herframe 设计移植）：**所有出站消息都从这里过**。
  // 六道闸顺序固定：时段 → 额度 → 群闸 → 重复 → 敏感 → 放行。
  // 这里不重新实现已有的 send_fence / meme_gate——它们仍在原位生效，
  // 出口闸只保证「有一次统一的、可审计的判定，且绕不过去」。
  const outboundGate = createOutboundGate({
    config: () => {
      try {
        const chat = configStore.getConfig()?.platforms?.qq || {}
        return chat.outbound || {}
      } catch { return {} }
    },
    logger: undefined,
    log: (info) => {
      try {
        activity?.append?.({ platform: 'qq', kind: 'send', actor: 'fish', text: `[outbound] ${info.chatKey} ${info.text}` })
      } catch {}
    }
  })
  // 聊天动作补齐（2026-11-20 主人列了七项）：
  //   回复引用 / @ 某人 / 撤回 / 拍一拍 / 点赞 / 改群名片头衔 / 贴表情。
  // 全部走进同一个 outboundGate（checkAction），每个动作记 activity。
  //
  // ★ 点四的适配层（2026-11-20）：
  //   · actionAdapter —— 同一个动作用候选名依次试（各家叫法不同），
  //     不支持就报「协议端不支持 XXX」，不照抄一个实现的命名硬调。
  //   · memberLookup  —— @ 人时按昵称/群名片反查 QQ 号，查不到不 @。
  //   · mediaInput    —— 头像等上传：桌面版走本地路径、插件版走 base64，
  //     差异只在这层，调用点和页面都不用写死输入形态。
  const actionAdapter = (() => {
    try {
      return createActionAdapter({ qq, log: (line) => { try { logger.info?.('fish-world: ' + line) } catch {} } })
    } catch (error) {
      try { logger.warn?.('fish-world: 动作适配层装配失败：' + (error?.message || error)) } catch {}
      return null
    }
  })()

  const memberLookup = (() => {
    try {
      return createMemberLookup({ qq, adapter: actionAdapter, log: () => {} })
    } catch { return null }
  })()

  const mediaInput = (() => {
    try {
      return createMediaInput({
        // 「是不是桌面端」由调用方语境决定；插件里默认按桌面处理（它确实能读本机文件），
        // web 面板请求进来时会显式覆盖成 false（那才需要 base64）。
        isDesktop: () => true,
        resolvePath: (p) => {
          // 鱼箱校验：不许读工作区外面的任意文件
          if (sandbox && typeof sandbox.resolveInside === 'function') {
            return sandbox.resolveInside(p, { mustExist: true })
          }
          return p
        },
        log: () => {}
      })
    } catch { return null }
  })()

  const chatActions = (() => {
    try {
      return createChatActions({
        qq,
        gate: outboundGate,
        // ★ activity 在更后面才建（第 490 行），这里必须**延迟取值**：
        //   直接传 activity 会在装配时就访问它 → TDZ 报错
        //   "Cannot access 'activity' before initialization"（实测踩到）。
        //   包一层闭包，调用时才解析，那时早就初始化好了。
        activity: {
          append: (entry) => { try { activity?.append?.(entry) } catch {} }
        },
        adapter: actionAdapter,
        members: memberLookup,
        config: () => configStore.getConfig()?.platforms?.qq || {},
        log: (line) => { try { logger.info?.('fish-world: ' + line) } catch {} }
      })
    } catch (error) {
      try { logger.warn?.('fish-world: 聊天动作装配失败：' + (error?.message || error)) } catch {}
      return null
    }
  })()

  // 主动翻记录（2026-11-20 主人要求二）：
  //   校正记忆 / 补上下文。只翻当前会话、24 小时窗、每轮 1 次。
  const historyRecall = (() => {
    try {
      return createHistoryRecall({
        qq,
        activity: { append: (entry) => { try { activity?.append?.(entry) } catch {} } },
        log: (line) => { try { logger.info?.('fish-world: ' + line) } catch {} }
      })
    } catch (error) {
      try { logger.warn?.('fish-world: 翻记录装配失败：' + (error?.message || error)) } catch {}
      return null
    }
  })()

  // 改她自己的资料（2026-11-20 主人要求三）：头像 / 昵称签名 / 在线状态。
  // ★ 频控状态**落盘** —— 不落盘的话重启一次就能再改一次，频控等于没有。
  const profileEdit = (() => {
    try {
      let stateFile = ''
      try {
        const home = String(environment?.home || storage?.home?.() || '').trim()
        if (home) stateFile = home.replace(/[\\/]+$/, '') + '/qq-profile-edit.json'
      } catch {}
      return createProfileEdit({
        qq,
        activity: { append: (entry) => { try { activity?.append?.(entry) } catch {} } },
        gate: outboundGate,
        stateFile,
        // ★ 2026-11-20 主人加的硬线：**鱼自己想换头像，必须先有已批准的请求。**
        //   主人当场要求（source=owner）不需要这道。
        //   这里去「鱼的请求」里查：有没有 kind 跟头像相关、状态 approved 的。
        approvedWish: () => {
          try {
            const all = world.listWishes({ status: 'approved', limit: 60 }) || []
            return all.some((w) => {
              const k = String(w?.kind || '') + ' ' + String(w?.text || '')
              return /avatar|头像|avatar_?change|换头像/i.test(k)
            })
          } catch {
            // 读不到就当没批准（安全侧：不放行）
            return false
          }
        },
        mediaInput,
        adapter: actionAdapter,
        log: (line) => { try { logger.info?.('fish-world: ' + line) } catch {} }
      })
    } catch (error) {
      try { logger.warn?.('fish-world: 改资料装配失败：' + (error?.message || error)) } catch {}
      return null
    }
  })()

  // ★ 把 qq 的发送口包一层：这是「不可能绕过」的落点。
  //   其它模块（qq-inbox / tool / http / loader / sdk）拿到的 qq 就是这一个对象，
  //   它们不用改一行就自动过闸。
  try {
    if (typeof qq.send === 'function') qq.send = outboundGate.wrap(qq.send.bind(qq))
    if (typeof qq.sendTextBatch === 'function') qq.sendTextBatch = outboundGate.wrap(qq.sendTextBatch.bind(qq))
    // ⭐ 2026-11-20（主人要求第 3 项）：撤回要记住「自己发过哪条」。
    //   qq.send 的返回值里有 msgId（qq.mjs 从 data.message_id 取的），
    //   但调用链上没人把它传下来 —— 不接这一步，撤回会一直回「那条不是我发的」。
    //   包在出站闸**外面**：闸拦下的不算发过，不该进撤回名单。
    //
    // ★ 真机踩的坑（2026-11-20 实证）：qq.send 的 msgId **不在顶层**，
    //   在 `r.sent[0].msgId` 里。第一版写成 `r.msgId`，永远取不到值，
    //   等于撤回还是失效 —— 而且单元判据只查了源码有 `r.msgId`，抓不到这个。
    //   现在按真实返回结构取，判据也改成跑真实形状。
    const rawSend = qq.send.bind(qq)
    qq.send = async (chatKey, segments, options) => {
      const r = await rawSend(chatKey, segments, options)
      try {
        // ★ msgId 在 r.sent[0].msgId，不在顶层（真机实证）。
        //   用 msgIdsOf 抽，避免再写错一次。
        const ids = msgIdsOf(r)
        if (ids.length) {
          const textOfSegs = (Array.isArray(segments) ? segments : [])
            .filter((x) => x && x.type === 'text')
            .map((x) => String(x.text || ''))
            .join('')
          for (const id of ids) chatActions?.noteOwn?.({ chatKey, messageId: id, text: textOfSegs })
        }
      } catch {}
      return r
    }
  } catch (error) {
    logger.warn?.('fish-world: 出口闸接线失败（发送不拦，但会记日志）：' + (error?.message || error))
  }
  // 头像：主人放的情绪图 → 表情库按情绪标签自动挑 → 角色图 + 滤镜。
// 用取值函数传 stickers：它比 portrait 晚初始化，真正取的时候已经就绪。
const portrait = createPortrait({ home, stickers: () => stickers })
  // B 站人设同步：把当前人设卡写到 bili-whale 的 ~/.bili-ai/persona.md（同一个人格）。
  const biliPersonaSync = createBiliPersonaSync({
    home,
    profile: environment?.profile,
    personaStore,
    logger,
    currentRoleId: () => {
      try { return fishRoles.current()?.id || 'default' } catch { return 'default' }
    },
  })

  // 鱼的世界：工作区本地数据仓（记忆/日记/状态/关系）。QQ 桥配好主人会话后才初始化。
  const world = createWorldStore({ home, qq, logger })

  // 心情（内置）：每轮判断涨跌 + 定时衰减 + 第一次拿到工作区时把旧 state.json
  // 一次性迁进 心情.json。整块 try/catch —— 心情挂了不能拖垮插件启动。
  try {
    const moodWriter = createMoodWriter({ ctx, world, logger })
    pushDisposable(moodWriter.dispose)
  } catch (error) {
    logger.warn?.(`fish-world: 心情写入方装配失败（面板仍能读旧数据）：${error?.message || error}`)
  }
  // 存储位置：默认就是这个工作区里的「鱼的世界」；主人也可以在面板里另行指定。
  // 收藏、平台留档都跟着这里走，不再散落在 $DSH_HOME 下。
  // 这里不落盘：工作区要等 world.setServices 之后才知道在哪，提前建会在桌面上留一个空目录。
  const storage = createStorage({ home, config: () => configStore.getConfig(), world, logger })

  // 视觉管线（主人方案 P3）：DSH 会话粘图算进缓存 —— 同一份字节之后从 QQ / B站 /
  // 空间任一入口再来都直接命中，不再花第二次钱。
  // ★ 看图通道（describe）暂不注入：那要开 stickerVision.enabled，属行为变更 + 花费，
  //   等主人拍板。不注入时视频 / 语音照常出结果，图片会如实说「没接看图通道」。
  // ★ worldRoot 每次现取（换工作区会变）；取不到 getVisionWire 返回 null、不猜路径。
  // ★ 整块 try/catch：装不上只 warn，绝不影响插件启动与其它功能。
  try {
    installSessionVision({
      // ★ 必须是**单个对象**：签名是 ({ ctx, getWire, logger })，
      //   写成两个位置参数会让解构出来的 ctx 变 undefined（踩过一次）。
      ctx,
      getWire: () => getVisionWire({
        worldRoot: (() => { try { return String(world.root() || '') } catch { return '' } })(),
        home,
        logger,
      }),
      logger,
    })
  } catch (error) {
    logger.warn?.(`fish-world: 会话视觉层装配失败（不影响其它功能）：${error?.message || error}`)
  }

  // 群聊 / 好友私聊的聊天 API：这些会话不再塞进 DSH，避免把 DSH 会话撑到超窗。
  // 主人自己的 QQ 私聊仍走 DSH 会话（见下面的 deliverAny 分流）。
  const chatApi = createChatApi({
    home,
    getConfig: () => configStore.getConfig().chatApi,
    logger,
  })
  // 投递兜底专用的 chatApi 实例：复用同一份 baseUrl / key / 超时，
  // 但**不看** platforms.chatApi.enabled —— 那个开关现在只管「主人私聊没绑会话时要不要
  // API 兜底」（2026-11-26 B7 修复后，群聊/非主人恒走无工具 API，不再受它控制）。
  // 见 deliverViaChatApi 里的注释。
  const deliverApi = createChatApi({
    home,
    getConfig: () => ({ ...(configStore.getConfig().chatApi || {}), enabled: true }),
    logger,
  })
  /**
   * 「你记得的事」简报（2026-12-03 · 工单「DeepSeek替代本地小模型」P1）。
   *
   * ★ 函数声明式（hoisted）：写日记那条链路在 qqInbox 创建之前就定义了调用，(运行期) 调到这里时
   *   qqInbox 已就绪，所以能用同一份。
   * ★ memory.rerankLlm=false（默认）⇒ 直接走同步 systemMemoryBrief，**逐字不变**。
   *   开着才走 recallCandidates(20) → DeepSeek 精排（只精排知识类；记忆类不出发云端）→ 排版；
   *   精排失败/超时 → rerankMemoryBrief 内部退回原样排版，绝不让召回消失。
   */
  /**
   * 写作前现查知识库（2026-12-03 · 工单「DeepSeek替代本地小模型」P1 第三条）。
   * ★ 函数声明式（hoisted）：写日记链路在 knowledge 创建之前就定义了调用；
   *   运行期调到这里时 knowledge 已就绪（同 memoryBriefFor 对 qqInbox 的处理）。
   * ★ memory.writingRecall=false（默认）⇒ 返回空串，写作 prompt 逐字不变。
   */
  async function writingRecallFor(topic = '', { limit = 3 } = {}) {
    let cfg = {}
    try { cfg = configStore.getConfig() || {} } catch {}
    if (cfg?.memory?.writingRecall !== true) return ''
    try {
      const recall = createWritingRecall({ search: (q, o) => knowledge.search(q, o) })
      return await recall(topic, { limit })
    } catch {
      return ''
    }
  }

  async function memoryBriefFor(limit = 6, audience = null) {
    let cfg = {}
    try { cfg = configStore.getConfig() || {} } catch {}
    const useLlm = cfg?.memory?.rerankLlm === true
    if (!useLlm) {
      try { return qqInbox.systemMemoryBrief(limit, audience) } catch { return '' }
    }
    try {
      const cand = qqInbox.recallCandidates({ limit: Math.max(20, Number(limit) || 6), audience })
      const keep = Number(cfg?.memory?.rerankLlmKeep) || 4
      const got = await rerankMemoryBrief({
        candidates: cand,
        // 精排一次 chat 调用：只要文本，失败返回空串（rerankMemoryBrief 当失败处理）
        chat: (messages) => chatApi.reply({ messages, maxTokens: 400 }).then((r) => (r && r.ok ? r.text : '')).catch(() => ''),
        limit,
        llmLimit: keep,
        redact: redactForCloud,
      })
      return got.text || ''
    } catch {
      // 精排这一层炸了也不能让记忆消失：退回同步简报
      try { return qqInbox.systemMemoryBrief(limit, audience) } catch { return '' }
    }
  }
  // ★ 第 3 段 #14（2026-11-27）：写失败必须让**面板看得见**，不能只落日志。
  //   规格原文：「故意把目录设成只读，面板能看到一条写入失败记录」。
  //   原来只 logger.warn ⇒ 只有翻日志文件才知道，面板一片正常（等于静默）。
  //   现在同时写 activity（面板「活动」流可见）。
  // ★ activity 在 698 行才创建，这里用闭包延迟取（不能提前引用，否则 TDZ）。
  const historyWriteErrorSink = (info) => {
    const msg = String(info?.error?.message || info?.error || '未知错误')
    try { logger.warn?.('fish-world: 聊天历史写失败（没静默）：' + msg) } catch {}
    try {
      activityRef()?.append?.({
        platform: 'qq',
        kind: 'error',
        actor: 'system',
        text: '聊天历史写失败（' + String(info?.chatKey || '') + '）：' + msg,
      })
    } catch {}
  }
  // 由下面 activity 创建后赋值；之前如果触发（极早期），只落日志。
  let activityRefGet = () => null
  const activityRef = () => activityRefGet()

  const chatContext = createChatContext({
    home,
    onWriteError: historyWriteErrorSink,
  })
  // 鲸鲸任务：让她能出门办事、过一阵回来汇报。
  // 移植自 QQA 技能插件 whale-task v1.0.0（源码见 lib/whale-task.mjs 头部说明）。
  // ★ 新模块，不改现有：这里只是装配，闸门/时间轴/注入全在 whale-task.mjs 里。
  const whaleTask = (() => {
    try {
      // 世界根要到 world 绑定工作区之后才有值，所以每次用时现取（不是启动时算一次）。
      function safeWorldRoot() {
        try { return String(world.root() || '') } catch { return '' }
      }
      // store 的每个方法都延迟重建：世界根变了（换工作区）也能跟着走。
      const mk = () => createWhaleTaskStore({ worldRoot: safeWorldRoot() })
      const lazyStore = {
        dir: () => mk().dir(),
        file: (n) => mk().file(n),
        ensureDir: () => mk().ensureDir(),
        ensureWorldbook: () => mk().ensureWorldbook(),
        parseWorldbook: () => mk().parseWorldbook(),
        readState: () => mk().readState(),
        writeState: (s) => mk().writeState(s),
        readEvents: () => mk().readEvents(),
        appendEvent: (e) => mk().appendEvent(e),
        appendJournalMarkdown: (t) => mk().appendJournalMarkdown(t)
      }
      function settings() {
        try {
          const cfg = configStore.getConfig() || {}
          const wt = cfg.whaleTask || {}
          return {
            enabled: wt.enabled === true,
            requirePassword: wt.requirePassword === true,
            allowCustomDuration: wt.allowCustomDuration !== false,
            durationRange: wt.durationRange || '20-60',
            maxDurationMinutes: Number(wt.maxDurationMinutes) || 600,
            leaveDelaySeconds: Number.isFinite(Number(wt.leaveDelaySeconds)) ? Number(wt.leaveDelaySeconds) : 60,
            comeBackMinutes: Number(wt.comeBackMinutes) || 3
          }
        } catch { return { enabled: false } }
      }
      // 两次模型调用走**独立的 chatApi 实例**：复用同一份 baseUrl/key/超时，
      // 但不看 platforms.chatApi.enabled 那个开关。
      //
      // ★ 真机跑出来的（2026-11-19）：主人真实配置里 chatApi.enabled=false
      //   （当时语义：群聊/好友故意走 DSH 会话），于是鲸鲸任务两次调用全返回
      //   {ok:false,reason:'disabled'}——而原版 whale-task 自带模型调用，
      //   根本不看这个开关。用群聊的总开关挡掉任务，是移植引入的语义错。
      //   鲸鲸任务该看的是它自己的 whaleTask.enabled。
      // ★ 2026-11-26 B7 修复后，那个开关的语义只剩「主人私聊没绑会话时要不要 API 兜底」，
      //   跟鲸鲸任务无关，这里沿用「不看开关」的强制实例。
      const taskApi = createChatApi({
        home,
        getConfig: () => ({ ...(configStore.getConfig().chatApi || {}), enabled: true }),
        logger,
      })
      const callModel = (system, user) => taskApi.reply({
        messages: [{ role: 'system', content: system }, { role: 'user', content: user }]
      })
      const svc = createWhaleTask({
        store: lazyStore,
        config: settings,
        // 第一次：规划。**不带人设**（省 token），输入很轻。
        plan: async ({ what, worldbook, month, season }) => {
          const parts = [`你要出门去做一件事：【${what}】`]
          if (worldbook) parts.push(`【你所在的环境】\n${worldbook}`)
          // ★ 必须给「月份 + 季节主词」：只给「秋天」时模型会在 11 月写出桂花。
          parts.push(`【现在】\n${month} 月，${season}`)
          parts.push('【你的任务】\n先想一下你打算怎么过这段时间（两三句话），再估一个时长（分钟）。'
            + '\n按这个格式回：第一行写打算，第二行写「时长：N」。不要写别的内容。')
          const r = await callModel('你是一个正在规划自己行程的人。只输出要求的格式，不要寒暄。', parts.join('\n\n'))
          return r
        },
        // 第二次：写小日志 + 摘要 + 汇报。**带人设**（要语气）。
        write: async ({ what, plan, worldbook, month, season, weather, recentEvents }) => {
          const parts = []
          // 人设：优先当前角色的人设卡
          try {
            const role = fishRoles.current()
            const persona = { text: 取人设原文(role.id || 'default') }
            // ★ 不走 personaForPrompt：它会剥 `^#+` 节头前缀、并超 6000 字**从尾部砍字符**
            //   （施工单 §4 原文「不许从尾部砍字符，要改掉」）。
            // ★ 也不能用原文：原文含 front-matter 的 YAML 与 `<!-- -->` 注释块，会每轮进上下文
            //   （与系统提示词那条路同一个坑，2026-11-24 主人点破）—— 复用 stripCard 取正文。
            // ★ **一个字节都不许动**：不 trim、不把 CRLF 转 LF（都是改字节，判据要逐字节一致）。
            const { body: cardText } = stripCard(String(persona?.text || ''))
            if (cardText) parts.push(`【你的人设（不能违背）】\n${cardText}`)
          } catch {}
          if (worldbook) parts.push(`【你所在的环境】\n${worldbook}`)
          // 记忆：共用宿主的记忆摘要（和会话路径同一套）
          try {
            const ownerQQ = String(world.listRelations?.()?.owner?.qqId || '')
            const brief = await memoryBriefFor(6, { kind: 'private', chatKey: 'private:' + ownerQQ, person: ownerQQ })
            if (brief) parts.push(`【你记得的事】\n${brief}`)
          } catch {}
          if (recentEvents && recentEvents.length) {
            const recent = recentEvents.slice(-3).map((e) => `· ${e.what}：${e.summary}`).join('\n')
            parts.push(`【你最近出去过】\n${recent}`)
          }
          parts.push(`【现在】\n${month} 月，${season}`)
          parts.push(`【今天的天气】\n这个月常见的天气有：${weather.join('、')}。\n**你必须从上面这些里挑一个**，写进下面的「天气」字段。`)
          parts.push(`【你刚做的事】\n${what}${plan ? '\n出门前的打算：' + plan : ''}`)
          // ★ 2026-12-03 P1：写作入口召回（开关 memory.writingRecall，默认关；开着才注入写作类知识）
          try {
            const craft = await writingRecallFor(what, { limit: 3 })
            if (craft) parts.push(craft)
          } catch {}
          parts.push('【写什么】\n用第一人称写一小段今天这段经历（200-800 字），要具体、有实感，不要套模板。'
            + '\n不要在正文里硬加风向描写。\n按这个格式回：\n天气：<从上面候选中挑一个>\n心情：<两个字>\n\n<正文>\n摘要：<一句话，50-400 字内>\n汇报：<第一句>\n汇报：<第二句>')
          const r = await callModel('你正在写自己的小日志。只输出要求的格式。', parts.join('\n\n'))
          return r
        },
        // 发 QQ：复用宿主已有的桥
        send: async (text, { chatKey }) => {
          try {
            const r = await qq.send(chatKey, [{ type: 'text', text }])
            return { ok: !(r && r.ok === false), error: r && r.error }
          } catch (e) { return { ok: false, error: String(e?.message || e) } }
        },
        ownerQQ: () => {
          try { return String(world.listRelations?.()?.owner?.qqId || '') } catch { return '' }
        },
        log: (m) => { try { logger.info?.('鲸鲸任务：' + m) } catch {} }
      })
      return svc
    } catch (error) {
      try { logger.warn?.('鲸鲸任务装配失败（不影响其它功能）：' + (error?.message || error)) } catch {}
      return null
    }
  })()
  // 闲置压缩：闲 ≥30 分钟 且 上下文超阈值 才压，一段闲置只压一次。
  // 故意挂在定时器上、不在每轮生成里查阈值——否则每两三轮压一次，等于没存。
  const idleCompactor = createIdleCompactor({
    contextStore: chatContext,
    memoryWriter: (payload) => writeToWardrobe(payload, { home }),
    // 摘要记忆要继承这个聊天室的隐私 scope（压完只在该场合能被想起来）。
    scopeOf: (chatKey) => ({
      room: String(chatKey || ''),
      person: /^private:/.test(String(chatKey || '')) ? String(chatKey).replace(/^private:/, '') : '',
      private: true,
    }),
    hintWriter: ({ id, scope, evidence, via }) => {
      try {
        const root = world?.status?.().worldPath || ''
        if (!root) return
        writeScopeHint({ file: join(root, '鱼的记忆', SCOPE_HINTS_FILE), id, scope, evidence, via })
      } catch {}
    },
    stateFile: join(home, 'plugin-ecosystem', '.storage', 'fish-world', 'idle-compact-state.json'),
    logger,
    chats: () => chatContext.chats(),
  })
  // 每日记忆摘要：聚合 dsh-fish-memory 的会话库 + 群友印象，按天压缩成一段注入全局提示词。
  // 一天只算一次（缓存到 <世界>/鱼的状态/记忆摘要-<日期>.json），重建在后台异步跑。
  const memoryDigest = createMemoryDigest({
    home,
    world,
    storage,
    config: () => configStore.getConfig().memoryDigest,
    logger,
  })
  // 视频：把已装的 dsh-ffmpeg 借过来（工具实现、参数、预设都用它的），
  // 鱼世界只在外面加鱼箱校验、输入额度、超时与单任务串行（见 lib/media-tools.mjs）。
  const media = createMediaTools({
    sandbox,
    world,
    storage,
    config: () => configStore.getConfig(),
    logger,
    home,
    profile: environment?.profile,
  })
  const activity = createActivityStore({ storage, logger })
  // ★ A13：抠图工具（rembg）。沙箱校验、串行、超时、模型缺失不下载都在 lib/cutout.mjs。
  const cutout = createCutout({ sandbox, world, config: () => configStore.getConfig(), logger, home })
  // ★ A14：鱼的工具目录（data/工具清单.json）。tools / tool-info / tool-install 读它。
  const toolCatalog = createToolCatalog({ config: () => configStore.getConfig(), logger })
  const transcribe = createTranscribe({ sandbox, world, config: () => configStore.getConfig(), logger })
  // ★ 第 3 段 #14：把上面「写失败要进面板」的闭包接到真实 activity 上。
  activityRefGet = () => activity
  // 鱼的记录（主人让它记的东西）与小本本（没被回复的请求）。
  const records = createRecordStore({ storage, home, logger })
  // 对人的记录（Sherlock）：查一个人在哪些公开站点有账号，只报存在性。
  // 与 records 分开两个账本：一条记录 = 一个人 + 一份平台清单，折叠规则不同。
  const personRecords = createPersonRecordStore({ storage, home, logger })
  // Sherlock 是「借来的手」：定位 + 串行 + 超时 + 四态归一都在 lib/sherlock.mjs，
  // 这里只负责按当前配置起一个实例（开关/超时/站点白名单读配置，改了下次查询即生效）。
  const sherlock = createSherlock({
    config: () => configStore.getConfig(),
    logger,
  })
  // 知识库（梗/角色/外观/约定）：字面档常在，向量档按配置开关，坏了当轮退回字面。
  const knowledge = createKnowledge({ storage, home, config: () => configStore.getConfig(), logger })
  const growth = createGrowthStore({ home, storage })
  // ★ 2026-12-03（工单「语料与自我改进闭环」P0）：纠正记录接进生产。
  //   此前 corrections.mjs 只在测试里实例化过 —— 记录能写、回复装配却一个字都不读（闭环断在这）。
  //   落点跟 growth 同一个世界根（<根>/鱼的成长/纠正记录/corrections.jsonl）。
  const corrections = createCorrectionStore({
    home,
    root: (() => {
      try {
        return String(storage?.layout?.()?.root || '')
      } catch {
        return ''
      }
    })(),
    storage,
  })
  // 装配点要同步 → 读本地 jsonl 也是同步的（同 systemMemoryBrief 的理由）。
  // 开关 memory.correctionHint（默认开）；关掉返回空串，提示词逐字不变。
  const correctionHint = createCorrectionHintReader({
    list: () => corrections.current(),
    enabled: () => {
      try {
        return configStore.getConfig()?.memory?.correctionHint !== false
      } catch {
        return true
      }
    },
  })
  const links = createLinkLibrary({ home, config: () => configStore.getConfig(), logger, storage })
  // 图片整理：让视觉模型看图产出名字/标签/说明。没配好就什么都不做。
  const stickerVision = createStickerVision({ config: configStore, home })
  const stickers = createStickers({ home, config: () => configStore.getConfig(), logger, sandbox, storage, vision: stickerVision })
  const stickerWishes = createStickerWishes({ storage, stickers, home, logger })
  const notesStore = createNotesStore({ storage, home, logger })
  // 鱼在多个群 / 好友那里聊天：按「鱼的关系」授权的目标收信，投进各自房间，
  // 回话由 onTurnEnd 发回原会话。读取用现成的 qq.recent()，不再造一套协议端调用。
  // 协议端守护：协议端没了就自动拉起来（主人不要开机自启，改成"用它的这一侧"负责）。
  const protocolSupervisor = createProtocolSupervisor({
    qq,
    isDirectTransport: () => {
      try { return qq.snapshot().transport === 'bridge' } catch { return false }
      },
    logger,
    // 端口不通但进程还活着时别再拉（多实例抢端口会把它们全卡住）。
    countProcesses: countProtocolProcesses,
  })
  // QQ Agent 借手通道：QQ-agent 自有插件系统，跟我们共用同一个协议端但加载器不同，
  // 只能通过它的配套插件借工具（同 AstrBot 那条：只借手、不借嘴）。
  const qqagent = createQQAgent({ home, logger })
  // 视频抽帧：收到视频时用 ffmpeg 抽几帧、拼成一张图，走 images 通道投进去。
  const videoFrames = createVideoFrames({ storage, home, logger })
  // 群聊看视频：取帧在插件侧做，**工具不交给模型** ——
  // 群聊走 chat-api 直连，请求体没有 tools 字段（见 group-video.mjs 顶部），
  // 所以这不是「她不肯用工具」，是结构上就没有工具。护栏全在代码里，模型和群友都绕不过。
  const groupFrameGrabber = createGroupFrameGrabber({
    runner: createMediaRunner(),
    logger,
  })
  const groupVideo = createGroupVideoWatcher({
    sheetFromRemote: (url, options) => groupFrameGrabber.grab(url, options),
    config: () => configStore.getConfig(),
    logger,
  })
  // 衣柜桥：群友印象也写进 dsh-fish-memory 的会话库（详见该文件的注释）。
  const fishMemoryBridge = {
    write: (payload) => writeToWardrobe(payload, { home }),
    status: () => wardrobeStatus({ home }),
  }
  // 跟踪哪些会话正在跑上一轮：上一轮没完就不投下一轮，防止 followup 把消息无限堆进队列。
  // 必须在 createQQInbox 之前声明：isBusy 闭包引用的就是它（声明在后会踩 TDZ）。
  const sessionBusy = new Map()
  // 会话健康：上一轮失败时也不要继续往队列塞（失败可能每轮都失败，比如上下文超限）。
  const sessionHealth = new Map()

  function idsOf(sessionId) {
    const id = String(sessionId || '')
    if (!id) return []
    const alt = id.startsWith('session-') ? id.slice('session-'.length) : `session-${id}`
    return alt && alt !== id ? [id, alt] : [id]
  }
  function clearSessionBusy(sessionId) {
    for (const key of idsOf(sessionId)) sessionBusy.delete(key)
    // ★ 返修 2（2026-11-20）：会话空闲了 —— 投递决策链可以开始计兜底窗口。
    //   投递时若会话在忙（in-flight），计时是**不启动**的（否则长回合会被
    //   误判超时 → 先兜底 API 抢答、会话随后又回 → 双回）。
    //   这里用闭包延迟取 deliveryRouter：它在 qqInbox 之后才赋值。
    try {
      const ck = chatKeyOf(sessionId)
      if (ck) deliveryRouter?.noteSessionIdle?.(ck)
    } catch {}
  }
  function getSessionBusy(sessionId) {
    for (const key of idsOf(sessionId)) {
      const ts = sessionBusy.get(key)
      if (!ts) continue
      // 防死锁：忙碌超过 5 分钟就当空闲（模型异常卡死时不再阻塞后续投递）
      if (Date.now() - ts <= 300000) return true
      sessionBusy.delete(key)
    }
    return false
  }
  function getSessionHealth(sessionId) {
    for (const key of idsOf(sessionId)) {
      const health = sessionHealth.get(key)
      if (health) return health
    }
    return null
  }
  function setSessionHealth(sessionId, health) {
    for (const key of idsOf(sessionId)) {
      if (health) sessionHealth.set(key, health)
      else sessionHealth.delete(key)
    }
  }

  // ── 多端铺路 ①（通道契约）──
  // ★ qq 通道：**收在 qq-inbox**（它持有 QQ 客户端、负责攒批与过滤），**发 = 统一的 deliverAny**。
  //   qq-inbox 的 5 处 `deliver(payload)` 现在通过 registry 走这里 ⇒ 平台判断收拢到一个契约，
  //   而**投递逻辑本身一行没改**（deliverAny 原样调用）⇒ 验收 1「QQ 输出逐字节一致」。
  // ★ 注意：`deliverAny` 是函数声明（在下面），用函数声明的**提升**提前引用，不碰 TDZ。
  const channelRegistry = createChannelRegistry({ logger })
  channelRegistry.register({
    id: 'qq',
    // ★ **收**：桥 POST 过来的 body → 既有处理链（白名单 / 去重 / 攒批 / 投递**一行不改**）。
    //   平台字段映射（`userId` → `sender`）也收在这里 —— 那正是「收」该做的归一，
    //   以前散在 HTTP 层的 handler 里。
    //   ★ 用 `qqInbox` 的闭包延迟引用：register 时它还没建（TDZ），调用时早建好了。
    async receive(raw) {
      const r = await qqInbox.ingestFromBridge({
        chatKey: raw?.chatKey,
        messageId: raw?.messageId,
        sender: raw?.sender != null ? raw.sender : raw?.userId,
        text: raw?.text,
        files: raw?.files,
        at: raw?.at,
      })
      // ★ 2026-12-01 鱼的工单：**只对私聊**试一次（群聊在这里就被 chatType 挡住，
      //   但连函数都不进更省事，也不会白算一遍隐私检查）。
      //   ★ 放在 ingest 之后：先过白名单/去重，没被接收的消息不生成工单。
      //   ★ 失败绝不往外抛（判据7），也不重试。
      try {
        const key = String(raw?.chatKey || '')
        if (r?.ok && /^private:/.test(key)) {
          tryGongdan({
            text: String(raw?.text || ''),
            chatType: 'private',
            chatKey: key,
            messageId: String(raw?.messageId || ''),
          })
        }
      } catch {}
      // 归一后带上 channelId（契约要求），其余原样（http 层读 r.ok / r.code / r.error）
      return { ...r, channelId: 'qq' }
    },
    // ★ **发**：统一的 deliverAny（原样调用，没有第二套投递逻辑 —— 验收 1 的前提）
    async send(reply) { return deliverAny(reply) },
  })

  const qqInbox = createQQInbox({
    qq,
    // ★ 2026-12-02 长信息落盘：qq-inbox 读 qq.longInput 开关/阈值用。
    getConfig: () => configStore.getConfig(),
    platforms,
    world,
    activity,
    logger,
    // ★ 出口接 registry：qq-inbox 只认识「通道 qq」，不认识 deliverAny 是谁、怎么路由。
    //   registry.send 成功时**原样透传**返回值（见 lib/channel.mjs），所以形状不变。
    deliver: (payload) => channelRegistry.send('qq', payload),
    videoFrames,
    groupVideo,
    // 群聊里写下的「印象」顺手也写进 dsh-fish-memory 的会话库：
    // 那是她跟主人聊天时真正会被想起来的那一份。双写插件没装就返回「不可用」，
    // 群友记忆照旧落盘（见 lib/fish-memory-bridge.mjs 的注释）。
    wardrobeWrite: (payload) => fishMemoryBridge.write(payload),
    // 只在会话空闲时投递：忙的话 inbox 继续攒着，等一轮结束再合并投一次，
    // 避免 followup 把消息无限堆进宿主会话队列。
    // 忙（这一轮在跑）或上一轮失败了（冷却/超限）都先别投：消息继续攒在同一个桶里。
    isBusy: (sessionId) => getSessionBusy(sessionId) || shouldHold(getSessionHealth(sessionId)),
    // 面板据此说明「为什么这些消息一直攒着」。
    sessionIssue: (sessionId) => getSessionHealth(sessionId),
    // 会话产出的回复发回 QQ 时通知投递决策链：这条已经回了，别兜底。
    // 用闭包延迟取（deliveryRouter 在这之后才建）。
    onReplySent: (chatKey) => {
      try { deliveryRouter?.noteSessionReply?.(chatKey) } catch {}
    },
    // ★★ 2026-11-21 主人要求「从知道到做到：补执行层」：
    //   执行层判到不合格时，**请她重写一次**（不是拒绝，是给替代）。
    //
    //   做法：把一条「三选一」指令 followup 回同一个会话 ——
    //   和人工发一句「再说一遍」是一回事，走同一条投递路径。
    //   ★ 指令里只有三个动作，没有「禁止 X」清单（那会形成语义引力井）。
    requestRewrite: (chatKey, kinds) => {
      try {
        const target = String(world.ownerSession?.() || '')
        if (!target) return false
        const agents = worldServices().agents
        if (!agents || typeof agents.get !== 'function') return false
        const a = (() => {
          for (const id of [target, target.startsWith('session-') ? target.slice(8) : 'session-' + target]) {
            try { const x = agents.get(id); if (x) return x } catch {}
          }
          return undefined
        })()
        if (!a || typeof a.followup !== 'function') return false
        const text = buildRewriteInstruction({})
        // 不 await：这一条不发是她这轮的事，别把发送链堵住
        void a.followup({
          id: randomUUID(),
          role: 'user',
          content: [{ type: 'text', text }],
          source: { kind: 'qq' }
        }).catch(() => {})
        return true
      } catch { return false }
    },
    // ★★ 2026-11-22 主人要求「上线先看一遍」：离线摘要的两条注入。
    //   ① stateFile 必须显式给（inbox 侧没给就完全不激活，测试零影响、
    //      也不会把真机的「上次处理时间」刷掉）；
    //   ② 桥侧未投队列：这些消息只用于摘要，不重复回。
    digestStateFile: () => {
      try {
        const root = String(world.status?.().worldPath || '')
        return root ? join(root, '.fish-world', '上线状态.json') : ''
      } catch { return '' }
    },
    undeliveredItems: async () => {
      try {
        // 惰性调用：tick 时 bridgeUndelivered（下面的 IIFE）早已初始化。
        const s = await bridgeUndelivered.status()
        return s && s.ok ? (s.items || []) : []
      } catch { return [] }
    },
  })
  function worldServices() {
    // 两种取法都试：注入后的 ctx 上通常直接挂属性；ctx.get() 在部分版本
    // 只对已注入的服务返回值。任一拿到就用，不要因为一种失败就整体放弃。
    const get = (key) => {
      try {
        const direct = ctx[key]
        if (direct != null) return direct
      } catch {}
      try {
        if (typeof ctx.get === 'function') {
          const viaGet = ctx.get(key)
          if (viaGet != null) return viaGet
        }
      } catch {}
      return undefined
    }
    return {
      registry: get('workspaceRegistry'),
      sessions: get('sessions'),
      agents: get('agents'),
      // 会话标题由宿主服务生成；没有它，面板只能列出一排「未命名会话」。
      sessionTitle: get('sessionTitle'),
    }
  }

  function defaultChatKey() {
    const bridge = qq.snapshot()
    if (bridge.toGroup && bridge.group) return `group:${bridge.group}`
    if (bridge.privateQQ) return `private:${bridge.privateQQ}`
    return ''
  }

  /** 某个会话对应的 QQ 目标：主人绑定的会话用自己的 chatKey，其余仍走桥的默认目标。 */
  function chatKeyOf(sessionId) {
    const bound = qqInbox.chatKeyForSession(sessionId)
    if (bound) return bound.chatKey
    return defaultChatKey()
  }

  /**
   * 把一条 QQ 消息送进主人指定的 DSH 会话（群聊 / 好友各投各的房间）。
   * 与 deliverInbound 同一套语义：agent.followup + source.kind='qq'，
   * 不伪装成主人亲手打的字，也不新建会话——房间不存在就如实失败。
   */
  /**
   * 按文件头判图片类型。不能信 http 的 content-type：QQ 图床对 GIF 常常回
   * image/jpeg 或 application/octet-stream，照着回包写成 image/png，动图就会被
   * 当成静帧（模型只看到第一帧）——这正是「GIF 动图识别有问题」的一个来源。
   */
  function sniffImageType(bytes) {
    if (!bytes || bytes.length < 12) return ''
    if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) return 'image/gif'
    if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png'
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg'
    if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46
      && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return 'image/webp'
    return ''
  }

  /**
   * 把 QQ 消息里的图下载下来，交给宿主的 attachments 变成真正的 image 块。
   * 只写一行「[图片] url」的话，群聊里她被要求不要调工具，就永远看不到画面
   * （主人 2026-10-26：「图我也没看着，就看见一个空框」）。
   * 宿主没有 attachments 服务、或某张图下载失败时，调用方退回写路径的老行为。
   */
  async function imageBlocksOf(images) {
    const 附件 = serviceOf(ctx, 'attachments') || 宿主附件
    if (!附件 || typeof 附件.admitPromptContent !== 'function') return { admit: null, blocks: [] }
    const blocks = []
    for (const image of (Array.isArray(images) ? images : []).slice(0, 4)) {
      try {
        const url = String(image?.url || '')
        if (!/^https?:\/\//i.test(url)) continue
        const response = await fetch(url, { signal: AbortSignal.timeout(10000) })
        if (!response.ok) continue
        const bytes = Buffer.from(await response.arrayBuffer())
        if (!bytes.length || bytes.length > 8 * 1024 * 1024) continue
        const header = String(response.headers.get('content-type') || '').split(';')[0].trim()
        const sniffed = sniffImageType(bytes)
        const mediaType = sniffed || (/^image\//.test(header) ? header : 'image/png')
        blocks.push({
          type: 'image',
          data: bytes.toString('base64'),
          mediaType,
          name: 'qq-image-' + (blocks.length + 1),
        })
      } catch {}
    }
    return { admit: 附件.admitPromptContent.bind(附件), blocks }
  }

  /**
   * 把图片地址存成附件，返回可以直接放进工具结果的 attachment 引用。
   * 与 imageBlocksOf 同一套下载/嗅探规则，只是出口不同：那边走「投递进会话」的
   * admitPromptContent，这边走工具结果（`{type:'image', attachment}`）。
   * 没有宿主 attachments 服务时返回空数组，调用方退回写标记的老行为。
   */
  async function imageRefsOf(images) {
    const 附件 = serviceOf(ctx, 'attachments') || 宿主附件
    if (!附件 || typeof 附件.saveImages !== 'function') return []
    const items = []
    for (const image of (Array.isArray(images) ? images : []).slice(0, 4)) {
      try {
        const url = String(image?.url || '')
        if (!/^https?:\/\//i.test(url)) continue
        const response = await fetch(url, { signal: AbortSignal.timeout(10000) })
        if (!response.ok) continue
        const bytes = Buffer.from(await response.arrayBuffer())
        if (!bytes.length || bytes.length > 8 * 1024 * 1024) continue
        const header = String(response.headers.get('content-type') || '').split(';')[0].trim()
        const sniffed = sniffImageType(bytes)
        const mediaType = sniffed || (/^image\//.test(header) ? header : 'image/png')
        items.push({ data: bytes, mediaType, name: 'qq-history-' + (items.length + 1) })
      } catch {}
    }
    if (!items.length) return []
    try {
      const refs = await 附件.saveImages(items)
      return Array.isArray(refs) ? refs : []
    } catch {
      return []
    }
  }

  /**
   * 会话激活的**唯一**入口：只用白名单里的真方法，且**只允许复活已存在的会话**。
   *
   * ★ 2026-10-26 事故：原实现用正则猜方法名（open|ensure|load|resume|activate|attach|
   *   create|getorcreate|restore|wake|start）并逐个空 try 调用，猜中的第一个是
   *   `sessions.create(id)`。对**不存在的 id** 调 create 会造出
   *   `createdAt=Date.now()`、无 cwd、seq 0 的空壳 header 写进 session/list；
   *   下次启动又对同一个 id 造一次 ⇒ "session source headers conflict" ⇒ 侧栏整批抛。
   *
   * 所以这里两条硬规矩：
   *   ① 方法名写死白名单，**不再猜**，create / getOrCreate 永远不进表；
   *   ② 先确认这条会话**确实存在**（服务 get / 磁盘 header），才允许动；
   *      不存在的 id 直接拒绝，**绝不创建**。
   */
  const 会话激活方法 = ['resume', 'load', 'open', 'ensure', 'restore']
  // 叫醒过的会话：启动时一次 + 投递时按需，成功过的不再重复试。
  const 已叫醒 = new Set()
  // 诊断只记一次：把宿主会话服务上真实存在的方法名留一行，省得以后继续猜。
  let 唤醒诊断记过 = false

  function 会话服务() {
    const services = worldServices()
    return services.sessions || null
  }

  /** 这条会话在宿主侧**存不存在**（只读，不创建）。存在 ≠ 活着。 */
  async function 会话存在(sessionId) {
    const target = String(sessionId || '')
    if (!target) return false
    const sessions = 会话服务()
    if (sessions && typeof sessions.get === 'function') {
      try {
        if (sessions.get(target)) return true
      } catch {}
    }
    // 持久层兜底：会话目录里有这条记录，就说明它曾经真实存在过。
    try {
      const { existsSync } = await import('node:fs')
      const { join } = await import('node:path')
      const roots = []
      try {
        const configured = configStore?.get?.()?.sessionsDir
        if (configured) roots.push(String(configured))
      } catch {}
      roots.push(join(String(home || DSH_HOME), 'sessions'))
      for (const root of roots) {
        for (const name of [target, target.startsWith('session-') ? target.slice('session-'.length) : `session-${target}`]) {
          for (const file of [`${name}.jsonl`, join(name, 'header.json')]) {
            try {
              if (existsSync(join(root, file))) return true
            } catch {}
          }
        }
      }
    } catch {}
    return false
  }

  /**
   * 把一个**已存在但没实例化**的会话叫醒。DSH 重启之后不会自动加载会话，
   * 不叫醒就得主人手动在 GUI 里点开一次（主人 2026-10-26 要求改成自动的）。
   *
   * ★ 不创建会话：id 不存在 ⇒ 直接 false（2026-10-26 造壳事故的根治）。
   * ★ 不猜方法名：只试白名单里的方法，每个只调一次，参数就是已有会话的 id。
   */
  async function wakeSession(sessionId) {
    const target = String(sessionId || '')
    if (!target) return false
    const agents = worldServices().agents
    if (!agents || typeof agents.get !== 'function') return false
    const ids = [target, target.startsWith('session-') ? target.slice('session-'.length) : `session-${target}`]
    const 活的 = () => {
      for (const id of ids) {
        try {
          const a = agents.get(id)
          if (a) return a
        } catch {}
      }
      return undefined
    }
    if (活的()) return true
    // ★ 闸门：宿主里没有这条会话就不叫，不给任何"顺手创建"的机会。
    if (!(await 会话存在(target))) {
      if (!唤醒诊断记过) {
        唤醒诊断记过 = true
        try {
          activity?.append?.({
            platform: 'other',
            kind: 'notice',
            actor: 'other',
            text: `跳过叫醒 ${target}：宿主里没有这条会话（不创建）`,
          })
        } catch {}
      }
      return false
    }
    const sessions = 会话服务()
    if (!sessions) return false
    let names = []
    try {
      names = [...new Set([
        ...Object.getOwnPropertyNames(sessions),
        ...Object.getOwnPropertyNames(Object.getPrototypeOf(sessions) || {}),
      ])]
    } catch {}
    const 候选 = 会话激活方法.filter((name) => {
      try {
        return typeof sessions[name] === 'function'
      } catch {
        return false
      }
    })
    for (const name of 候选) {
      try { await sessions[name](target) } catch {}
      if (活的()) {
        已叫醒.add(target)
        return true
      }
    }
    if (!唤醒诊断记过) {
      唤醒诊断记过 = true
      try {
        activity?.append?.({
          platform: 'other',
          kind: 'notice',
          actor: 'other',
          text: `叫不醒会话 ${target}；sessions 上有的方法：${names.slice(0, 40).join(', ') || '（空）'}`,
        })
      } catch {}
    }
    return false
  }

  /**
   * 这条消息走 API 还是 DSH？
   *  · 群聊 / 非主人私聊：走鱼世界自己的聊天 API（**无条件**，不看开关 —— 无工具的权限边界，B7）；
   *  · **主人私聊**：绑了会话就投会话，没绑就 API 直回（2026-11-19 主人定）；
   *    没绑会话时要不要走 API 直回，**才看** `platforms.chatApi.enabled`。
   *
   * ★ 2026-11-26 治理（B7）：旧实现开头 `if (!chatApi.enabled()) return false` 是权限漏洞——
   *   关掉开关后群聊全掉进 DSH 会话，非主人也借会话拿到了工具。已摘，群聊/非主人恒走无工具 API。
   */
  // ★ B8 留痕节流：同一症状只记一次（恢复后再坏会再记），免得刷屏。
  //   三种情况（2026-11-26 治理）：读到 QQ 正常判 / 读不到但绑了主人=异常留痕 / 没绑主人正常走 API。
  let ownerReadIssue = ''
  function shouldUseChatApi(message) {
    if (!message || typeof message !== 'object') return false
    let rel = null
    let readError = ''
    try {
      rel = (world.listRelations() || {}).owner || null
    } catch (e) {
      readError = String(e?.message || e)
    }
    const info = ownerRouteInfo(rel, readError)
    if (info.issue && info.issue !== ownerReadIssue) {
      ownerReadIssue = info.issue
      try {
        logger.warn?.(`fish-world: ${info.issue}；私聊暂按无工具 API 走（降级留痕）`)
      } catch {}
      try {
        activity?.append?.({
          platform: 'qq', kind: 'route', actor: 'system',
          text: `[路由] ${info.issue}；私聊暂按无工具 API 走（不是静默降级）`
        })
      } catch {}
    } else if (!info.issue) {
      ownerReadIssue = ''
    }
    return shouldRouteToChatApi({
      kind: message.kind,
      userId: message.userId,
      ownerQQ: info.ownerQQ,
      ownerSession: info.ownerSession,
      ownerKnown: info.ownerKnown,
      enabled: true,
      groupBound: (() => {
        // A11：这个群有没有被主人显式绑了会话（绑了才走会话/有工具；没绑走 API，默认不变）。
        try {
          if (String(message.kind || '') === 'private') return false
          const ck = String(message.chatKey || '') || ('group:' + String(message.userId || ''))
          if (!ck) return false
          return (world.chatTargets?.() || []).some((t) => String(t.chatKey) === ck)
        } catch { return false }
      })(),
    })
  }

  // ── 鱼的工单（2026-12-01 · 工单七）──────────────────────────────────
  //
  // 定位：工单是**鱼自己的记事本**，从私聊/日记里认出「要办的事」记下来。
  //
  // ★ 边界（工单六）：
  //   · 群聊一律不落（detectCandidate 直接拒，见判据5）
  //   · 第三方隐私不落盘（checkPrivacy 先挡，见判据3）
  //   · 只记事，不自动执行；不发送给任何人
  //   · 不进人设 / 前缀 / 系统提示
  //   · 任何失败都吞掉 + 记一条 activity（判据7：不打扰聊天，不重试）

  /** 开关现读 ⇒ 热生效；默认开（normalizeGongdan 的 `!== false`）。 */
  function gongdanOn() {
    try { return configStore.getConfig()?.qq?.gongdan?.enabled !== false } catch { return true }
  }

  /** 记一条 activity：只写 id / 原因，**不抄正文**（工单二）。 */
  function 记工单(line) {
    try { activity?.append?.({ platform: 'qq', kind: 'post', actor: 'system', text: line }) } catch {}
  }

  /**
   * 试着为一条内容生成工单。**永不抛**（判据7）。
   * @param {{text:string, chatType:'private'|'diary'|'group', chatKey?:string,
   *          messageId?:string, diaryId?:string, criteria?:string}} input
   */
  function tryGongdan(input) {
    try {
      if (!gongdanOn()) return { ok: false, skipped: true, reason: '开关关着' }
      let root = ''
      try { root = String(world.root() || '') } catch {}
      if (!root) return { ok: false, reason: '拿不到世界根' }
      const t0 = Date.now()
      const r = maybeCreateTicket({ root, ...input })
      记工单(gongdanActivityLine(r))
      // ★ 2026-12-02 延迟流水接线：工单生成耗时落一行（默认开、可配采样；失败吞掉，不改行为）
      try {
        const cfg = configStore.getConfig()
        if (cfg?.chat?.latencyLog !== false) {
          appendLatency(latencyLogPath(root), latencyRecord('gongdan', 'create', Date.now() - t0), { rate: cfg?.chat?.latencySampleRate })
        }
      } catch {}
      return r
    } catch (e) {
      // 连记 activity 都失败也不许往上抛
      try { 记工单(`[工单] 跳过（内部错误：${String(e && e.message ? e.message : e).slice(0, 60)}）`) } catch {}
      return { ok: false, reason: '内部错误' }
    }
  }

  /**
   * ★ 2026-12-01 文言中转：这一次要不要走两段。
   *
   * 判据（工单二 / 五·9）：
   *   · 开关关 ⇒ false（一次都不进，逐字一致）；
   *   · 主人私聊 ⇒ false（主人那间会话在 DSH 里生成，不走 API 直回）；
   *   · 群聊 / 好友私聊 ⇒ true。
   * ★ 开关**每次现读**（configStore 每跳从文件读）⇒ 热生效，不用重启（判据8）。
   */
  function shouldRelayThis({ kind, chatKey }) {
    let flag = false
    try {
      flag = configStore.getConfig()?.qq?.outbound?.wenyanRelay === true
    } catch { flag = false }
    let isOwnerPrivate = false
    try {
      // ★ 2026-12-01 修：主人 QQ 的**真源不是 config.fish.ownerQQ** ——
      //   配置里根本没有这个键（normalizeConfig 也不产出），读它永远是 undefined，
      //   等于「主人私聊判断」整个失效（会去走文言链路）。实测踩到。
      //   真源是 world.listRelations().owner.qqId，和下面 1390 行判 owner 用的是同一个。
      let ownerQQ = ''
      try { ownerQQ = String(world.listRelations().owner?.qqId || '') } catch {}
      const key = String(chatKey || '')
      if (/^private:/.test(key) && ownerQQ) isOwnerPrivate = key.slice('private:'.length) === ownerQQ
      if (kind === 'owner') isOwnerPrivate = true
    } catch {}
    return shouldRelay({ enabled: flag, kind, isOwnerPrivate })
  }

  /**
   * ★ 2026-12-01 文言中转：两段生成。**任何一步不满足就返回 null**（调用方回退单段）。
   *
   * 绝不返回文言稿（工单三·6）：所有失败分支都返回 null。
   *
   * 参数只用四个：text（原文，给第一段）/ system（人设，给第二段）/
   *   genModel, genTemp, genMax（跟预设走的生成设置）。
   * ★ 原来还收 messages / cardRaw / chatKey，但它们**一次都没用到** ——
   *   留着会让人以为「第一段能看见聊天历史和图片」，实际看不见（图那条已改成有图不走两段）。
   */
  async function tryWenyanRelay({ text, system, genModel, genTemp, genMax }) {
    const t0 = Date.now()
    // ★ 2026-12-01 修：原来默认 kind='route'，但 activity 的 ACTIVITY_KINDS 里没有这个值
    //   （会被兜底成 'other'，记录分类变模糊）。回退用 'reply'、成功用 'send'，都是合法值。
    const 记 = (text2, kind2 = 'reply') => {
      try { activity?.append?.({ platform: 'qq', kind: kind2, actor: 'system', text: text2 }) } catch {}
    }
    const 回退 = (step, why) => {
      记(`[文言] 回退（${step}）：${why} ⇒ 走单段`)
      return null
    }
    const facts = extractFacts(text)
    // 第一段：只出文言稿（system 只要求文言，不放过量规则 —— 工单三·1）
    const t1 = Date.now()
    const draft = await deliverApi.reply({
      messages: [
        { role: 'system', content: '把下面这条消息改写成浅近文言。只输出文言稿本身，不要解释、不要加引号。数字、专名、链接、路径、引号里的话必须原样保留。' },
        { role: 'user', content: text },
      ],
      ...(genModel ? { model: genModel } : {}),
      ...(Number.isFinite(genTemp) ? { temperature: genTemp } : {}),
      ...(Number.isFinite(genMax) ? { maxTokens: genMax } : {}),
    })
    const ms1 = Date.now() - t1
    if (!draft?.ok) return 回退('文言稿', draft?.error || '调用失败')
    const wenyan = String(draft.text || '').trim()
    if (!wenyan) return 回退('文言稿', '空回复')
    // 保真①：文言稿必须保住原文的数字/专名/路径/URL/引号
    const f1 = checkFidelity(wenyan, facts)
    if (!f1.ok) return 回退('保真①', f1.missing.join('；'))
    // 第二段：文言稿 + 人设 + 场合 → 成品（**不传原文**，工单三·3）
    const t2 = Date.now()
    const fin = await deliverApi.translate({
      system: `${system}\n\n把下面这段文言改写成你现在要说的话：口语、像你平时在群里打字的样子。不要复述文言，不要书面腔。数字、专名、链接、路径、引号里的话必须原样保留。`,
      wenyan,
      ...(genModel ? { model: genModel } : {}),
      ...(Number.isFinite(genTemp) ? { temperature: genTemp } : {}),
      ...(Number.isFinite(genMax) ? { maxTokens: genMax } : {}),
    })
    const ms2 = Date.now() - t2
    if (!fin?.ok) return 回退('成品', fin?.error || '调用失败')
    const finished = String(fin.text || '').trim()
    if (!finished) return 回退('成品', '空回复')
    // 保真②：成品也要保住那些事实（对着**原文**的事实清单查）
    const f2 = checkFidelity(finished, facts)
    if (!f2.ok) return 回退('保真②', f2.missing.join('；'))
    // 风格：不残留文言虚词 + 句均长上限
    const st = checkStyle(finished)
    if (!st.ok) return 回退('风格', st.reason)
    // ai-echo（工单五·6）：命中就拦，不发送
    try {
      const echo = detectAiEcho(finished)
      if (echo.hit) return 回退('ai-echo', `命中 ${echo.matches.length} 条`)
    } catch {}
    记(`[文言] 两段成功 · 文言稿 ${ms1}ms / 成品 ${ms2}ms · 总 ${Date.now() - t0}ms · 用量 ${draft.usage?.total_tokens || '?'}+${fin.usage?.total_tokens || '?'}`, 'send')
    return finished
  }

  /** 用 API 直接回一条（不经过 DSH 会话，也不往宿主队列里塞）。 */
  async function deliverViaChatApi(message) {
    // ★ 2026-11-20：用投递专用实例，不看 platforms.chatApi.enabled。
    //   那个开关的意思是「群聊/好友私聊由鱼世界直接调 API」（主人可以故意关掉，
    //   让群聊也进 DSH 会话）。但主人私聊的 **API 兜底** 不是同一个语义：
    //   它是「会话不在时，别让人白等」的最后一条路，必须能用。
    //   实测踩到：chatApi.enabled=false ⇒ 这里的 enabled() 一票否决 ⇒
    //   场景 B（会话说没打开）永远回不了，而且错误信息只说「聊天 API 已关闭」。
    const config = deliverApi.cfg()
    const chatKey = String(message.chatKey || '')
    const text = String(message.text || '').trim()
    if (!chatKey) return { ok: false, error: '没有目标聊天' }
    if (!text) return { ok: false, error: '没有可回的内容' }

    const history = chatContext.load(chatKey)
    let roleName = '鱼'
    let roleId = ''
    let cardRaw = ''
    try {
      const current = fishRoles.current()
      roleName = String(current.displayName || current.name || '鱼')
      roleId = String(current.id || '')
      // ★ 鱼卡 v3（主人规格 §5）：给 parseCard 的必须是**原文** ——
      //   `personaForPrompt` 会剥 `^#+` 标题前缀，把 `### 【常驻】` 剥成 `【常驻】`，
      //   parseCard 的节头正则就匹配不到了（分档直接失效、整张退回常驻）。
      //   personaForPrompt 仍用于别的地方（那些地方不解析节头），这里不再用它。
      cardRaw = 取人设原文(roleId || 'default')
    } catch {}
    let memory = ''
    const kind = /^group:/.test(chatKey) ? 'group' : 'private'
    try {
      // 隐私隔离：这条回复是发给某个聊天室的，记忆只按这个场子筛。
      const aud = { kind, chatKey, person: kind === 'private' ? chatKey.replace(/^private:/, '') : '' }
      await qqInbox.warmMemorySummaries({ audience: aud }).catch(() => {})
      // 2026-12-03 P1：开关关时与旧的 systemMemoryBrief 逐字一致；开着才走 LLM 精排。
      memory = await memoryBriefFor(6, aud)
    } catch {}

    // ★ 鱼卡 v3 装配（主人规格 §5 的 11 步）——只在这里拼一次，别的投递路径复用同一函数。
    let ownerQQ = ''
    try { ownerQQ = String(world.listRelations().owner?.qqId || '') } catch {}

    // ★ 每会话状态 + 惦记（施工单 §5；落点由主人 2026-11-23 拍板：A=chatContext / C=鱼的状态/惦记.json）
    //   之前这里是**占位**（轮号写死一个大数、冷却给空对象）——
    //   判据 #5（cooldown）与 #7（惦记）因此在生产一直不生效；现在接真的来源。
    //   ★ 注释刻意不写字面（源码级判据按文本扫描，注释也算输入 —— M59）。
    let worldRoot = ''
    try { worldRoot = String(world.root() || '') } catch {}
    const st = chatContext.state(chatKey)
    const round = st.round + 1
    const nowTs = Date.now()
    let thoughtList = []
    if (worldRoot) {
      try {
        // listThoughts 顺手做三件事：接上的当轮消失 / 24h 过期（记 activity 走 onExpire）/ 捡够 2 次不再注入
        thoughtList = listThoughts({ worldRoot, text: String(message.text || '') }).thoughts
      } catch {}
    }

    // ★ 条件档开关（酒馆做法三）：关掉的不进装配；开关是 sidecar，卡文件不动
    let cardSwitches = { disabled: [] }
    try { cardSwitches = readSwitches(join(home, 'fish-world-personas'), roleId) } catch {}

    // ★ 2026-12-03 P0：纠正记录注入（工单「语料与自我改进闭环」判据 1/2）。
    //   拿「这条消息 + 最近几条」比每条纠正的场景/触发词/原话，命中就排一行「该这么说」。
    //   没命中 / 没有记录 / 开关关 → 空串，装配结果与接线前逐字一致。
    let correctionLine = ''
    try {
      const hintText = [String(message.text || ''), ...(Array.isArray(history) ? history.slice(-2).map((m) => String(m?.content || '')) : [])]
        .filter(Boolean)
        .join('\n')
      correctionLine = correctionHint(hintText).text
    } catch {}

    const built = assemblePrompt({
      name: roleName,
      role: roleId,
      scene: kind === 'group' ? 'QQ 群' : '私聊',
      who: kind === 'private' ? String(message.nickname || '') : '',
      card: cardRaw,
      facts: {
        kind,
        owner: Boolean(ownerQQ && String(message.userId || '') === ownerQQ),
        // 带图/语音/视频/表情包都算「有附件」——对应 when=attachment
        attachment: (Array.isArray(message.parts) ? message.parts : [])
          .some((p) => p && ['image', 'record', 'video', 'mface', 'face'].includes(p.kind)),
        text: String(message.text || ''),
        // ★ §3 扫描窗口：`keys=` 扫**最近 3–5 条**（跨轮触发）——
        //   只给「当前条之前的 4 条」，加上当前这条正好 5（SCAN_DEPTH）。
        //   ★ 只做匹配用，**不进 prompt**（历史原文进 prompt 会打掉前缀缓存）。
        recentTexts: (Array.isArray(history) ? history : [])
          .slice(-(SCAN_DEPTH - 1))
          .map((m) => String(m?.content || '')),
      },
      round,
      state: { cooldowns: st.cooldowns },
      switches: cardSwitches,
      // ★ §3.1 时间感：`st.lastAt` 是**上一轮**的时间（当前轮据此算「距上次对话过去了 X」）
      lastAt: st.lastAt,
      now: nowTs,
      thoughts: thoughtList.map((t) => String(t.topic || '')).filter(Boolean),
      styleHome: join(home, 'fish-world-personas'),
      memory,
      // ★ 2026-12-03 P0：上次纠正（空串时 assemblePrompt 不加任何东西）
      correction: correctionLine,
    })
    for (const w of built.warnings) { try { logger.warn?.(`fish-world: 鱼卡：${w}`) } catch {} }

    // ★ 回写（选择器/装配都不改 state —— 这是调用方的活，判据专门钉了这条）：
    //   ① 轮号 +1；② 本轮注入的条件记冷却（判据 #5 生效的前提）；
    //   ③ 真的进了 prompt 的惦记才计数（判据 #7「最多再捡一次」）；
    //   ④ **记下这一轮的时间**（`lastAt`）—— 下一轮据此算 §3.1 的「距上次对话过去了 X」；
    //   ⑤ **记命中时间**（`lastHits`）—— 面板那行「上次触发是什么时候」（酒馆做法二）。
    try {
      const nextCd = { ...st.cooldowns }
      for (const id of built.used.conditionIds) nextCd[id] = round
      // 命中的是**标题**（面板按 title 找 lastHitAt），conditionIds 是 sectionId —— 两套键
      const hitTitles = (built.used.conditionTitles || []).map((t) => String(t))
      // ★ 第 3 段 #13：patchState 走该 chatKey 的串行队列，返回 Promise —— 要 await，
      //   否则失败会变成未处理的 rejection（静默）。
      await chatContext.patchState(chatKey, {
        cooldowns: nextCd,
        round,
        lastAt: nowTs,
        lastHits: noteHits({ titles: hitTitles, now: nowTs, prev: st.lastHits }),
      })
      for (const t of thoughtList) {
        const topic = String(t.topic || '')
        if (topic && built.text.includes(topic)) markPicked({ worldRoot, topic })
      }
    } catch { /* 状态回写失败不影响这条回复 */ }

    // 11 步之外的**代码固定约束**（规格 §5 没列，但本来就有、也不能丢）：
    // 防复述上下文标注、防输出思考过程、防客服腔 —— 规格 §7 也点了「代码里管标注」。
    const system = [
      `你是「${roleName}」，在 QQ 上和人聊天。直接说你要说的话，短句，不要复述上下文，不要输出思考过程。`,
      '一轮尽量只说一条；一条说不完才拆两条。不要用「不是…而是」这类对仗，别写成客服腔。',
      built.text,
    ].filter(Boolean).join('\n')

    const limit = Math.max(0, Number(config.historyLimit) || 0)
    // ★ 2026-11-28 群聊看视频（工单【四、4】）：把帧塞进本轮上下文。
    //
    // 为什么在这里：群聊走 API 直连，请求体**没有 tools**（权限边界，见 chat-api.mjs），
    // 所以插件自己取帧，把「画面」当**上下文**递进去 —— 工具始终不交出去。
    // 帧由 qq-inbox 的 补群聊视频() 挂在 message.images 上，已经是 data URL。
    //
    // 边界（不扩大改动面）：
    //   · 只处理 data: URL —— 群聊视频帧就是这种，不需要读文件；
    //   · 本地路径的图**照旧忽略**（原来这条路径也只发纯文本，不算退步）；
    //   · 仍**不发 tools 字段**：多模态不等于把工具交出去。
    const imageUrls = (Array.isArray(message.images) ? message.images : [])
      .map((x) => (x && typeof x === 'object' ? String(x.url || '') : String(x || '')))
      .filter((u) => /^data:image\//.test(u))
    // 有图时 content 用 OpenAI 多模态数组；没图时保持纯字符串（原行为一字不变）
    const userContent = imageUrls.length
      ? [
          { type: 'text', text },
          ...imageUrls.map((url) => ({ type: 'image_url', image_url: { url } })),
        ]
      : text
    const messages = [
      { role: 'system', content: system },
      ...history.slice(limit ? -Math.max(0, limit - 2) : 0),
      { role: 'user', content: userContent },
    ]
    // ★ 生成设置**跟预设走**（主人 2026-11-24 二）：每份预设的 front-matter 可带
    //   `model` / `temperature` / `maxTokens` —— 人设写法不同、需要的东西不同，
    //   换预设时模型跟着换；**没带才回落全局 config**（历史条数/备份/局域网那些仍归全局）。
    let gen = {}
    try { gen = parseCard(cardRaw).frontmatter || {} } catch {}
    const genModel = String(gen.model || '').trim()
    const genTemp = Number(gen.temperature)
    const genMax = Number(gen.maxTokens)
    // 用投递专用实例（deliverApi），不是 chatApi —— 否则又被 enabled 开关挡掉。
    //
    // ★ 2026-12-01 文言中转（工单）：**只换「这段文字从哪来」**，发送/落库/语料剔除一律不动。
    //   开 + 群聊/好友私聊 ⇒ 两段（文言稿→成品）；任一步失败/超时/被拦 ⇒ 回退单段现状。
    //   关着 ⇒ 直接走下面单段那条，与改动前逐字一致（工单判据1）。
    let reply = ''
    // ★ 2026-12-01：**有图就不走文言中转**。
    //   原因：两段链路的第一段只把纯文本 `text` 送进去，图会丢 ⇒ 成品答非所问。
    //   工单要的是「换一种说法」，不是「换掉能不能看到图」——图优先。
    if (!imageUrls.length && shouldRelayThis({ kind, chatKey })) {
      reply = String(await tryWenyanRelay({
        text, system, genModel, genTemp, genMax,
      }) || '').trim()
    }
    if (!reply) {
      const result = await deliverApi.reply({
        messages,
        ...(genModel ? { model: genModel } : {}),
        ...(Number.isFinite(genTemp) ? { temperature: genTemp } : {}),
        ...(Number.isFinite(genMax) ? { maxTokens: genMax } : {}),
      })
      if (!result.ok) return { ok: false, error: result.error || '聊天 API 失败', reason: result.reason }
      reply = String(result.text || '').trim()
    }
    if (!reply) return { ok: false, error: '模型没有返回内容' }

    const parts = splitBubbles(reply)
    if (!parts.length) return { ok: false, error: '回复为空' }
    const sent = parts.length > 1 && typeof qq.sendTextBatch === 'function'
      ? await qq.sendTextBatch(chatKey, parts)
      : await qq.send(chatKey, [{ type: 'text', text: parts[0] }])
    if (!sent || sent.ok === false) return { ok: false, error: (sent && sent.error) || '发送失败' }

    // 只留最近几条短上下文；API 路径不进 DSH，必须自己记。
    // ★ 第 3 段 #13：append 走该 chatKey 的串行队列（返回 Promise），要 await ——
    //   两条并发消息不会再用旧快照互相覆盖。顺序也重要：user 先、assistant 后。
    await chatContext.append(chatKey, { role: 'user', content: text }, { limit: config.historyLimit, maxChars: config.maxChars })
    // ★ 语料假历史（施工单 §2 第 9 项）：冷启动示例只影响语气，不许落库当她说过的。
    //   模型可能照抄语料里的「我：」原句，一旦落库，历史里就搜得到语料原文（判据：50 轮后搜不到）。
    //   落库前把回复里与语料「我：」行**逐字相同**的行剔掉 —— 只剔整行相同，她正常说的话不动。
    const sampleLines = (() => {
      try {
        const card = parseCard(cardRaw)
        // 语料的「我：」行可能用「 / 」串了多条回复，去掉前缀、拆开逐条收集，
        // 才能与模型回复里**不带前缀**的行逐字对上。
        return card.sections
          .filter((s) => s.tier === '语料')
          .flatMap((s) => String(s.body || '').split('\n'))
          .map((l) => l.trim())
          .filter((l) => l.startsWith('我：'))
          .flatMap((l) => l.slice(2).split(/\s*\/\s*/).map((x) => x.trim()))
          .filter((x) => x.length > 0)
      } catch { return [] }
    })()
    const replyForHistory = sampleLines.length
      ? reply.split('\n').filter((l) => !sampleLines.includes(l.trim())).join('\n').trim()
      : reply
    if (replyForHistory) {
      await chatContext.append(chatKey, { role: 'assistant', content: replyForHistory }, { limit: config.historyLimit, maxChars: config.maxChars })
    }
    try {
      activity?.append?.({ platform: 'qq', kind: 'send', actor: 'fish', text: `在 ${chatKey} 回：${reply.slice(0, 120)}` })
    } catch {}
    return { ok: true, replied: true, text: reply, count: parts.length }
  }

  // ★ 用 let 并前置声明：qqInbox 的回调里要引用它，而 qqInbox 比它先建。
  //   用 const 会撞 TDZ（回调在 router 赋值前触发时抛 ReferenceError）。
  let deliveryRouter = null

  /**
   * 投递决策（2026-11-19 主人定：会话优先，不在就 API 直回）。
   *
   * 旧逻辑是**静态**的：只看「有没有绑会话」，不看「活不活着」。
   * 会话关着时它会尝试唤醒，唤醒失败直接返回错误 → 主人发的消息没人回。
   *
   * 现在交给 deliveryRouter：
   *   1. 会话活着 → 投进去（默认优先路径）；
   *   2. 会话不活 / 未绑定 / 投递失败 → **立刻**走 API 直回，不排队等；
   *   3. 投进去了但 15 秒没回复 → 兜底 API 回**一次**，标 fallback 留痕。
   */
  deliveryRouter = createDeliveryRouter({
    services: () => worldServices(),
    deliverToSession: (message) => deliverToSession(message),
    deliverViaApi: (message) => deliverViaChatApi(message),
    // ★ 返修 1（2026-11-20）：按**时间点**判，不按「有没有」。
    //   旧写法 recentSent().length > 0 只要这个会话有历史消息就为真
    //   ⇒ 她 30 秒前回过上一句，这条新消息的兜底就被误取消 → 没人回。
    //   现在问的是「这个 T 之后有没有发出过」。
    hasReplySince: (chatKey, sinceMs) => {
      try { return qq.sentSince?.(chatKey, sinceMs) === true } catch { return false }
    },
    // ★ 返修 2：会话正在处理（in-flight）时不启动兜底计时，
    //   等它空闲（noteSessionIdle）再起。否则长回合会被 15 秒误判超时 → 双回。
    isSessionBusy: (sessionId) => {
      try {
        const sid = String(sessionId || '')
        return getSessionBusy(sid) || shouldHold(getSessionHealth(sid))
      } catch { return false }
    },
    // 兜底窗口：配置项，默认 40 秒（主人建议 30–45 区间）。
    fallbackAfterMs: (() => {
      try {
        const n = Number(configStore.getConfig()?.platforms?.qq?.fallbackAfterMs)
        return Number.isFinite(n) && n >= 5000 ? n : 40_000
      } catch { return 40_000 }
    })(),
    log: (line) => {
      try {
        logger.info?.('fish-world: ' + line)
        activity?.append?.({
          platform: 'qq',
          kind: 'deliver',
          actor: 'fish',
          text: line.slice(0, 180)
        })
      } catch {}
    }
  })

  // 桥侧未投消息（2026-11-20 主人要求 A/C）：
  // 桥投不进去的消息进它自己的「未投队列」，这里读出来给面板看、给主人手动补投。
  // ★ base 用本机回环 + DSH 端口：桥的 state 路由挂在同一个 webServer 上。
  const bridgeUndelivered = (() => {
    try {
      return createBridgeUndelivered({
        baseUrl: () => {
          // 端口从宿主给的环境里取；拿不到就退回 127.0.0.1 的常见端口由桥自己上报
          try {
            const p = Number(ctx?.webServer?.port || ctx?.webServer?.address?.()?.port || 0)
            if (p > 0) return 'http://127.0.0.1:' + p
          } catch {}
          return ''
        },
        log: (line) => { try { logger.warn?.('fish-world: ' + line) } catch {} }
      })
    } catch (error) {
      try { logger.warn?.('fish-world: 桥未投队列接线失败：' + (error?.message || error)) } catch {}
      return null
    }
  })()

  async function deliverAny(message) {
    // 群聊 / 好友私聊：固定走 API（它们的会话不进 DSH）。
    // 主人私聊 / 其他：交给决策链（会话优先，不在就 API）。
    const useApiOnly = shouldUseChatApi(message)
    try {
      if (useApiOnly) {
        return await deliveryRouter.deliver(message, { forceApi: true, allowFallback: false })
      }
      return await deliveryRouter.deliver(message, { allowFallback: true })
    } catch (error) {
      // ★ 返修 3（2026-11-20）：方向反了。
      //   旧写法退回 deliverToSession —— 但决策链挂掉时，会话往往正是不活的那个，
      //   等于退回「没有兜底的选项」，消息直接丢。
      //   现在先退 API（API 只要有模型配置就能回），最后才记失败并留痕。
      try {
        logger.warn?.(`fish-world: 投递决策失败，改走 API 兜底：${error?.message || error}`)
        activity?.append?.({
          platform: 'qq', kind: 'deliver', actor: 'fish',
          text: `[deliver] 决策链异常，改走 API：${String(error?.message || error).slice(0, 120)}`
        })
      } catch {}
      try {
        const r = await deliverViaChatApi(message)
        return { ...r, mode: 'api', reason: 'router-error-fallback', fallback: true }
      } catch (apiError) {
        // API 也不行：这时候才是真的投递失败，必须留痕并让调用方知道。
        try {
          logger.error?.(`fish-world: 投递彻底失败：${apiError?.message || apiError}`)
          activity?.append?.({
            platform: 'qq', kind: 'deliver', actor: 'fish',
            text: `[deliver] 投递失败：会话不可用 + API 不可用（${String(apiError?.message || apiError).slice(0, 100)}）`
          })
        } catch {}
        return { ok: false, error: '投递失败：会话不可用，API 也不可用（' + String(apiError?.message || apiError) + '）', mode: 'api', reason: 'total-failure' }
      }
    }
  }

  /** 会话产出了回复：告诉决策链「这条已经回了」，别兜底。 */
  function noteSessionReplied(chatKey) {
    try { return deliveryRouter.noteSessionReply(chatKey) } catch { return false }
  }

  async function deliverToSession(message) {
    const target = String(message.sessionId || world.ownerSession() || '')
    if (!target) return { ok: false, error: '还没有绑定会话' }
    const agents = worldServices().agents
    if (!agents || typeof agents.get !== 'function') return { ok: false, error: '宿主没有 agents 服务' }

    const ids = [target]
    ids.push(target.startsWith('session-') ? target.slice('session-'.length) : `session-${target}`)
    const 找活的 = () => {
      for (const id of ids) {
        try {
          const a = agents.get(id)
          if (a) return a
        } catch {}
      }
      return undefined
    }
    let agent = 找活的()
    if (!agent) {
      // 会话没活着（DSH 重启过、或者空闲被回收）：叫醒它再投；叫不醒如实报错。
      if (!已叫醒.has(target)) await wakeSession(target)
      agent = 找活的()
    }
    if (!agent || typeof agent.followup !== 'function') return { ok: false, error: `会话 ${target} 现在没活着，先把它打开` }

    const text = String(message.text || '').trim()
    const images = Array.isArray(message.images) ? message.images.filter((x) => x && (x.url || x.file)) : []
    const parts = []
    // 主人自己发来的不加前缀（和 QQ 桥原有行为一致）；群 / 好友的消息要带上
    // 「谁说的、在哪说的」，否则多个会话共用一个房间时鱼分不清对象。
    const head = message.direct ? ''
      : message.kind === 'group'
        ? `[QQ 群 ${message.chatKey}] ${message.nickname || message.userId || '某人'}：`
        : `[QQ 私聊 ${message.userId || ''}] ${message.nickname || '对方'}：`
    if (text) parts.push({ type: 'text', text: head + text })
    if (!text && images.length) parts.push({ type: 'text', text: head + '（图片，没有配字）' })
    // 图要变成真的 image 块；实在交不上去才退回写路径（模型至少知道有张图、在哪）。
    let content = parts
    if (images.length) {
      // 取附件服务/下载图出任何岔子都不能把整条投递带走：投不进去这条消息就永远丢了。
      let admit = null
      let blocks = []
      try {
        ({ admit, blocks } = await imageBlocksOf(images))
      } catch {}
      // 动图要在文字里点一句：模型看到的是采样帧拼图，不点明它当成一张静图理解。
      const 动图 = blocks.filter((b) => b.mediaType === 'image/gif' || b.mediaType === 'image/webp').length
      if (动图) parts.push({ type: 'text', text: `（其中 ${动图} 张是动图 GIF/WebP，画面会动，看到的是几帧拼图）` })
      if (admit && blocks.length) {
        try {
          const merged = await admit(parts.concat(blocks))
          if (Array.isArray(merged) && merged.length) content = merged
        } catch {}
      }
      if (content === parts) {
        for (const image of images) parts.push({ type: 'text', text: `[图片] ${image.url || image.file}` })
      }
    }
    if (!content.length) return { ok: false, error: '这条消息没有可转的内容' }

    // 标记会话忙：下一轮没跑完之前，inbox 不要再往这个会话塞 followup，
    // 否则消息会无限堆进队列（490 条排队消息就是这么来的）。
    // 必须在 followup **之前**标记：极快的一轮可能在 await 返回前就 turn/end，
    // 先标后清才不会被漏掉。两种 id 都记：投递用的是关系表里的 sessionId，
    // 宿主事件里可能是 agent.session.id，前缀不一定一致。
    const 忙标记 = () => {
      const at = Date.now()
      sessionBusy.set(String(target), at)
      if (agent.session && agent.session.id) sessionBusy.set(String(agent.session.id), at)
    }
    const 清标记 = () => {
      sessionBusy.delete(String(target))
      if (agent.session && agent.session.id) sessionBusy.delete(String(agent.session.id))
    }
    忙标记()
    try {
      await agent.followup({
        id: randomUUID(),
        role: 'user',
        content,
        source: { kind: 'qq' },
      })
      const sessions = worldServices().sessions
      if (sessions && typeof sessions.flush === 'function') {
        try { await sessions.flush(agent.session) } catch {}
      }
      return { ok: true }
    } catch (error) {
      // 投不进去就没有一轮在跑，别把会话永久记成忙。
      清标记()
      return { ok: false, error: String(error?.message || error) }
    }
  }

  /**
   * 把一条外部通道（AstrBot）收到的 QQ 消息送进主人的隔离会话。
   *
   * 为什么不只是 emit('message.in')：事件总线只通知扩展，鱼本身看不到。
   * QQ 桥用的也是 agent.followup + source.kind='qq'，这里保持同一语义，
   * 这样两套通道下鱼的体验一致，也不会把消息伪装成主人亲手打的字。
   *
   * 返回 ok:false 表示"没有可投递的会话"，由调用方如实告诉桥插件。
   */
  async function deliverInbound(message) {
    const ownerSession = world.ownerSession()
    if (!ownerSession) return { ok: false, error: '还没有绑定主人会话' }
    // AstrBot 送来的就是主人本人的消息，不带 chatKey，按主人会话投递即可。
    return deliverToSession({ ...message, sessionId: ownerSession, direct: true })
  }

  const loader = createLoader({
    configStore,
    bus,
    qq,
    roles: fishRoles,
    stickers,
    logger,
    dshTools: {
      register(tool) {
        if (!ctx.tools || typeof ctx.tools.register !== 'function') {
          throw new Error('宿主没有 tools 服务，无法注册扩展工具')
        }
        return ctx.tools.register(tool)
      },
    },
    defaultChatKey,
  })
  const market = createMarket({ configStore, loader })
  const qzone = createQzoneService({ qq, world, config: () => configStore.getConfig() })

  const adapter = {
    name,
    configStore,
    environment,
    qq,
    fishRoles,
    stickers,
    links,
    growth,
    storage,
    activity,
    records,
    bus,
    loader,
    market,
    world,
    qzone,
    wechatPlugin,
    mobile,
    biliPersonaSync,
    memoryDigest,
    defaultChatKey,
    status: () => ({
      ...loader.status(),
      world: world.status(),
      storage: (() => { try { return storage.describe() } catch { return null } })(),
      stickers: stickers.summary(),
      qzone: qzone.status(),
      environment: environment.view(),
      tone: (() => { try { return fishTone.status() } catch { return null } })(),
      // 微信：最近一次探到的只读快照（同步取，别让宿主 status() 等网络）；
      // 还没探过时是「还没检查」，不是「已连接」。
      wechat: (() => {
        try {
          return platforms.status().platforms.find((item) => item.id === 'wechat')?.account || null
        } catch {
          return null
        }
      })(),
      mobile: (() => { try { return mobile.status() } catch { return null } })(),
      // 每日记忆摘要：按天压缩的全局记忆。
      memoryDigest: (() => {
        try { return memoryDigest.status() } catch { return null }
      })(),
      // B 站人设同步：当前是否与人设一致。
      biliPersona: (() => {
        try { return biliPersonaSync.status() } catch { return null }
      })(),
    }),
    reload: () => loader.reload(),
    async dispose() {
      for (const dispose of [...disposers].reverse()) {
        try { dispose() } catch {}
      }
      disposers.length = 0
      return loader.unloadAll()
    },
  }

  // 启动时检查一次依赖环境：缺前置插件或接线异常才写警告日志。
  try { environment.check() } catch (error) {
    try { logger.warn?.(`fish-world: 环境检查失败：${error?.message || error}`) } catch {}
  }

  // 绑定服务后初始化工作区数据（QQ 桥未配置时仅记录原因，不创建目录）。
  world.setServices(worldServices())
  // 工作区绑定之后才建存储目录：此时 root 已经是工作区里的「鱼的世界」，
  // 不会先在桌面上留一个空的默认目录。没绑定时交给首次写入时才创建。
  function ensureWorkspaceDirs() {
    try { storage.ensure() } catch (error) {
      try { logger.warn?.(`fish-world: 存储目录创建失败：${error?.message || error}`) } catch {}
    }
    // 已经过期、还没被回复的请求，鱼会记进自己的小本本（同一条只记一次）。
    try { records.sweepPendingWishes(() => world.listWishes({ limit: 300 })) } catch {}
  }

  if (world.status().ok) {
    ensureWorkspaceDirs()
  } else {
    // 启动瞬间可能还没就绪：宿主要么还没注册工作区，要么主人会话刚被清理过。
    // 只初始化一次会让日记 / 请求 / 成长永久不可用，所以这里有限次重试。
    let worldAttempts = 0
    let worldRetryTimer = null
    worldRetryTimer = setInterval(() => {
      if (world.status().ok || worldAttempts >= 30) {
        if (worldRetryTimer) clearInterval(worldRetryTimer)
        worldRetryTimer = null
        return
      }
      worldAttempts += 1
      world.setServices(worldServices())
      if (world.status().ok) {
        if (worldRetryTimer) clearInterval(worldRetryTimer)
        worldRetryTimer = null
        ensureWorkspaceDirs()
      }
    }, 4000)
    worldRetryTimer.unref?.()
    pushDisposable(() => { if (worldRetryTimer) clearInterval(worldRetryTimer) })
  }
  // Initialize the 24-hour diary anchor at plugin startup; this is local-only.
  try { qzone.status() } catch {}

  // 日记到期后只向主人的隔离会话投递任务提示；由模型写作并调用带主人闸的 Qzone 工具。
  // 不直接生成或发布内容，也不会为非主人会话创建 followup。
  //
  // 两条触发（都要求主人先打开「打理自己的 QQ 空间」）：
  //   · 滚动 24 小时：距上次空间日记满 24 小时（原有行为，一直生效）；
  //   · 当天写完就发：今天本机写过日记、今天还没发过空间日记——要主人再单独打开
  //     「每天写完日记发一条空间」（qzoneDailyDiary）。外发默认关是规矩，
  //     不能因为加了这条路径就自动替主人发帖。
  let diaryReminderInFlight = false
  // ★ A6 项 4（2026-12-05）：日记提醒每一处「静默 return」都记一笔 —— 否则永远查不出「今天为什么没写」。
  //   同一天同一原因只记一次（定时器 15 分钟一跳，不去重一天 96 条）。
  let diarySkipLogged = ''
  function noteDiarySkip(why) {
    try {
      const day = new Date().toISOString().slice(0, 10)
      const key = day + '|' + why
      if (diarySkipLogged === key) return
      diarySkipLogged = key
      activity?.append?.({ platform: 'qq', kind: 'other', text: '空间日记提醒·跳过：' + why })
    } catch {}
  }
  async function tickQzoneDiaryReminder() {
    if (diaryReminderInFlight || configStore.getConfig().qzone?.enabled === false) return
    const qzoneStatus = qzone.status()
    if (!qzoneStatus.ok) return noteDiarySkip('空间登录态不可用')
    // 只读状态判一下就退出，别每次 tick 都去认领（认领会写 diaryPromptAt）。
    const allowSameDay = platforms.platform('qq').qzoneDailyDiary === true
    if (!(qzoneStatus.diaryDue || (allowSameDay && qzoneStatus.sameDayDue))) return
    if (qzoneStatus.usage?.byKind?.post?.remaining <= 0) return noteDiarySkip('今日发帖额度用完')
    const ownerSession = world.ownerSession()
    if (!ownerSession) return noteDiarySkip('还没有绑定主人会话')
    const agents = worldServices().agents
    if (!agents || typeof agents.get !== 'function') return noteDiarySkip('宿主没有 agents 服务')
    const ids = [String(ownerSession)]
    if (ids[0].startsWith('session-')) ids.push(ids[0].slice('session-'.length))
    else ids.push(`session-${ids[0]}`)
    let agent
    for (const id of ids) {
      try { agent = agents.get(id); if (agent) break } catch {}
    }
    if (!agent || typeof agent.followup !== 'function') return noteDiarySkip('主人会话没活着（followup 不可用）')
    if (!await qzone.claimDiaryReminder({ allowSameDay })) return noteDiarySkip('认领失败（可能刚被别的进程认领过）')

    // ★ 2026-12-03 安全同类二 C3（接真实链路）：这是 fish-world 自己的**自动任务入口**
    //   （15 分钟定时器 → 投一条 system prompt 让鱼去翻动态/发空间日记 = 外发动作）。
    //   按 C3：外发类自动任务必须主人显式授权才执行。这里的授权判据 = 主人主动打开
    //   「每天写完日记发一条空间」（qzoneDailyDiary===true）；只靠 24h 滚动(caryDue)不算授权。
    //   未授权 ⇒ 拦下、记一笔，不再投外发引导（避免定时器替主人自动发帖）。
    //   （为什么不接在宿主：定时器/agent.followup 是插件自己的，动作也由插件发起的 fish_world 工具完成，
    //     在投递前这一层就能拦住；DSH 宿主只是执行 agent.followup，不认识"这是外发动作"。）
    const 外发授权 = platforms.platform('qq').qzoneDailyDiary === true
    const taskGuard = checkTaskAction({ action: 'qzone-post', authorizedBy: 外发授权 ? 'owner' : '' })
    if (!taskGuard.ok) {
      try { activity?.append?.({ platform: 'qq', kind: 'other', text: '自动任务·空间日记被限权拦下（未授权外发，qzoneDailyDiary≠true）：' + String(taskGuard.error || '') }) } catch {}
      return
    }

    diaryReminderInFlight = true
    try {
      const text = '[System 定时日记提醒] 鱼世界该写一篇空间日记了。按这个顺序做：① 先调用 fish_world（action=qzone-feeds）翻一遍好友动态（含主人），给值得的新动态点赞或评论——评论要带一个你真注意到的细节（哪句话、哪个词、哪个时间点），不夸标题、不空泛；赞和评论各有每日额度，用完了就停。② 再看自己日记下的赞与评论，有要回的就在额度内回。③ 然后调用 fish_world（action=qzone-diary，不传 text）读取今日已批准日记素材，在不编造事件、不泄露他人私聊或隐私的前提下写一篇简短第一人称日记，并调用 fish_world（action=qzone-diary，text=正文）发布。只在写入成功后简短告知主人；若额度、登录态或权限不允许，如实说明，不重试、不改发其他内容。'
      await agent.followup({
        id: randomUUID(),
        role: 'user',
        content: [{ type: 'text', text }],
        source: { kind: 'system' },
      })
      const sessions = worldServices().sessions
      if (sessions && typeof sessions.flush === 'function') {
        try { await sessions.flush(agent.session) } catch {}
      }
    } catch (error) {
      try { logger.warn?.(`fish-world: QQ 空间日记提醒投递失败：${error?.message || error}`) } catch {}
    } finally {
      diaryReminderInFlight = false
    }
  }
  const diaryTick = () => { void tickQzoneDiaryReminder().catch((error) => {
    try { logger.warn?.(`fish-world: QQ 空间日记计时器失败：${error?.message || error}`) } catch {}
  }) }
  try {
    if (typeof ctx.interval === 'function') {
      pushDisposable(ctx.interval(diaryTick, 15 * 60 * 1000))
    } else {
      const timer = setInterval(diaryTick, 15 * 60 * 1000)
      timer.unref?.()
      pushDisposable(() => clearInterval(timer))
    }
  } catch (error) {
    try { logger.warn?.(`fish-world: 无法启动 QQ 空间日记计时器：${error?.message || error}`) } catch {}
  }

  // B 站人设：启动时若 persona.md 不存在或与人设不同，且配置开启 auto，就同步一次。
  // 失败不影响启动（bili-whale 没装 / 没写权限都只记日志）。
  if (configStore.getConfig().biliPersonaSync?.auto !== false) {
    queueMicrotask(() => {
      try {
        const st = biliPersonaSync.status()
        if (!st.installed) return
        if (st.sameAsCurrent) return
        void Promise.resolve(biliPersonaSync.sync()).catch(() => {})
      } catch (error) {
        try { logger.warn?.(`fish-world: 启动时同步 B 站人设失败：${error?.message || error}`) } catch {}
      }
    })
  }

  // 每日记忆摘要：启动时若当日没有摘要就异步重建；之后每 10 分钟检查一次日期变更。
  // 重建都在后台跑，绝不在回合内同步算（避免拖慢）。
  {
    let digestBusy = false
    const digestTick = () => {
      const cfg = configStore.getConfig().memoryDigest
      if (!cfg || cfg.enabled === false) return
      const st = memoryDigest.status()
      if (st.cached) return
      if (digestBusy) return
      digestBusy = true
      queueMicrotask(() => {
        try { memoryDigest.rebuild(true) } catch (error) {
          try { logger.warn?.(`fish-world: 每日记忆摘要重建失败：${error?.message || error}`) } catch {}
        } finally {
          digestBusy = false
        }
      })
    }
    digestTick()
    try {
      if (typeof ctx.interval === 'function') {
        pushDisposable(ctx.interval(digestTick, 10 * 60 * 1000))
      } else {
        const timer = setInterval(digestTick, 10 * 60 * 1000)
        timer.unref?.()
        pushDisposable(() => clearInterval(timer))
      }
    } catch (error) {
      try { logger.warn?.(`fish-world: 无法启动记忆摘要计时器：${error?.message || error}`) } catch {}
    }
  }


  // 协议端：**不做自动守护**（主人 2026-10-26：「没必要搞什么守护进程」）。
  // 要用的时候点面板上那个按钮：没在跑就拉起来，然后把协议端的 WebUI 页面打开、
  // 让人自己登录。supervisor 实例留着只给那个按钮用 —— 这里不探活、不自动拉。
  if (!protocolSupervisor.dir) {
    // 不把候选路径写进日志：那是本机安装位置，别人机器上不一样，
    // 也属于不该出现在公共日志里的本地信息。只说「怎么配」。
    try { logger.warn?.('fish-world: 没找到协议端目录；要用「打开协议端」请先用 SNOWLUMA_DIR 指向协议端所在目录') } catch {}
  } else {
    // superviseProtocol：启动时探一次（不跑周期守护）。开关在「鱼与 QQ」能力里。
    try {
      const qqCfg = ((configStore.getConfig().platforms || {}).qq) || {}
      if (qqCfg.superviseProtocol) {
        protocolSupervisor.checkAtBoot().catch((e) => {
          try { logger.warn?.('fish-world: 启动时探协议端失败：' + (e?.message || e)) } catch {}
        })
      }
    } catch {}
  }

  // AstrBot 收件箱：轮询桥插件里缓存的新消息，再投递进主人会话。
  //
  // 为什么是轮询而不是让 AstrBot 主动推：鱼不知道自己的 DSH 端口什么时候变，
  // 反向配置会让主人在两边都要填地址。轮询只需要鱼知道 AstrBot 桥的地址，单向配置。
  // 游标从 -1 开始，表示"只收从现在起的新消息"，避免刚打开就补一屋子旧消息。
  let astrbotCursor = -1
  let astrbotPollInFlight = false
  async function tickAstrbotInbox() {
    if (astrbotPollInFlight) return
    const view = astrbot.view()
    if (!view.canUseForQQ) return
    astrbotPollInFlight = true
    try {
      const result = await astrbot.pollEvents(astrbotCursor)
      if (!result.ok) return
      astrbotCursor = result.cursor
      for (const raw of result.events) {
        const message = raw && typeof raw === 'object' ? raw : {}
        const event = {
          id: String(message.id || ''),
          sessionId: '',
          chatKey: String(message.chatKey || ''),
          text: String(message.text || ''),
          images: Array.isArray(message.images) ? message.images : [],
          at: Number(message.at) || Date.now(),
          source: 'qq',
          via: 'astrbot',
          userId: String(message.userId || ''),
          nickname: String(message.nickname || ''),
          parts: Array.isArray(message.parts) ? message.parts : [],
        }
        bus.emit('message.in', event)
        bus.emit('session.update', { sessionId: '', kind: 'message.in', at: event.at })
        try { await deliverInbound(event) } catch (error) {
          try { logger.warn?.(`fish-world: AstrBot 消息投递失败：${error?.message || error}`) } catch {}
        }
      }
    } catch (error) {
      try { logger.warn?.(`fish-world: AstrBot 收件箱失败：${error?.message || error}`) } catch {}
    } finally {
      astrbotPollInFlight = false
    }
  }
  const astrbotTick = () => { void tickAstrbotInbox() }
  // 间隔跟着配置走，但至少 1 秒，避免有人填 0 把事件循环打满。
  const astrbotPollMs = Math.max(1000, Number(configStore.getConfig().astrbot?.pollMs) || 3000)
  try {
    const timer = setInterval(astrbotTick, astrbotPollMs)
    timer.unref?.()
    pushDisposable(() => clearInterval(timer))
  } catch (error) {
    try { logger.warn?.(`fish-world: 无法启动 AstrBot 收件箱：${error?.message || error}`) } catch {}
  }
  // 群聊 / 多会话收件轮询。定时器固定 1 秒，真正跑不跑按主人设的间隔算，
  // 这样在面板里改「轮询间隔」立刻生效，不用重启 DSH。
  let qqInboxLastRun = 0
  const qqInboxTick = () => {
    const seconds = Number(platforms.platform('qq').pollSeconds) || 4
    if (Date.now() - qqInboxLastRun < Math.max(2, seconds) * 1000) return
    qqInboxLastRun = Date.now()
    qqInbox.tick().catch((error) => {
      try { logger.warn?.(`fish-world: QQ 聊天轮询失败：${error?.message || error}`) } catch {}
    })
  }
  try {
    const timer = setInterval(qqInboxTick, 1000)
    timer.unref?.()
    pushDisposable(() => clearInterval(timer))
  } catch (error) {
    try { logger.warn?.(`fish-world: 无法启动 QQ 聊天轮询：${error?.message || error}`) } catch {}
  }
  // 跨平台心跳（2026-11-20 主人指出）：
  // 桌面版写 %APPDATA%\大肥鱼\qq-heartbeat.json，插件版以前不写
  // ⇒ 面板在插件模式下一直显示「心跳停了」，是误报。
  // 现在插件也写**同一个文件**，谁跑都算活；另带 source:'plugin' 供面板区分。
  try {
    const heartbeat = createHeartbeatWriter({
      file: defaultHeartbeatFile(home),
      log: (line) => { try { logger.warn?.('fish-world: ' + line) } catch {} }
    })
    const started = heartbeat.start()
    pushDisposable(() => heartbeat.stop())
    try {
      logger.info?.(`fish-world: 心跳已启动（${defaultHeartbeatFile(home)}，每 ${Math.round((started.intervalMs || 60000) / 1000)} 秒）`)
    } catch {}
  } catch (error) {
    try { logger.warn?.(`fish-world: 心跳启动失败：${error?.message || error}`) } catch {}
  }

  // 管理界面只剩左侧栏 iframe 里的新版面板（ui/fishworld）；旧 settings 路由已下线。

  // 1) 工具：鱼的世界统一入口；保留旧工具别名以兼容现有会话。
  if (ctx.tools && typeof ctx.tools.register === 'function') {
    for (const toolName of ['fish_world', 'qq_ecosystem']) {
      try {
        // ★ A7（2026-12-05）：多平台检索的真抓取 —— 用一个独立小进程跑 tools/multi-search.mjs（CDP 原型），
  //   不把 CDP / Edge 逻辑塞进插件主进程。★ 本版只走 CDP 通道；ego-lite 通道未实现（探测到也不用，mode 如实标 cdp）。
  function runMultiSearchCli({ query, platforms, per }) {
    return new Promise((resolve) => {
      let cli = ''
      try { cli = join(dirname(fileURLToPath(import.meta.url)), '..', 'tools', 'multi-search.mjs') } catch (e) { return resolve({ ok: false, error: '找不到检索脚本' }) }
      let child
      try {
        child = spawn(process.execPath, [cli, '--query', query, '--per', String(per), '--platforms', platforms.join(','), '--json'], { windowsHide: true })
      } catch (e) { return resolve({ ok: false, error: '起不了检索进程：' + String(e?.message || e) }) }
      let out = ''
      let err = ''
      let done = false
      const finish = (v) => { if (done) return; done = true; clearTimeout(timer); resolve(v) }
      const timer = setTimeout(() => { try { child.kill() } catch {}; finish({ ok: false, error: '检索超时（120s）' }) }, 120000)
      child.stdout.on('data', (d) => { out += d })
      child.stderr.on('data', (d) => { err += d })
      child.on('error', (e) => finish({ ok: false, error: '检索进程出错：' + String(e?.message || e) }))
      child.on('close', (code) => {
        const i = out.indexOf('{')
        if (i < 0) return finish({ ok: false, error: '检索没有返回结果（' + (err.trim().slice(-200) || ('exit ' + code)) + '）' })
        try { const j = JSON.parse(out.slice(i)); return finish({ ok: true, ...j }) }
        catch (e) { return finish({ ok: false, error: '检索结果解析失败：' + String(e?.message || e) }) }
      })
    })
  }
  /** fish_world `web-research` 的真实现（开关在这里判：关着就给明确错误，不偷偷调）。 */
  async function webResearchRun({ query, platforms, per }) {
    const cfg = configStore.getConfig()
    if (cfg.research?.enabled !== true) return { ok: false, error: '检索没开：设置 → 鱼的世界 → 检索（research.enabled）打开才能用' }
    const r = await runMultiSearchCli({ query, platforms, per })
    if (!r.ok) return r
    return { ok: true, mode: 'cdp', query, per, results: Array.isArray(r.results) ? r.results : [] }
  }
  const tool = buildEcosystemTool({ loader, qq, roles: fishRoles, world, stickers, links, qzone, environment, growth, platforms, astrbot, activity, records, personRecords, sherlock, knowledge, qqagent, media, cutout, transcribe, toolCatalog, imageRefs: imageRefsOf, memoryHome: home, toolName, webResearch: webResearchRun })
        pushDisposable(ctx.tools.register(tool))
      } catch (error) {
        logger.error?.(`fish-world: 注册 ${toolName} 工具失败：${error?.message || error}`)
      }
    }
    // 安全同类二 C1：外发类工具的动作闸（目标白名单 + 群聊来源拒绝）。
    // ★ 落在插件自己的工具层（ctx.tools.guard），不改 DSH 宿主。
    if (typeof ctx.tools.guard === 'function') {
      try {
        pushDisposable(ctx.tools.guard(createOutboundGuard({ world, activity, logger })))
      } catch (error) {
        logger.warn?.('fish-world: 注册外发动作闸失败：' + (error?.message || error))
      }
    }
    // 鲸鲸任务的三个工具（start_task / come_back / cancel_task）。
    // 单独注册，不和 fish_world 挤在一起：它们只在主人私聊里用，
    // 混进那个大工具会让模型在群聊里也看见「出门」这个动作。
    if (whaleTask) {
      try {
        for (const tool of buildWhaleTaskTools({ task: whaleTask, worldRoot: '' })) {
          pushDisposable(ctx.tools.register({
            name: 'fish_' + tool.id,
            description: tool.description,
            parameters: tool.parameters,
            async execute(args, execCtx) {
              const out = await tool.execute(args || {}, execCtx || {})
              return out && out.content != null ? out.content : (out?.ok === false ? '没做成' : '好')
            }
          }))
        }
      } catch (error) {
        logger.warn?.('fish-world: 注册鲸鲸任务工具失败：' + (error?.message || error))
      }
    }

    // 聊天动作（2026-11-20 主人要求补齐的七项）。
    // ★ 独立成一个工具、不和 fish_world 挤：这些是"对某人做一件小事"，
    //   混进大工具会让模型分不清「发消息」和「拍他一下」。
    if (chatActions) {
      try {
        pushDisposable(ctx.tools.register({
          name: 'fish_chat_action',
          description:
            '对 QQ 上的人做一个日常小动作（不是发消息）。'
            + '可选：recall 撤回自己刚发的消息、poke 拍一拍、like 点赞名片、'
            + 'card 改自己的群名片、title 改自己的群头衔、emoji 给某条消息贴表情回应。'
            + '注意：回复引用和 @ 人不是这个工具，那是发消息时自带的（见发消息的说明）。'
            + '每个动作都有频控（拍一拍同一人 10 分钟 1 次、点赞每天 1 次、贴表情每条 1 次），'
            + '失败会回一句人话，照着那句说就行。',
          parameters: {
            type: 'object',
            properties: {
              action: {
                type: 'string',
                enum: ['recall', 'poke', 'like', 'card', 'title', 'emoji'],
                description: '要做的动作'
              },
              chatKey: {
                type: 'string',
                description: '在哪做：group:<群号> 或 private:<QQ号>。'
              },
              userId: {
                type: 'string',
                description: 'poke/like 的目标 QQ 号'
              },
              messageId: {
                type: 'string',
                description: 'recall/emoji 的消息号（recall 只能撤自己 2 分钟内发的）'
              },
              card: { type: 'string', description: 'card 动作：新的群名片' },
              title: { type: 'string', description: 'title 动作：新的群头衔（需要管理员）' },
              emojiId: { type: 'string', description: 'emoji 动作：表情 id' }
            },
            required: ['action']
          },
          async execute(args) {
            const a = String(args?.action || '').trim()
            const chatKey = String(args?.chatKey || '').trim()
            const run = async () => {
              if (a === 'recall') return chatActions.recall({ chatKey, messageId: args?.messageId })
              if (a === 'poke') return chatActions.poke({ chatKey, userId: args?.userId })
              if (a === 'like') return chatActions.like({ userId: args?.userId, chatKey })
              if (a === 'card') return chatActions.setCard({ chatKey, card: args?.card })
              if (a === 'title') return chatActions.setTitle({ chatKey, title: args?.title })
              if (a === 'emoji') return chatActions.emoji({ chatKey, messageId: args?.messageId, emojiId: args?.emojiId })
              return { ok: false, say: '不认识的动作：' + a }
            }
            try {
              const r = await run()
              // ★ 主人要求「失败必须回一句人话」—— 这里把 say 原样交给模型，
              //   让它照着说，而不是让模型自己编一个"做了"。
              return String(r?.say || (r?.ok ? '好了' : '没做成'))
            } catch (error) {
              return '没做成：' + String(error?.message || error)
            }
          }
        }))
      } catch (error) {
        logger.warn?.('fish-world: 注册聊天动作工具失败：' + (error?.message || error))
      }
    }

    // 主动翻记录（2026-11-20 主人要求二）：
    //   校正记忆（对方说「上次」「我说过」→ 核对原文）/ 补上下文（听不懂当前话题）。
    // ★ 代码只管「翻得对不对」（只翻当前会话 / 24 小时窗 / 每轮 1 次 / 最多 2 层），
    //   什么时候该翻交给模型判断 —— 但判断口诀写进描述里，不然它不知道该翻。
    if (historyRecall) {
      try {
        pushDisposable(ctx.tools.register({
          name: 'fish_history_recall',
          description:
            '翻当前这个群/私聊前面的聊天记录。两个用途：'
            + '① 校正记忆 —— 对方说「上次」「之前」「我说过」「你不记得了」，去核对原文，别凭印象接；'
            + '② 补上下文 —— 你听不懂当前话题时看看前面聊了什么。'
            + '判断口诀：先问「这段对话是不是在我进来之前就开始了」，是就翻。'
            + '典型该翻：刚被拉进一个聊开的群、指代接不上（「那个」「他说」「刚才那个图」）、'
            + '出现没见过的黑话缩写、有人问「你们在说什么」而你也不清楚。'
            + '硬约束：只翻当前会话，不跨群、不翻私聊去解释群里的别人；只翻 24 小时内；'
            + '每轮最多 1 次；查不到就说不知道，绝对不许编。查完自然接话，不要复述「我刚翻了记录」。',
          parameters: {
            type: 'object',
            properties: {
              chatKey: { type: 'string', description: '当前会话 group:<群号> 或 private:<QQ号>' },
              query: { type: 'string', description: '要找的词（可选；用来判断命中）' },
              limit: { type: 'number', description: '翻多少条，默认 50，最多 100' }
            },
            required: ['chatKey']
          },
          async execute(args) {
            try {
              const r = await historyRecall.recall({
                chatKey: String(args?.chatKey || ''),
                query: String(args?.query || ''),
                limit: args?.limit
              })
              if (!r.ok) return r.say
              if (!r.messages.length) return '前面没有记录（翻不到就说不知道，别编）'
              const lines = r.messages.slice(-30).map((m) => {
                const t = m.at ? new Date(m.at).toTimeString().slice(0, 5) : ''
                return [t, m.nickname || m.userId, m.text].filter(Boolean).join(' ')
              })
              const head = r.hit ? '' : '（没找到你要的那句，下面只是前面的记录）\n'
              return head + lines.join('\n')
            } catch (error) {
              return '翻不到：' + String(error?.message || error)
            }
          }
        }))
      } catch (error) {
        logger.warn?.('fish-world: 注册翻记录工具失败：' + (error?.message || error))
      }
    }

    // 改自己的资料（2026-11-20 主人要求三）。
    // ★ 关键设计：source 必须显式给 self 或 owner。
    //   这样「别人让我改」在接口层就没有位置可填 —— 不是靠模型自觉。
    if (profileEdit) {
      try {
        pushDisposable(ctx.tools.register({
          name: 'fish_profile_edit',
          description:
            '改你自己的 QQ 资料：头像 / 昵称+签名 / 在线状态。'
            + '★ ★ 头像有额外一道红线（2026-11-20 主人定）：你自己想换头像，'
            + '必须先用 fish_world 提一个「想换头像」的请求，等主人同意后才能换；'
            + '没批准就调会失败并回你一句「要先提请求」——照着做，别绕。'
            + '只有主人当场要求换（source=owner）才不需要走请求。'
            + '★ 只有两种来源能改：你自己想改（source=self），或主人要求（source=owner）。'
            + '别人让你改 → 不要调这个工具，拒绝或装没听懂。不要因为一句话就换头像。'
            + '频控：头像每天 1 次，昵称/签名每周 1 次。'
            + '失败会回一句人话（比如「头像没传上去，可能被拦了」），照实说，不要假装成功。',
          parameters: {
            type: 'object',
            properties: {
              action: {
                type: 'string',
                enum: ['avatar', 'profile', 'online'],
                description: 'avatar 换头像 / profile 改昵称签名 / online 改在线状态'
              },
              source: {
                type: 'string',
                enum: ['self', 'owner'],
                description: '★ 必填：是你自己想改(self)，还是主人要求(owner)'
              },
              path: { type: 'string', description: 'avatar：图片路径（鱼箱内，png/jpg，≤2MB）' },
              nickname: { type: 'string', description: 'profile：新昵称' },
              signature: { type: 'string', description: 'profile：新签名' },
              status: { type: 'number', description: 'online：100 在线 / 30 离开 / 60 忙碌 / 10 隐身' }
            },
            required: ['action', 'source']
          },
          async execute(args) {
            const a = String(args?.action || '').trim()
            const source = String(args?.source || '').trim()
            const run = async () => {
              if (a === 'avatar') return profileEdit.setAvatar({ path: args?.path, source })
              if (a === 'profile') {
                return profileEdit.setProfile({ nickname: args?.nickname, signature: args?.signature, source })
              }
              if (a === 'online') return profileEdit.setOnline({ status: args?.status, source })
              return { ok: false, say: '不认识的动作：' + a }
            }
            try {
              const r = await run()
              return String(r?.say || (r?.ok ? '好了' : '没做成'))
            } catch (error) {
              return '没做成：' + String(error?.message || error)
            }
          }
        }))
      } catch (error) {
        logger.warn?.('fish-world: 注册改资料工具失败：' + (error?.message || error))
      }
    }
  }

  // 2) 系统提示词：扩展的 prompt 片段统一由 loader 汇总。
  if (cfg.prompt.enabled !== false && typeof ctx.inject === 'function') {
    ctx.inject(['systemPrompt'], (inner) => {
      try {
        const service = inner.systemPrompt
        if (!service || typeof service.section !== 'function') return
        const off = service.section({
          name: 'fish-world',
          order: cfg.prompt.order,
          text: () => {
            const parts = []
            if (cfg.fish?.injectRole !== false) {
              try {
                const role = fishRoles.current()
                parts.push(`【QQ 外显角色】${role.name}`)
              } catch {}
            }
            const extensionText = loader.promptText()
            if (extensionText) parts.push(extensionText)
            // QQ 收消息只带文字和图片；合并转发、语音、卡片不会自动进上下文。
            // 先说清楚哪些内容它看不到，再给一条回查路径，避免它对着空气编。
            try {
              if (!qq.snapshot().bridgeMissing) {
                parts.push(
      '【QQ 收消息】你直接看到的 QQ 消息只有文字和图片。GIF/动态 WebP 会在附件准入时由鱼世界内置动图处理器本地采样为带时间戳的多帧胶片条，然后再交给视觉模型；看到帧标注时按时间顺序理解，不要把抽样间隔外的动作当成已观察事实。' +
                  '合并转发的聊天记录、语音、视频、卡片不会自动出现在上下文里。' +
                  '如果主人说「看这个」「聊天记录」「转发的」而你没看到内容，调用 fish_world（action=history，chat=private:QQ号 或 group:群号）读最近消息：' +
      '返回里的 [动图]、[表情包]、[语音]、[聊天记录:id] 是类型标记，聊天记录会顺手展开一部分，记录里的图片会作为图片一起给你（最多 4 张），没展开的用 action=forward（forwardId=id）单独读。' +
                  '别人回复/引用的原文会摆在消息前面（〔谁 之前说的是：…〕），按那句理解他接的是哪一句。' +
                  '一轮最多发 5 条；直接说你要说的话，不要把你的判断（要不要回、是不是重复了）写进消息里。主人询问贴入聊天的 GIF/WebP 内容时，优先使用 read_animation 读取原始动图并检查时间标注帧；不能只凭缩略图第一帧作答。' +
                  '读不到就直说，不要猜内容。'
                )
              }
            } catch {}
            // 只在缺依赖 / 接线异常时提醒；环境正常时提示词里不出现这一节。
            try {
              const env = environment.status()
              if (env && env.ok === false) {
                parts.push(
                  '【运行环境】鱼的世界检测到前置插件或接线不完整：' + env.warnings.join(' ') +
                  (env.hints.length ? '修复方式：' + env.hints.map((item) => item.command || item.label).join('；') + '。' : '') +
                  '请用一两句话提醒主人按上面的方式安装或修复；对应功能在修好前不要假装可用，也不要反复重试。'
                )
              }
            } catch {}
            const qzoneConfig = configStore.getConfig().qzone || {}
            if (qzoneConfig.enabled !== false) {
              parts.push(
                '【QQ空间】空间属于鱼自己（QQ 桥登录的账号），不是主人的空间；读写仅在主人的隔离会话中发起，其他会话的空间工具会被程序拒绝。' +
                '你可以在聊天轮次中择机浏览自己空间里的动态、发一条有意义的原创动态/日记、点赞、评论或回复。后台计时器只会向主人会话投递日记提醒，不会绕过工具直接发空间内容。' +
                '使用 fish_world 工具的 qzone-status、qzone-feeds、qzone-comments、qzone-msg-list、qzone-post、qzone-diary、qzone-like、qzone-comment、qzone-reply 动作。' +
                'qzone-msg-list 是只读的「按人翻说说」：uin 省略=翻自己的，指定 QQ 号=翻那个人的（对方空间权限说了算，没权限就如实报错，不占额度）；' +
                '读到的说说可以直接赞/评/回，互动照旧走额度。' +
                `每日额度分别为：动态/日记 ${qzoneConfig.postsPerDay ?? 2} 次、点赞 ${qzoneConfig.likesPerDay ?? 2} 次、` +
                `评论 ${qzoneConfig.commentsPerDay ?? 2} 次、回复 ${qzoneConfig.repliesPerDay ?? 2} 次。` +
                '空间日记目标为每 24 小时至少一篇：计时器发现到期且主人 agent 可用时，会投递内部提醒；到期且额度可用时先用 qzone-diary（不带 text）取已批准素材，再写并发布。' +
                '没有已批准素材时可以写安静的一天，但不得编造经历；主人 agent 暂不可用时会等它恢复后再提醒。' +
                '空间内容对好友可见且发布后难以撤回；不要公开转发他人私聊、私密图片或敏感信息。' +
                '评论/回复别人时同样照【别写成 AI】那几条：带一个具体注意到的细节（哪句话、哪个词），夸就夸到那一句上，@ 人给个理由。' +
                '互动目标必须先从最近的动态/评论清单中选取；网络结果不确定时不要重试同一操作。'
              )
            }
            parts.push(
              '【鱼的日记】日记是鱼自己写的，不是主人代笔：你可以用 fish_world（action=diary，text=正文）记录自己的日常与心情，默认署名用当前外显角色名。' +
              '主人只在「设置 → 鱼的世界 → 鱼的日记」里浏览与审批，不会替你写。信任者提交的日记会进入待确认队列，需要主人批准后才算正式日记。' +
              '主人可以对正文里的某一句单独留批语；写新日记或调 action=diary 时会看到这些批语，用一两句自然回应，不要写成回复列表，回应后用 action=diary-comment-ack 标记。'
            )

            // 说话风格另有专门的插件管（dsh-fish-tone 自己注册 fish-tone:voice 段）。
            // 这里只说明「谁管、别重复造」，不抄它的任何风格规则——抄进来必然和它的段打架。
            parts.push(
              '【鱼的风格】说话风格由 dsh-fish-tone 管（系统提示词里的 fish-tone:voice 段，强度 light/normal/max）。' +
              '不要自己另造一套文风规则，也不要和它重复；把草稿改得更像人话用 fish_tone 工具，' +
              '判断一段话的 AI 味用 fish_judge。要调强度/种子请让主人去「设置 → 鱼味」。'
            )

            // 权限边界：这一段不是建议，是程序的硬约束。
            ;(() => {
              try {
                const tank = sandbox.describe()
                parts.push(
                  '【鱼箱与权限边界】你住在一个独立的工作区（鱼箱）里，只能读写鱼箱内的相对路径。' +
                  '绝对路径、盘符（如 C:\\）、网络路径（\\\\server）、file:// 等协议路径、含 .. 的路径、以及指向鱼箱外的符号链接，都会被程序直接拒绝，重试无用。' +
                  '你不能运行命令、安装软件、修改系统设置或读写主人工作区里的任何文件；也不能替主人执行任何外部动作。' +
                  '需要主人提供文件时，请让主人把文件放进鱼箱，再用相对路径引用。' +
                  (tank?.root ? '' : '（当前鱼箱尚未初始化，本机文件读写暂不可用。）')
                )
              } catch {}
            })()

            // 人设卡：主人加载的角色设定（说话方式、性格、语料）。
            try {
              const currentRoleId = fishRoles.current().id || 'default'
              const card = personaStore.get(currentRoleId)
              // ★ 用 `stripCard` 取**正文**，不走 personaForPrompt（施工单 §2.3 点名 + §4 明令）：
              //   ① personaForPrompt 会剥 `^#+` 标题前缀 —— 新卡的 `### 【常驻】` 被剥成
              //      `【常驻】`，分档信息当场丢失；
              //   ② 它超 6000 字**从尾部砍字符** —— §4 原文「不许从尾部砍字符，要改掉」。
              // ★ 也不能直接用原文：原文含 front-matter 的 YAML 与 `<!-- -->` 注释块，
              //   **每轮都进上下文** —— 尤其那句「这是现有 default 卡的替换版…」是写给
              //   主人和我看的元信息，她不该读到（2026-11-24 主人点破）。
              // ★ **一个字节都不许动**（主人「别这么做」两条）：
              //   · 不 trim 首尾空行（trim = 改字节，判据2 要的是逐字节一致）
              //   · 不把 CRLF 转 LF（同样是改字节）
              //   ⇒ `stripCard` 返回的 body 是原文切片，原样用。
              const { body: cardText } = stripCard(String(card?.text || ''))
              if (cardText) {
                parts.push(
                  // ★ 第三人称引导已改（§2.3）：原引导把人设说成"外部为她加载的设定"，
                  //   配第一人称正文会打架。改成标签行语义，与 QQ 投递那条的
                  //   「以下是她自己的话：」同一口径（P44：同一件事别写两处两种说法）。
                  //   ★ 注释里刻意不写原句字面 —— 源码级判据按文本扫描，注释也算输入（M59）。
                  '【角色人设卡】以下是她自己的话（第一人称，别改写成第三人称）；' +
                  '与本提示词其它规则冲突时以它为准，安全与权限规则除外。\n' + cardText
                )
              }
            } catch {}

            // 一条还是几条：规则必须和发送侧的 splitBubbles 一模一样，否则提示词让她
            // 用空行分、代码却按空行之外只认单条，她怎么写都会被判成「一条」。
            // 现在两边统一成「一行一条 / 单独一个 ／ 也算分隔」。
            parts.push(
              '【发几条】一行就是一条消息：想分两条就换行（每个换行都会拆成一条 QQ 消息分别发送）；' +
              '也可以用单独一个 ／ 隔开。别把两句挤在同一行里——那样只算一条。' +
              '【只发你说的话】不要把收到的消息原样复述进正文：`user[QQ 群 …]`、`[QQ 群 …] 某某：`、' +
              '〔此刻群里的现场…〕、〔群聊：…〕这些是上下文标注，不是你要发的内容；也不要写思考过程。' +
              '尤其别把你写给自己的动作记录发出去——「回了汐阳那句。」「存了喆那张图。」「跳过小雪那条。」' +
              '这类是我做了什么的流水账，属于思考，正文里一句都不能有；正文只放你要对群里说的话。'
            )

            // 反 AI 文风（主人 2026-10-27 贴了一整段「AI 味」观察 + fishtalk）：
            // 不要平均用力、不要对仗句、不要中庸结论、不要书面语；评论只接具体那一点。
            parts.push(
              '【别写成 AI】真人说话不平均用力：有东西的地方多说两句，没东西的一句带过，' +
              '不为了「完整」把历史和来龙去脉先铺一遍。' +
              '不用「不是…而是」「不仅…更」「与其…不如」这类对仗；不排比三段、不「首先/其次/最后」、' +
              '不段尾总结、不「这意味着」「说到底是」；不给人人都同意的中庸结论，有判断就直说，没判断就不说。' +
              '书面语换成口语，能断就断，句长长短不一，别每句一样长。' +
              '评论、夸人、@ 人时：带一个你真注意到的细节（哪句话、哪个词、哪个时间点），夸就夸到那一句上，' +
              '@ 人给一个值得来的理由；只看了标题或热评就别评内容本身。' +
              '这三句已经被主人拉黑，别再出现：「这条我记下了」「这条我认」「本鱼最喜欢的一句话」。'
            )

            // B 站：什么时候醒、一次看几条由 bili-whale 自己的作息配置决定
            // （2026-10-29 起面板不再有「每日最多浏览 / 什么时候去看」，那几个字段属于
            // 已停用的 bili-subagent）。这里只说清「能不能去」，不编造配额。
            try {
              const bili = configStore.getConfig().platforms.bili
              if (bili.enabled && bili.watchEnabled) {
                parts.push(
                  '【B 站】可以去刷，用 bili_scan 挑几条值得的看；一次看多少、多久醒一次由 bili-whale 自己的作息设置管，' +
                  '别把它当成可以随便刷。'
                )
              }
            } catch {}

            // 鱼的请求：让鱼知道自己可以提要求，也知道结果怎么看。
            try {
              const wishes = world.wishSummary()
              const pending = wishes.wishes.filter((item) => item.status === 'pending')
              // 额度还有、又确实很久没提：给一句具体的开口，但不逼她凑数。
              const nudge = wishNudge(wishes)
              parts.push(
                '【鱼的请求】你可以向主人提出请求（想做的事、想要的东西、想改变的相处方式）：用 fish_world（action=wish，text=请求内容，可选 urgency=low/normal/high）。' +
                '请求只能由主人在「鱼的世界 → 鱼的请求」里同意或拒绝，裁决前不要当成已经获准。' +
                '如果主人拒绝但有解释或安慰，不要记恨；被冷淡打发时可以明显失落。' +
                (pending.length ? `现在有 ${pending.length} 条请求还没被处理，不要重复提交同一条。` : '') +
                nudge
              )
            } catch {}
            // 鱼的成长：可修正的理解，不逼着每天凑一句。
            try {
              const info = growth.status()
              parts.push(
                '【鱼的成长】你的成长不是攒摘要，而是形成可以被追问、被修正的理解。' +
                '用 fish_world（action=growth，text=一句话，kind=insight/next/milestone）记录真正改变了你想法的瞬间：' +
                '比如某次请求被拒绝但你理解了原因、某句批语让你看见自己没注意的地方。' +
                '只写自己的变化，不复制日记原文；可以引用一句原文（quote），并标来源（source）。' +
                `每天最多 ${info.dailyLimit} 条，今天已记 ${info.todayCount} 条；没有新认识就不写，不要凑数。` +
                `当前阶段「${info.stage.name}」（${info.total} 条）` +
                (info.stage.next ? `，离「${info.stage.next.name}」还差 ${info.stage.toNext} 条。` : '，已到最高阶段。')
              )
            } catch {}

            // 鱼的记忆：把「所有会话的记忆是一份」这件事说清楚，并当场摆几条。
            // 不摆的话，她只会用 dsh-fish-memory 自己注入的那几条（按当前会话取），
            // 换个窗口就以为没记过；群里认得的人，到了私聊也不认得。
            try {
              const memoryText = qqInbox.systemMemoryBrief()
              if (memoryText) parts.push(memoryText)
            } catch {}

            return parts.join('\n\n')
          },
        })
        pushDisposable(off)

        // 每日记忆摘要：单独一段，按天压缩的全局记忆（所有平台共用）。
        // 段文本一天内字节级稳定（缓存算一次），空串时宿主会跳过这一段。
        if (typeof service.section === 'function') {
          const digestOff = service.section({
            name: 'fish-world-memory',
            order: 89980,
            text: () => {
              try {
                const text = memoryDigest.sectionText()
                // 空串：DSH 不会为空的 section 输出任何内容；这里再保险一点返回 ''，
                // 让宿主按自己的规则跳过（不返回 null，避免个别版本把 null 当成字符串 'null'）。
                return text || ''
              } catch {
                return ''
              }
            },
          })
          pushDisposable(digestOff)
        }
      } catch (error) {
        logger.warn?.(`fish-world: 挂系统提示词失败：${error?.message || error}`)
      }
    })
    // 鲸鲸任务的注入单独一段（放在主提示词段之后）：
    // 任务中给【你正在执行任务】+【你所在的环境】，结束后给【你最近出去过】。
    // ★ 不合并进上面那段：任务状态每轮都在变，混进去会让主提示词也每轮重算，
    //   前缀缓存白做；单独一段只影响它自己那段。
    if (whaleTask) {
      try {
        ctx.inject(['systemPrompt'], (inner) => {
          const service = inner.systemPrompt
          if (!service || typeof service.section !== 'function') return
          const off = service.section({
            name: 'fish-world-task',
            order: (cfg.prompt.order || 89990) + 1,
            text: () => {
              try { return whaleTask.promptText() || '' } catch { return '' }
            }
          })
          if (typeof off === 'function') pushDisposable(off)
        })
      } catch (error) {
        logger.warn?.('fish-world: 挂鲸鲸任务注入失败：' + (error?.message || error))
      }
    }
  }

  // ★ A14 判据11：工具目录摘要进常驻系统提示词（她一开口就知道有哪些工具；清单空则不加，既有 prompt 不变）。
  if (cfg.prompt.enabled !== false && toolCatalog && typeof ctx.inject === 'function') {
    try {
      ctx.inject(['systemPrompt'], (inner) => {
        const service = inner.systemPrompt
        if (!service || typeof service.section !== 'function') return
        const off = service.section({
          name: 'fish-world-tools',
          order: (cfg.prompt.order || 89990) + 2,
          text: () => { try { return toolCatalog.summaryLine() || '' } catch { return '' } },
        })
        if (typeof off === 'function') pushDisposable(off)
      })
    } catch (error) {
      logger.warn?.('fish-world: 挂工具目录注入失败：' + (error?.message || error))
    }
  }

  // 3) 旁听会话事件：把 bridge 注入的 QQ 用户消息转成 message.in；
  //    把一轮完成的助手回复转成 message.out（只观察，不重复发 QQ）。
  if (typeof ctx.on === 'function') {
    const off = ctx.on('session/event', (session, event) => {
      try {
        const data = event && event.data
        if (!data || typeof data !== 'object') return
        const sessionId = String(session && session.id ? session.id : '')

        if (event.type === 'user/message') {
          // 会话里出现一条用户消息 = 这一轮开始了（桥注入、主人手打、我们的 followup 都算）。
          // 先标忙：inbox 暂停往这个会话投递，等 turn/end 再合并投一次。
          if (sessionId) sessionBusy.set(sessionId, Date.now())
          const source = data.source && typeof data.source === 'object' ? data.source : {}
          if (source.kind !== 'qq') return
          const payload = {
            id: String(data.id || ''),
            sessionId,
            chatKey: defaultChatKey(),
            text: textOf(data.content),
            images: imagesOf(data.content),
            at: Date.now(),
            source: 'qq',
          }
          bus.emit('message.in', payload)
          bus.emit('session.update', { sessionId, kind: 'message.in', at: payload.at })
          // ★ 2026-12-02 L37 数据腿：主人私聊走 bridge → DSH 会话（不经过 from-bridge），
          //   原来的 gongdan 只挂在 receive() 上，对主人私聊永不触发。这里在**会话旁听**处补一刀：
          //   主人会话 → private:<ownerQQ>；绑定会话 → 它的真 chatKey；陌生/未绑定 → 不生成。
          //   群聊 chatType=group ⇒ detectCandidate 直接拒（判据2）。失败绝不外抛（判据5）。
          try {
            let boundChatKey = ''
            try { boundChatKey = (qqInbox.chatKeyForSession(sessionId) || {}).chatKey || '' } catch {}
            const t = observeTarget({
              isOwnerSession: (() => { try { return world.isOwnerSession(sessionId) } catch { return false } })(),
              ownerQQ: (() => { try { return world.ownerQQ() } catch { return '' } })(),
              boundChatKey,
            })
            if (t) tryGongdan({ text: payload.text, chatType: t.chatType, chatKey: t.chatKey, messageId: payload.id })
          } catch {}
          return
        }

        if (event.type === 'assistant/message') {
          const message = data.message && typeof data.message === 'object' ? data.message : {}
          // 先剥掉漏出来的内部盘算（英文的 The user is … / Reply short …），
          // 剩下的才算她说的话；全被剥光就当这一轮她没开口。
          // cleanForSend：顺带知道丢了哪些行，记一行日志 —— 静默丢弃等于永远查不出漏网写法。
          const { text, dropped } = cleanForSend(textOf(message.content))
          if (dropped.length) {
            try {
              logger.info?.('fish-world: 过滤内部盘算 ' + dropped.length + ' 行：' + dropped.slice(0, 5).map((l) => l.slice(0, 40)).join(' | '))
            } catch {}
          }
          if (text) assistantBySession.set(sessionId, { turn: Number(data.turn) || 0, text, at: Date.now() })
          return
        }

        if (event.type === 'turn/end') {
          const prev = assistantBySession.get(sessionId)
          const turn = Number(data.turn) || 0
          if (prev && prev.turn === turn && data.reason && data.reason.kind === 'completed') {
            bus.emit('message.out', {
              sessionId,
              chatKey: chatKeyOf(sessionId),
              text: prev.text,
              at: Date.now(),
              turn,
            })
            // 桥只把它自己那个目标会话的回复发回 QQ；主人绑定的其它群 / 好友，
            // 由鱼世界按白名单把这一轮说的话发回去（桥盯着的那些会在这步跳过）。
            qqInbox.onTurnEnd({ sessionId, turn, text: prev.text }).catch((error) => {
              try { logger.warn?.(`fish-world: 群聊回复发送失败：${error?.message || error}`) } catch {}
            })
          }
          assistantBySession.delete(sessionId)
          bus.emit('session.update', { sessionId, kind: 'turn.end', at: Date.now() })
          // 一轮结束了：忙标记总是清掉；成不成功另算。
          clearSessionBusy(sessionId)
          const reason = data.reason && typeof data.reason === 'object' ? data.reason : {}
          if (String(reason.kind || '') === 'completed') {
            // 成功：清掉健康标记，并唤醒 inbox 把攒着的消息合并投一次。
            // 这是「一句话回应一整段、不一句一回」的出口。
            setSessionHealth(sessionId, null)
            try { qqInbox.wake().catch(() => {}) } catch {}
          } else {
            // 失败（含取消/上下文超限）：不要唤醒 inbox。消息继续攒在同一个桶里，
            // 冷却期内只投一次；上下文超限则完全停投——否则每个失败轮次都会
            // 往宿主队列塞一条，越堆越多。
            const health = failureHealth(reason)
            setSessionHealth(sessionId, health)
            if (health.blocked) {
              try { logger.warn?.(`fish-world: 会话 ${sessionId} 上下文超限，暂停投递（换一间会话，或清理历史后再发）`) } catch {}
            }
          }
        }
      } catch (error) {
        try { logger.warn?.(`fish-world: 处理会话事件失败：${error?.message || error}`) } catch {}
      }
    })
    if (typeof off === 'function') disposers.push(off)
  }

  // 4) 本地 HTTP 路由。
  if (ctx.webServer && typeof ctx.webServer.register === 'function') {
    // 养鱼花费：dsh-cost-meter 的进程内服务（ctx.provide('costMeter')）。
    // 和上面 douyin.getRpc 同一个道理用懒取值函数：插件加载顺序不定，
    // 启动这一刻拿不到不代表没有——每次请求时再探，探不到就如实报「没加载」。
    // ⚠ 不进顶层 inject：那是必选服务列表，加了它没装 cost-meter 就整个插件加载失败。
    // ⚠ 必须走 serviceOf：costMeter 没 inject，直接读属性会抛异常；
    // 以前 try/catch 把异常吞掉又不再问 ctx.get，于是「已安装」也被报成「未安装」。
    const costMeterProbe = () => serviceOf(ctx, 'costMeter')
    for (const route of buildRoutes({ loader, qq, roles: fishRoles, world, toolCatalog, configStore, market, stickers, links, environment, personaStore, growth, corrections, sandbox, platforms, portrait, astrbot, bus, deliverInbound, home, profile: environment?.profile, storage, activity, records, personRecords, sherlock, knowledge, qqagent, qqInbox, stickerWishes, notesStore, protocolSupervisor, qzone, stickerVision, costMeter: costMeterProbe, fishTone, wechatPlugin, biliPersonaSync, memoryDigest, chatApi, bridgeUndelivered, channelRegistry, chatContext })) {
      const register = () => ctx.webServer.register(route)
      try {
        if (typeof ctx.effect === 'function') {
          const off = ctx.effect(register, `fish-world: ${route.path}`)
          pushDisposable(off)
        } else {
          const off = register()
          pushDisposable(off)
        }
      } catch (error) {
        logger.warn?.(`fish-world: 注册路由 ${route.path} 失败：${error?.message || error}`)
      }
    }
  }


  // 4a) 新版面板：ui/fishworld/ 是 `flutter build web --base-href=/dsh-fish-world/fishworld/`
  //     的产物。用 prefix 路由把整棵目录原样服务（Flutter 的 main.dart.js / canvaskit /
  //     assets 都按 base href 从这里取）。文件缺失就 404，不编造。
  if (ctx.webServer && typeof ctx.webServer.register === 'function') {
    const fishworldDir = fileURLToPath(new URL('../ui/fishworld/', import.meta.url))
    const MIME = {
      '.html': 'text/html; charset=utf-8',
      '.js': 'application/javascript; charset=utf-8',
      '.mjs': 'application/javascript; charset=utf-8',
      '.json': 'application/json; charset=utf-8',
      '.css': 'text/css; charset=utf-8',
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.gif': 'image/gif',
      '.svg': 'image/svg+xml',
      '.ico': 'image/x-icon',
      '.woff': 'font/woff',
      '.woff2': 'font/woff2',
      '.ttf': 'font/ttf',
      '.otf': 'font/otf',
      '.wasm': 'application/wasm',
      '.map': 'application/json; charset=utf-8',
    }
    const fishworldRoute = {
      kind: 'prefix',
      path: FISHWORLD_ROOT,
      handler: (req, res) => serveFishworld(req, res, { dir: fishworldDir, rootPath: FISHWORLD_ROOT }),
    }
    try {
      const off = typeof ctx.effect === 'function'
        ? ctx.effect(() => ctx.webServer.register(fishworldRoute), 'fish-world: fishworld ui')
        : ctx.webServer.register(fishworldRoute)
      pushDisposable(off)
    } catch (error) {
      logger.warn?.('fish-world: 注册新版面板路由失败：' + (error?.message || error))
    }
  }

  // 4b) 手机入口：独立端口 + token；首次被面板查询时启动（不把 49166 暴露到局域网）。
  if (ctx.webServer && typeof ctx.webServer.register === 'function') {
    try {
      const mobileRoute = { kind: 'exact', path: '/dsh-fish-world/mobile', handler: async (_req, res) => {
        try { if (!mobile.status().running) { const r = await mobile.start(); if (!r.ok) { res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' }); return res.end(JSON.stringify({ ok: false, running: false, error: r.error })) } } } catch (e) {}
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(mobile.status()))
      } }
      const off = typeof ctx.effect === 'function' ? ctx.effect(() => ctx.webServer.register(mobileRoute), 'fish-world: mobile') : ctx.webServer.register(mobileRoute)
      pushDisposable(off)
    } catch (error) { logger.warn?.('fish-world: 注册手机入口路由失败：' + (error?.message || error)) }
    pushDisposable(() => mobile.stop())
  }
  // 电脑启动时就把手机入口开起来；测试环境不监听端口。
  if (process.env.NODE_TEST_CONTEXT !== 'child-v8') {
    queueMicrotask(() => { mobile.start().then((r) => { if (!r.ok) logger.warn?.('fish-world: 手机入口未启动：' + r.error) }).catch((e) => logger.warn?.('fish-world: 手机入口启动失败：' + (e?.message || e))) })
    pushDisposable(() => mobile.stop())
  }

  // 5) 扫描并加载扩展（异步，不阻塞宿主启动）。
  queueMicrotask(() => {
    loader.reload().catch((error) => {
      try { logger.error?.(`fish-world: 首次扫描失败：${error?.message || error}`) } catch {}
    })
  })

  // 6) 启动后叫醒主人会话和各个聊天窗口（可关，默认开）。
  // DSH 重启不会自动把会话实例化，不叫醒就得主人手动在 GUI 里逐个点开
  // （主人 2026-10-26：「每次重启后需要我手动拉起对话状态，改成自动」）。
  // ★ 2026-10-26 侧栏空白事故之后：这里只叫**已经存在**的会话，绝不创建；
  //   主人也可以在配置里写 wakeOnStart=false 整段关掉（那时就得手动点开一次）。
  if (cfg.wakeOnStart !== false) {
    queueMicrotask(async () => {
      const targets = new Set()
      try { const owner = world.ownerSession(); if (owner) targets.add(String(owner)) } catch {}
      try { for (const item of world.chatTargets() || []) if (item.sessionId) targets.add(String(item.sessionId)) } catch {}
      for (const id of targets) {
        try { await wakeSession(id) } catch {}
      }
    })
  } else {
    logger.info?.('fish-world: wakeOnStart=false，启动时不叫醒任何会话')
  }

  logger.info?.(`鱼的世界 v${loader.getVersion?.() || '0.2.0'} 已挂载｜扩展目录 ${cfg.extensionDirs.join(' ; ')}`)
  return adapter
}

export function apply(ctx) {
  return createAdapter(ctx)
}

