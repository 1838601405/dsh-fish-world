import { isAbsolute, join } from 'node:path'
import {
  FISH_WORLD_CONFIG,
  FISH_WORLD_STATE,
  DEFAULT_PLUGIN_DIR,
  DEFAULT_SKILL_DIR,
  DSH_HOME,
} from './paths.mjs'
import { clampNumber, mergePatch, readJson, writeJson } from './util.mjs'

/**
 * ★ 第 7 段 #22（2026-11-27）：配置文件与状态文件的 schema 版本。
 *
 * 读规则（与 util.readJsonVersioned 同一套）：
 *   · 更高版本   → 拒绝读（用默认值，**不覆盖原文件** —— 那是别的版本写的）
 *   · 更低版本   → 迁移后立即写回
 *   · 坏结构     → 当空，不覆盖
 *
 * 现在只有 v1，所以「更高版本拒绝读」是唯一生效的分支 —— 但必须现在就有，
 * 否则以后加 v2 时，老代码读到新文件会当垃圾字段丢掉，静默毁配置。
 */
export const CONFIG_SCHEMA = 1
export const STATE_SCHEMA = 1

import { normalizeAllPlatforms } from './platforms.mjs'
import { normalizeAstrbot } from './astrbot.mjs'
import { DEFAULT_KNOWLEDGE, normalizeKnowledge } from './knowledge.mjs'
import { DEFAULT_STICKER_VISION, normalizeStickerVision } from './sticker-vision.mjs'
import { DEFAULT_CHAT_API, normalizeChatApi } from './chat-api.mjs'

/** 存储根目录只接受绝对路径：相对路径会随 cwd 漂移，宁可退回默认位置。 */
function isAbsolutePath(value) {
  const text = String(value == null ? '' : value).trim()
  return Boolean(text) && isAbsolute(text)
}

const DEFAULT_CONFIG = {
  enabled: true,
  // 扫描目录。默认放在 $DSH_HOME/plugin-ecosystem 下，和 QQ Agent 的
  // skills/ plugins/ 目录语义保持一致。
  extensionDirs: [DEFAULT_SKILL_DIR, DEFAULT_PLUGIN_DIR],
  // 新扩展默认是否跟着清单里的 enabledByDefault 走。
  loadEnabledByDefault: true,
  // 即使清单 enabledByDefault=true，也强制先禁用（更安全的策略，默认关）。
  forceDisabledByDefault: false,
  // 多平台检索（A7 · 2026-12-05）：默认关 —— 开了才在装配里加查证守则 / 注入检索结果（M6）。
  research: {
    enabled: false,
    perPlatform: 10,
  },
  // ★ A12（2026-12-06）工单统一：她的工单页可改读外部工单目录（唯一真源 E:\AI agent\docs\工单）。
  //   默认空 = 老行为（读世界根 `鱼的工单` 的 index.json），一个字节都不变（M6/判据8）。
  gongdan: {
    sourceDir: '',
  },
  qq: {
    enabled: true,
    // 跟随 dsh-qq-bridge 的「总开关 / 试运行 / 转私聊 / 转群」。
    respectBridgeSwitches: true,
    // 适配器自己的试运行：true = 只记账，不发给 OneBot。
    dryRun: false,
    // 允许扩展发到 bridge 配置之外的 QQ 号 / 群（默认禁止）。
    allowForeignTargets: false,
    // 单次发送超时。
    timeoutMs: 15000,
    // ★ A3 项 1（2026-12-05）：场景轻提示 —— 装配时多一行「〔对方这会儿像在：X〕」。
    //   默认开；关掉时投递文本逐字不变（M6）。
    sceneHint: true,
    // 出口闸（herframe 设计移植）：所有出站消息都过这一处。
    // ★ 默认值全是「不拦」——闸的机制在，但要主人明确打开才生效。
    //   这不是偷懒：默认拦错一次（比如误判安静时段）比不拦更糟。
    outbound: {
      // 安静时段，格式 "23:00-07:00"（跨零点支持）；空 = 不限。
      quietHours: '',
      // 每小时 / 每天发多少条；0 = 不限。
      maxPerHour: 0,
      maxPerDay: 0,
      // 群内每小时上限；0 = 不限。
      groupMaxPerHour: 0,
      // 同一句在多少毫秒内算重复；0 = 不去重。
      dedupeWindowMs: 60000,
      // 关掉重复闸（默认开）。
      dedupe: true,
      // ★ 2026-12-01 文言中转（工单）：默认关。开着时群聊/好友私聊先出文言稿再翻成品，
      //   任一步失败就回退单段现状。关着逐字一致。
      wenyanRelay: false,
    },
    // 投递决策：投进会话后等多久没回复才允许 API 兜底（毫秒，默认 40 秒）。
    // ★ 2026-11-20 从写死的 15 秒改成配置项：15 秒对「需要工具/多轮的回合」
    //   太短，会先兜底抢答、会话随后又回 → 双回。30–45 秒是实测可用的区间。
    fallbackAfterMs: 40000,
    // ★ 2026-12-01 鱼的工单（工单七）：从私聊/日记里认出「要办的事」，落成成型工单。
    //   默认 **开**（工单原文：默认 true，只落本地）。
    //   ★ 它只写本地文件（世界根 鱼的工单\），不发送、不进人设/前缀/系统提示，
    //     所以「默认开」没有外发风险 —— 和 outbound 那批「默认不拦」是同一个道理的反面：
    //     那条是怕拦错，这条是怕记漏。
    gongdan: {
      enabled: true,
    },
  },
  // 鲸鲸任务（QQA 技能插件 whale-task 的移植）：让她能出门办事、过一阵回来汇报。
  // ★ 默认关：装了不等于开，主人要在设置里明确打开。
  whaleTask: {
    enabled: false,
    // 必须说「去吧」才执行（防「你出去玩会吧」被误判成命令）。
    requirePassword: false,
    // 允许模型/主人指定时长；关掉就一律用下面的区间。
    allowCustomDuration: true,
    // 默认时长区间（分钟）。
    durationRange: '20-60',
    // 时长上限（分钟）。
    maxDurationMinutes: 600,
    // 下达命令到正式出门之间的延迟（秒）；0 = 立刻出发。
    leaveDelaySeconds: 60,
    // 召回后多久回来（分钟）。
    comeBackMinutes: 3,
  },
  // 鱼的基础设定：名字、对主人的称呼、外显角色卡。
  fish: {
    // 鱼的名字；空字符串表示沿用角色卡里的名字。
    name: '',
    // 鱼怎么称呼主人。
    ownerTitle: '主人',
    // 角色卡 id；auto = 用鱼世界自己的角色（fish-world-roles/roles.json 的 current）。
    persona: 'auto',
    // 发 QQ 时是否加「角色名：」前缀。
    rolePrefix: false,
    // 是否把「当前外显角色」写进 DSH 系统提示词（默认关，避免覆盖宿主原人格）。
    injectRole: false,
  },
  // 群聊 / 好友私聊由鱼世界直接调 API；DSH 会话只留给主人 QQ 的私聊。
  // 这样群聊不会再把 DSH 会话撑到 4.3M、也不会再堆宿主队列。
  chatApi: { ...DEFAULT_CHAT_API },
  // 对话页「回复建议」开关：默认开，只影响入口（按钮）显隐；关→不显示、零调用。
  chat: {
    suggestReplies: true,
    // 延迟流水：默认开、全采（rate=1）；可配采样率 0..1（0=关）。只追加、不改回复行为。
    latencyLog: true,
    latencySampleRate: 1,
  },
  // 四个外部平台（QQ / B 站 / 抖音 / 微信）的默认值不在这里：真源是 lib/platforms.mjs 的 PLATFORMS
  // （normalizeConfig 直接调 normalizeAllPlatforms，从不读这份 DEFAULT_CONFIG）。
  // 这里以前还抄了一份 qq/bili/douyin 的默认值（含 dailyMessages: 20），
  // 改额度时很容易改错地方——2026-10-26 主人调每日上限就撞上过。
  // 存储位置：空字符串表示跟随工作区（没绑定工作区时落到桌面的「鱼的世界」）。
  // 主人在面板里「选择目录」后写入这里，所有收藏与平台记录都存到这个根目录下。
  // gallery / sites 可单独指定；留空就从 root 推导（鱼之宝库/图库、网站链接）。
  storage: {
    root: '',
    gallery: '',
    sites: '',
  },
  stickers: {
    enabled: true,
    // 每小时最多收藏几张表情；由主人在设置面板中调整。
    hourlyLimit: 5,
    // 同步过 QQ 收藏的表情（索引里有 emojiId）优先用 send_custom_face 发；
    // 关掉就一律退回老的 image + sub_type 路径。没同步的表情不受这个开关影响。
    useCustomFace: true,
    // ★ 2026-12-05（目标「增强鱼的图片使用能力」）：发图积极性四档。
    //   off    = 不发图（只发文字）
    //   quiet  = 看气氛（普通闲聊 3–5 轮一张）
    //   normal = 活跃（2 轮可发一张）
    //   lively = 尽量活泼（每轮可发；连发上限放宽到 3 张后强制文字）
    //   无论哪档，代码闸仍然兜底：有信息不发、对方难过不发、文字和图不挤同一气泡、
    //   一条只发一张、连发到上限后强制文字。默认 lively（主人要鱼更活泼地用表情包）。
    activity: 'lively',
  },
  // 链接收藏（资源链接）的额度。
  linkLibrary: {
    enabled: true,
    hourlyLimit: 10,
  },
  // AstrBot 接入的非敏感部分。token 单独存在 fish-world-astrbot.json，不进这里。
  astrbot: {
    enabled: false,
    baseUrl: 'http://127.0.0.1:6210',
    // 把 AstrBot 当鱼的 QQ 通道（走它的 OneBot 适配器）。
    useForQQ: false,
    // 借用 AstrBot 的插件工具。默认关：会真的执行别人的插件。
    // 只借"手"不借"嘴"：AstrBot 执行工具并返回原始结果，表达仍由鱼自己完成。
    borrowTools: false,
    ownerUmo: '',
    timeoutMs: 15000,
    pollMs: 3000,
  },
  qzone: {
    enabled: true,
    // 面板上的点赞/评论：会被真人看见的外发动作，默认关 —— 主人在「鱼与世界 → 空间」里明确打开才可用。
    panelAct: false,
    postsPerDay: 2,
    likesPerDay: 2,
    commentsPerDay: 2,
    repliesPerDay: 2,
    maxPostChars: 500,
    maxCommentChars: 200,
    maxFeeds: 10,
  },
  prompt: {
    enabled: true,
    // 扩展 prompt 片段插在系统提示词的最后（避免破坏前缀缓存）。
    order: 89990,
  },
  knowledge: DEFAULT_KNOWLEDGE,
  // 图片整理（看图打标签）。密钥单独存 fish-world-sticker-vision.json，不进这里。
  stickerVision: DEFAULT_STICKER_VISION,
  // 视频工具（复用已装的 dsh-ffmpeg）。可执行文件留空 = 用系统 PATH 里的 ffmpeg / ffprobe；
  // 额度只允许往小里调：单次最多 5 分钟、输入最多 500MB（见 lib/media-tools.mjs）。
  media: {
    ffmpegPath: '',
    ffprobePath: '',
    timeoutMs: 300000,
    maxInputMB: 500,
    // 为空 = 写到 <世界>/鱼的产出。
    outputDir: '',
    // 没官方字幕时，本地 ASR 最多转前几秒（0 = 全片）。够判断讲了什么，
    // 又不至于把会话拖住 —— 实测约 25 秒/分钟音轨（CPU int8 / small）。
    asrMaxSeconds: 300,
    // 一次抽几帧（1–16）。多了每格更小也更贵，少了可能漏掉关键画面。
    frameCount: 6,
    // 镜头切点阈值（0.15–0.4）。越低越敏感。
    // ★ 实测（2026-11-28，四类素材 × 六个阈值）：0.1 会把噪声当镜头（讲解 24 个切点）；
    //   0.5 会让翻页讲解只剩 1 个（退回均匀）。0.2 是「翻页讲解 6 个 / MV 101 个」的那档，
    //   所以默认 0.2，允许区间收在 0.15–0.4 而不是 0–1。
    sceneThreshold: 0.2,
  },
  // B 站人设同步：自动把鱼世界的人设卡写到 bili-whale 的 persona.md。
  biliPersonaSync: {
    auto: true,
  },
  // 对人的记录（Sherlock）：按用户名排查「这个人在哪些公开站点有账号」，只报存在性。
  //
  // ★ 默认关（AGENTS §0②：默认拒绝、默认关闭）：这是对外发请求的能力，
  //   装了 sherlock-project 不等于要开——主人在面板上明确打开才查。
  // ★ 只报存在性，不抓主页内容、不抓头像、不做画像（只借手，不借别人抓来的内容）。
  sherlock: {
    enabled: false,
    // Python 解释器；空 = 用 PATH 里的 python。
    pythonPath: '',
    // 单站超时（秒）。上游默认 60 太慢，这里收窄。
    timeoutSec: 20,
    // 站点白名单：留空 = 用上游全部站点（约 400 个，会比较慢）。
    // 限定几个常用站能把一次查询压到几秒。
    sites: [],
  },
  // 每日记忆摘要：按天压缩全局记忆，注入所有平台的 systemPrompt。
  memoryDigest: {
    enabled: true,
    maxChars: 1200,
    topK: 24,
  },
  // ★ 2026-12-01 课程内化（工单 B/D）：检索增强，默认全关（灰度，开了才生效）。
  //   hybridRetrieval=false 时全仓不调 hybrid-retrieval，召回行为逐字一致。
  memory: {
    // 混合检索（字符 bigram BM25 + 向量 + 级联）。默认关。
    hybridRetrieval: false,
    // 级联覆盖门控：BM25 top1 的 bigram 覆盖 ≥ 此值才信 BM25，否则向量补召回。
    hybridCoverageThreshold: 0.4,
    // RRF 平滑常数 k（历史保留；当前级联不用 RRF，留着不影响）。
    rrfK: 60,
    // 精排（bge-reranker ONNX）。默认关，且模型不一定在本机。
    rerank: false,
    // 精排：粗排召回多少条进精排、精排后留几条。
    rerankRecall: 20,
    rerankKeep: 3,
    // ★ 2026-12-03（工单「语料与自我改进闭环」P0）：纠正记录注入。
    //   默认**开** —— 纠正记录是主人自己纠正出来的，记了不用等于白记；
    //   关掉则提示词里一个字都不加（行为与接线前逐字一致）。
    correctionHint: true,
    // ★ 2026-12-03（工单「DeepSeek替代本地小模型」P1）：LLM 精排开关。默认关（开了才发云精排）。
    rerankLlm: false,
    rerankLlmKeep: 4,
    // ★ 2026-12-03（工单「DeepSeek替代本地小模型」P1 第三条）：写作入口自动召回。
    //   默认关；开着才在写日记/动态前检索知识库拿写作类条目注入（受预算）。
    writingRecall: false,
  },
  logLimit: 200,
}

const DEFAULT_STATE = {
  version: 1,
  enabled: {},
  settings: {},
  storage: {},
  updatedAt: null,
}


/**
 * 出口闸配置的白名单（2026-12-01）。
 * 只认这几个键；其余一律丢弃 —— 与 normalizeChatApi 同一套做法。
 * ★ wenyanRelay 默认 false：关着时整条链路一次都不进（逐字一致）。
 */
function normalizeOutbound(raw) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  const d = DEFAULT_CONFIG.qq.outbound
  const num = (v, lo, hi, fb) => {
    const n = Number(v)
    if (!Number.isFinite(n)) return fb
    return Math.min(hi, Math.max(lo, n))
  }
  return {
    quietHours: typeof src.quietHours === 'string' ? src.quietHours.slice(0, 32) : d.quietHours,
    maxPerHour: num(src.maxPerHour, 0, 100000, d.maxPerHour),
    maxPerDay: num(src.maxPerDay, 0, 100000, d.maxPerDay),
    groupMaxPerHour: num(src.groupMaxPerHour, 0, 100000, d.groupMaxPerHour),
    dedupeWindowMs: num(src.dedupeWindowMs, 0, 86400000, d.dedupeWindowMs),
    dedupe: typeof src.dedupe === 'boolean' ? src.dedupe : d.dedupe,
    wenyanRelay: typeof src.wenyanRelay === 'boolean' ? src.wenyanRelay : d.wenyanRelay,
  }
}

/**
 * ★ 2026-12-01 鱼的工单（工单七）：白名单归一。
 * 只认 enabled 一个布尔；其它键一律丢弃（不进配置 = 不可被远程改坏）。
 * 默认 **开** —— 它只写本地文件，不发送、不进人设/前缀/系统提示。
 */
function normalizeGongdan(raw) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  return { enabled: src.enabled !== false }
}

function normalizeConfig(raw) {  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  const dirs = Array.isArray(src.extensionDirs)
    ? src.extensionDirs.map((x) => String(x || '').trim()).filter(Boolean)
    : DEFAULT_CONFIG.extensionDirs
  return {
    enabled: src.enabled !== false,
    extensionDirs: dirs.length ? dirs : DEFAULT_CONFIG.extensionDirs,
    loadEnabledByDefault: src.loadEnabledByDefault !== false,
    forceDisabledByDefault: src.forceDisabledByDefault === true,
    qq: {
      enabled: src.qq?.enabled !== false,
      respectBridgeSwitches: src.qq?.respectBridgeSwitches !== false,
      dryRun: src.qq?.dryRun === true,
      allowForeignTargets: src.qq?.allowForeignTargets === true,
      timeoutMs: clampNumber(src.qq?.timeoutMs, 1000, 120000, DEFAULT_CONFIG.qq.timeoutMs),
      // ★ A3（2026-12-05）：场景轻提示，默认开（!== false）。
      //   ★ 必须登记在这 —— normalize 是逐键挑的，没登记的键会被丢掉（L32：qq.outbound 就这么静默失效过）。
      sceneHint: src.qq?.sceneHint !== false,
    },
    fish: {
      name: String(src.fish?.name || '').trim().slice(0, 32),
      ownerTitle: String(src.fish?.ownerTitle || '主人').trim().slice(0, 16) || '主人',
      persona: String(src.fish?.persona || 'auto'),
      rolePrefix: src.fish?.rolePrefix === true,
      injectRole: src.fish?.injectRole === true,
    },
    chatApi: normalizeChatApi(src.chatApi),
    // 多平台检索（A7）：默认关（src 没写就是 false）；perPlatform 夹在 1..20。
    research: {
      enabled: src.research?.enabled === true,
      perPlatform: clampNumber(src.research?.perPlatform, 1, 20, DEFAULT_CONFIG.research.perPlatform),
    },
    // ★ A12：工单数据源目录。空 = 老行为（世界根 鱼的工单）；非空 = 读该目录的 _在飞/_归档。
    gongdan: {
      sourceDir: String(src.gongdan?.sourceDir || '').trim().slice(0, 500),
    },
    // 本机写路由的共享令牌（安全同类二 B2）：空 = 放行（兼容现状）；非空才校验。
    // ★ 独立于桥配置「令牌」——桥那个是 NapCat/SnowLuma 的 access_token，两者的生命周期不一样：
    //   桥令牌跟着协议端走，本机路由令牌跟着面板/脚本走，不能共用一把锁。
    security: {
      localToken: String(src.security?.localToken || '').trim().slice(0, 200),
      // ★ 安全同类二 B1：高危动作二次确认。空 = 用默认集合（改绑定/改配置/删数据/发空间/评论）。
      //   confirmActions: false ⇒ 关掉确认（主人明确要关才关）；数组 ⇒ 只对列出的动作要确认。
      confirmActions: (() => {
        const v = src.security?.confirmActions
        if (v === false) return false
        if (Array.isArray(v)) return v.map((x) => String(x || '').trim()).filter(Boolean).slice(0, 20)
        return true
      })(),
    },
  // 「回复建议」开关白名单：只认 suggestReplies，默认开（!== false）。
  chat: {
    suggestReplies: src.chat?.suggestReplies !== false,
    latencyLog: src.chat?.latencyLog !== false,
    latencySampleRate: (() => {
      const r = Number(src.chat?.latencySampleRate)
      return Number.isFinite(r) ? Math.min(1, Math.max(0, r)) : 1
    })(),
  },
    platforms: normalizeAllPlatforms(src.platforms),
    // ★ 2026-12-01 修：`qq.outbound` 原来**不在 normalizeConfig 里** ——
    //   出口闸（index.js 的 createOutboundGate）读 `platforms.qq.outbound`，
    //   但 normalize 从不产出这个键 ⇒ 闸一直读到 `{}` ⇒ 配了也不生效（静默失效）。
    //   这里补上白名单；顺带加文言中转开关（默认 false）。
    qq: {
      enabled: src.qq?.enabled !== false,
      respectBridgeSwitches: src.qq?.respectBridgeSwitches !== false,
      dryRun: src.qq?.dryRun === true,
      allowForeignTargets: src.qq?.allowForeignTargets === true,
      timeoutMs: clampNumber(src.qq?.timeoutMs, 1000, 120000, DEFAULT_CONFIG.qq.timeoutMs),
      outbound: normalizeOutbound(src.qq?.outbound),
      // ★ 2026-12-01 鱼的工单：默认开（`!== false`）。关掉时整条链路一次都不进。
      gongdan: normalizeGongdan(src.qq?.gongdan),
      // ★ 2026-12-02 长信息落盘：默认开，阈值 clamp 500~20000（默认 1500）。
      longInput: {
        enabled: src.qq?.longInput?.enabled !== false,
        threshold: (() => {
          const n = Number(src.qq?.longInput?.threshold)
          return Number.isFinite(n) ? Math.min(20000, Math.max(500, Math.round(n))) : 1500
        })(),
      },
    },
    storage: {
      // 只接受绝对路径；其它一律当作"跟随工作区"。
      root: isAbsolutePath(src.storage?.root) ? String(src.storage.root).trim() : '',
      gallery: isAbsolutePath(src.storage?.gallery) ? String(src.storage.gallery).trim() : '',
      sites: isAbsolutePath(src.storage?.sites) ? String(src.storage.sites).trim() : '',
    },
    stickers: {
      enabled: src.stickers?.enabled !== false,
      hourlyLimit: clampNumber(src.stickers?.hourlyLimit, 0, 1000, DEFAULT_CONFIG.stickers.hourlyLimit),
      useCustomFace: src.stickers?.useCustomFace !== false,
      // 发图积极性：只认这四个档位，其它值一律回落到默认（lively）。
      activity: ['off', 'quiet', 'normal', 'lively'].includes(String(src.stickers?.activity || '').trim())
        ? String(src.stickers.activity).trim()
        : DEFAULT_CONFIG.stickers.activity,
    },
    linkLibrary: {
      enabled: src.linkLibrary?.enabled !== false,
      hourlyLimit: clampNumber(src.linkLibrary?.hourlyLimit, 0, 1000, DEFAULT_CONFIG.linkLibrary.hourlyLimit),
    },
    astrbot: normalizeAstrbot(src.astrbot),
    qzone: {
      enabled: src.qzone?.enabled !== false,
      panelAct: src.qzone?.panelAct === true,
      postsPerDay: clampNumber(src.qzone?.postsPerDay, 0, 100, DEFAULT_CONFIG.qzone.postsPerDay),
      likesPerDay: clampNumber(src.qzone?.likesPerDay, 0, 100, DEFAULT_CONFIG.qzone.likesPerDay),
      commentsPerDay: clampNumber(src.qzone?.commentsPerDay, 0, 100, DEFAULT_CONFIG.qzone.commentsPerDay),
      repliesPerDay: clampNumber(src.qzone?.repliesPerDay, 0, 100, DEFAULT_CONFIG.qzone.repliesPerDay),
      maxPostChars: clampNumber(src.qzone?.maxPostChars, 1, 5000, DEFAULT_CONFIG.qzone.maxPostChars),
      maxCommentChars: clampNumber(src.qzone?.maxCommentChars, 1, 1000, DEFAULT_CONFIG.qzone.maxCommentChars),
      maxFeeds: clampNumber(src.qzone?.maxFeeds, 1, 20, DEFAULT_CONFIG.qzone.maxFeeds),
    },
    prompt: {
      enabled: src.prompt?.enabled !== false,
      order: clampNumber(src.prompt?.order, 0, 99999, DEFAULT_CONFIG.prompt.order),
    },
    knowledge: normalizeKnowledge(src.knowledge),
    stickerVision: normalizeStickerVision(src.stickerVision),
    media: {
      // 可执行文件路径由主人指定；空字符串 = 让系统 PATH 去找。
      ffmpegPath: String(src.media?.ffmpegPath || '').trim(),
      ffprobePath: String(src.media?.ffprobePath || '').trim(),
      // 上限固定（只许往小里调）：单次 5 分钟、输入 500MB。
      timeoutMs: clampNumber(src.media?.timeoutMs, 5000, 300000, DEFAULT_CONFIG.media.timeoutMs),
      maxInputMB: clampNumber(src.media?.maxInputMB, 1, 500, DEFAULT_CONFIG.media.maxInputMB),
      // 只接受绝对路径；相对路径会随 cwd 漂移，宁可退回「世界/鱼的产出」。
      outputDir: isAbsolutePath(src.media?.outputDir) ? String(src.media.outputDir).trim() : '',
      // 本地 ASR 的时长上限：0 = 全片，最大 1800 秒（半小时）。
      // ★ 漏登记这里 = 存了也不生效（AGENTS §6.4 那种「面板字段三处同步」的坑）。
      asrMaxSeconds: clampNumber(src.media?.asrMaxSeconds, 0, 1800, DEFAULT_CONFIG.media.asrMaxSeconds),
      // 帧数：1–16（与 keyshot / media-url 的上限一致，三处别各说各的）。
      frameCount: clampNumber(src.media?.frameCount, 1, 16, DEFAULT_CONFIG.media.frameCount),
      // 切点阈值：0.15–0.4（实测支撑的区间，见 DEFAULT_CONFIG 里的注释）。
      sceneThreshold: clampNumber(src.media?.sceneThreshold, 0.15, 0.4, DEFAULT_CONFIG.media.sceneThreshold),
    },
    biliPersonaSync: {
      auto: src.biliPersonaSync?.auto !== false,
    },
    sherlock: {
      // 默认关：装了不等于开，主人要在面板里明确打开。
      enabled: src.sherlock?.enabled === true,
      pythonPath: String(src.sherlock?.pythonPath || '').trim(),
      // 5–120 秒；上游默认 60，这里收窄到 20 以免一次查询挂太久。
      timeoutSec: clampNumber(src.sherlock?.timeoutSec, 5, 120, DEFAULT_CONFIG.sherlock.timeoutSec),
      // 站点白名单去空、去重、限 40 个：再多等于全网扫，不是这个功能要做的事。
      sites: Array.isArray(src.sherlock?.sites)
        ? [...new Set(src.sherlock.sites.map((item) => String(item || '').trim()).filter(Boolean))].slice(0, 40)
        : [],
    },
    memoryDigest: {
      enabled: src.memoryDigest?.enabled !== false,
      maxChars: clampNumber(src.memoryDigest?.maxChars, 200, 3000, DEFAULT_CONFIG.memoryDigest.maxChars),
      topK: clampNumber(src.memoryDigest?.topK, 4, 100, DEFAULT_CONFIG.memoryDigest.topK),
    },
    // ★ 2026-12-01 课程内化（工单 B/D）：白名单只认这几个键，别的丢掉。
    memory: {
      hybridRetrieval: src.memory?.hybridRetrieval === true,
      hybridCoverageThreshold: clampNumber(src.memory?.hybridCoverageThreshold, 0, 1, DEFAULT_CONFIG.memory.hybridCoverageThreshold),
      rrfK: clampNumber(src.memory?.rrfK, 1, 1000, DEFAULT_CONFIG.memory.rrfK),
      rerank: src.memory?.rerank === true,
      rerankRecall: clampNumber(src.memory?.rerankRecall, 1, 200, DEFAULT_CONFIG.memory.rerankRecall),
      rerankKeep: clampNumber(src.memory?.rerankKeep, 1, 50, DEFAULT_CONFIG.memory.rerankKeep),
      // ★ 2026-12-03 P0：纠正记录注入开关（默认开；关掉行为逐字不变）。
      correctionHint: src.memory?.correctionHint !== false,
      rerankLlm: src.memory?.rerankLlm === true,
      rerankLlmKeep: clampNumber(src.memory?.rerankLlmKeep, 1, 20, DEFAULT_CONFIG.memory.rerankLlmKeep),
      writingRecall: src.memory?.writingRecall === true,
    },
    logLimit: clampNumber(src.logLimit, 20, 2000, DEFAULT_CONFIG.logLimit),
    // ★ 第 7 段 #22（2026-11-27）：顶层 schema 版本。
    //   normalizeConfig 是「白名单重建」—— 不显式带出去，schema 每次保存都会被丢掉。
    //   读到的版本照原样带回（不在 normalize 里判新旧，判断在 createConfigStore 里做）。
    schema: Number.isFinite(Number(src.schema)) ? Math.round(Number(src.schema)) : CONFIG_SCHEMA,
  }
}

export function createConfigStore({ home = DSH_HOME } = {}) {
  const configPath = home === DSH_HOME ? FISH_WORLD_CONFIG : join(home, 'fish-world-config.json')
  const statePath = home === DSH_HOME ? FISH_WORLD_STATE : join(home, 'plugin-ecosystem', 'fish-world', '.state.json')

  // ★ 第 7 段 #22：读之前先判版本。
  //   更高版本 ⇒ 拒绝读（用默认值，不覆盖原文件）—— 那是别的版本写的，按现在的
  //   白名单解析必然把不认识的段丢掉，存回去就把配置毁了（静默毁数据那种）。
  const readVersioned = (path, kind) => {
    const raw = readJson(path, null)
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { data: raw, rejected: '' }
    const want = kind === 'config' ? CONFIG_SCHEMA : STATE_SCHEMA
    const v = Number.isFinite(Number(raw.schema)) ? Math.round(Number(raw.schema)) : 1
    if (v > want) {
      return { data: null, rejected: `${kind} 文件 schema=${v} 比当前 ${want} 新，已拒绝读取（不覆盖）` }
    }
    return { data: raw, rejected: '' }
  }

  const cfgRead = readVersioned(configPath, 'config')
  const stRead = readVersioned(statePath, 'state')
  let config = normalizeConfig(cfgRead.data)
  // 读到的若是更高版本（已拒绝），标记一下让 saveConfig 不要覆盖它。
  let configReadOnly = !!cfgRead.rejected
  let state = { ...DEFAULT_STATE, ...(stRead.data || {}) }
  if (!state.enabled || typeof state.enabled !== 'object') state.enabled = {}
  if (!state.settings || typeof state.settings !== 'object') state.settings = {}
  if (!state.storage || typeof state.storage !== 'object') state.storage = {}

  const listeners = new Set()
  const settingsListeners = new Map()

  function notify() {
    for (const fn of [...listeners]) {
      try { fn(getConfig()) } catch {}
    }
  }

  function getConfig() {
    return config
  }

  function saveConfig(patch) {
    config = normalizeConfig(mergePatch(config, patch))
    // ★ 第 7 段 #22：原文件是更高版本的（已拒绝读），**不许覆盖** ——
    //   照默认值写回去等于把新版本配置清零。失败要能被看见（M20 不许假成功）。
    if (configReadOnly) {
      const why = '配置文件是更高版本（schema 更新），当前代码不认识，拒绝覆盖'
      try { globalThis.console?.warn?.('fish-world: ' + why) } catch {}
      lastSaveError = why
      notify()
      return config
    }
    try {
      writeJson(configPath, config)
      lastSaveError = ''
    } catch (e) {
      lastSaveError = String(e && e.message || e)
      try { globalThis.console?.warn?.('fish-world: 配置写失败：' + lastSaveError) } catch {}
    }
    notify()
    return config
  }

  /** 最近一次保存失败的原文（面板可读；空串=上次成功）。 */
  let lastSaveError = ''
  function getSaveError() { return lastSaveError }

  function getState() {
    return state
  }

  function saveState() {
    state.updatedAt = new Date().toISOString()
    writeJson(statePath, state)
    return state
  }

  function isEnabled(id, enabledByDefault) {
    const key = String(id)
    if (Object.prototype.hasOwnProperty.call(state.enabled, key)) return state.enabled[key] === true
    if (config.forceDisabledByDefault) return false
    if (!config.loadEnabledByDefault) return false
    return enabledByDefault === true
  }

  function setEnabled(id, value) {
    state.enabled[String(id)] = value === true
    saveState()
    return state.enabled[String(id)]
  }

  function settingsOf(id, defaults) {
    const saved = state.settings[String(id)]
    return {
      ...(defaults && typeof defaults === 'object' ? defaults : {}),
      ...(saved && typeof saved === 'object' ? saved : {}),
    }
  }

  function saveSettings(id, patch) {
    const key = String(id)
    state.settings[key] = mergePatch(state.settings[key] || {}, patch)
    saveState()
    for (const fn of [...(settingsListeners.get(key) || [])]) {
      try { fn(state.settings[key]) } catch {}
    }
    return state.settings[key]
  }

  function clearSettings(id, keys = []) {
    const key = String(id)
    const saved = state.settings[key]
    if (!saved || typeof saved !== 'object') return {}
    for (const field of keys) delete saved[String(field)]
    if (Object.keys(saved).length === 0) delete state.settings[key]
    saveState()
    for (const fn of [...(settingsListeners.get(key) || [])]) {
      try { fn(state.settings[key] || {}) } catch {}
    }
    return state.settings[key] || {}
  }

  function onSettingsChange(id, fn) {
    const key = String(id)
    if (typeof fn !== 'function') return () => {}
    let set = settingsListeners.get(key)
    if (!set) settingsListeners.set(key, (set = new Set()))
    set.add(fn)
    return () => {
      set.delete(fn)
      if (set.size === 0) settingsListeners.delete(key)
    }
  }

  function storageOf(id) {
    const key = String(id)
    if (!state.storage[key] || typeof state.storage[key] !== 'object') state.storage[key] = {}
    return state.storage[key]
  }

  function flushStorage() {
    saveState()
  }

  function onConfigChange(fn) {
    if (typeof fn !== 'function') return () => {}
    listeners.add(fn)
    return () => listeners.delete(fn)
  }

  return {
    configPath,
    statePath,
    getConfig,
    saveConfig,
    /** 最近一次保存失败的原文（空串=上次成功）。★ 第 3 段红线 3：失败不许静默。 */
    getSaveError,
    /** 配置文件是否是「更高版本、已拒绝读」状态（此时保存会被拒）。 */
    isConfigReadOnly: () => configReadOnly,
    getState,
    saveState,
    isEnabled,
    setEnabled,
    settingsOf,
    saveSettings,
    clearSettings,
    storageOf,
    flushStorage,
    onConfigChange,
    onSettingsChange,
  }
}

export { normalizeConfig }
