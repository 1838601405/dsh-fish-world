// 小工具集合：不依赖任何 DSH 内部模块，方便单测。
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

/** 读 JSON；文件不存在 / 解析失败都返回 fallback（并可选把错误交给 onError）。 */
export function readJson(file, fallback = null, onError) {
  try {
    const text = readFileSync(file, 'utf8').replace(/^\uFEFF/, '')
    return JSON.parse(text)
  } catch (error) {
    if (error && error.code !== 'ENOENT' && typeof onError === 'function') {
      try { onError(error) } catch {}
    }
    return fallback
  }
}

/** 原子写 JSON（先写 .tmp 再 rename），避免半份文件。 */
export function writeJson(file, value) {
  mkdirSync(dirname(file), { recursive: true })
  const tmp = file + '.tmp-' + process.pid + '-' + Date.now()
  writeFileSync(tmp, JSON.stringify(value, null, 2), 'utf8')
  renameSync(tmp, file)
  return true
}

// ───────────────────── 第 7 段 #22：持久化文件带 schema 版本 ─────────────────────
//
// 规格要求每个 json 顶层带 `schema: N`，读规则三条：
//   ① 更高版本   → 拒绝读，并说明（不许拿未来格式当现在读）
//   ② 更低版本   → 迁移链升级后**立即写回**
//   ③ 结构不认识 → 当空，但**不覆盖**（另存 .unreadable）
//
// 为什么做成 util 上的通用件而不是每个 store 各写一套：8 个模块都在用 readJson/writeJson，
// 分散实现必然长出 8 种不一致（P44：同一件事别写在两处）。
// 迁移函数由调用方给（migrations/ 下面只增不改），这里只负责「怎么读、什么时候写回」。

/**
 * 读带 schema 版本的 JSON。
 *
 * @param {string} file
 * @param {{ current: number, migrations?: Record<number, (data:any)=>any>, fallback?: any, onError?: Function }} opts
 *   current: 当前代码认识的版本号
 *   migrations: { 旧版本号: 升到下一版的函数 }（从旧往新逐级调用）
 * @returns {{ data: any, migrated: boolean, rejected: string }}
 *   migrated=true 表示「读的时候做了迁移，调用方应当写回」
 *   rejected 非空表示拒绝读（更高版本 / 结构坏），此时 data 用 fallback
 */
export function readJsonVersioned(file, opts = {}) {
  const current = Math.max(1, Math.round(Number(opts.current) || 1))
  const migrations = opts.migrations && typeof opts.migrations === 'object' ? opts.migrations : {}
  const fallback = opts.fallback === undefined ? null : opts.fallback

  // ★ 先把「有没有文件」和「能不能解析」分开判 —— 不能靠 readJson 的返回值猜：
  //   readJson 两种失败都返回 fallback，用它区分「新装」和「坏文件」必然判错。
  if (!existsSync(file)) return { data: fallback, migrated: false, rejected: '' }

  const raw = readJson(file, undefined, opts.onError)
  if (raw === undefined) {
    // 文件在、但解析不出来：坏文件 —— 当空但**不覆盖**（那是证据，不是垃圾）。
    return { data: fallback, migrated: false, rejected: '文件存在但解析不出 JSON，已当空处理（原文件不覆盖）' }
  }

  // ③ 结构不认识：当空但不覆盖。★ 数组也在这里拦 —— 数组过得了 `typeof === 'object'`
  //    这道检查，不显式排除就会一路走进迁移链（那时报的是「缺迁移函数」，掩盖真病因）。
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { data: fallback, migrated: false, rejected: '顶层不是对象，已当空处理（原文件不覆盖）' }
  }

  // 老文件（没有 schema 字段）：当版本 1 看待，走迁移链。
  const hasSchema = Number.isFinite(Number(raw.schema))
  const version = hasSchema ? Math.max(1, Math.round(Number(raw.schema))) : 1

  // ① 更高版本：拒绝读（不许拿未来格式当现在读），不覆盖原文件。
  if (version > current) {
    return {
      data: fallback,
      migrated: false,
      rejected: `文件 schema=${version} 比当前代码认识的 ${current} 新，已拒绝读取（避免把新格式当旧格式解析坏）`,
    }
  }

  // ② 更低版本：逐级迁移。
  let data = raw
  let v = version
  let migrated = false
  while (v < current) {
    const fn = migrations[v]
    if (typeof fn !== 'function') {
      // 迁移链断了：当空但不覆盖（宁可少读，不许读错）。
      return {
        data: fallback,
        migrated: false,
        rejected: `缺少 v${v} → v${v + 1} 的迁移函数，已当空处理（原文件不覆盖）`,
      }
    }
    try {
      data = fn(data) ?? data
    } catch (e) {
      return { data: fallback, migrated: false, rejected: `v${v} 迁移抛错：${String(e && e.message || e)}` }
    }
    v += 1
    migrated = true
  }
  if (data && typeof data === 'object') data.schema = current
  return { data, migrated, rejected: '' }
}

/**
 * 读版本化 JSON，迁移了就立刻写回（对应读规则 ②：更低版本升级后立即写回）。
 * 结构坏（③）时把原文件另存成 `.unreadable`，**不覆盖** —— 那是证据，不是垃圾。
 */
export function readJsonVersionedAndPersist(file, opts = {}) {
  const r = readJsonVersioned(file, opts)
  if (r.migrated) {
    try { writeJson(file, r.data) } catch (e) { try { opts.onError?.(e) } catch {} }
  }
  if (r.rejected) {
    // 更高版本不搬（那是别人写的文件）；结构坏才另存留证。
    if (/不是对象|迁移/.test(r.rejected)) {
      try {
        const bak = file + '.unreadable-' + Date.now()
        mkdirSync(dirname(file), { recursive: true })
        try { renameSync(file, bak) } catch {}
      } catch {}
    }
  }
  return r
}

export function ensureDir(dir) {
  mkdirSync(dir, { recursive: true })
  return dir
}

/**
 * 取宿主的一个服务，取不到就当没有（返回 null）。
 *
 * 宿主的 ctx 是个带闸门的代理：没 inject 过的服务，**直接读属性就会抛**
 * `cannot get property "attachments" without inject`。2026-10-28 群 681145756
 * 的投递就是这么整条失败的（图还没处理，异常先把 followup 之前整段打断了）。
 * 想读哪个服务一律走这里：先 get()，再退回属性，两条路都兜住异常。
 */
export function serviceOf(ctx, name) {
  const key = String(name || '')
  if (!ctx || !key) return null
  try {
    if (typeof ctx.get === 'function') {
      const found = ctx.get(key)
      if (found) return found
    }
  } catch {}
  try {
    return ctx[key] || null
  } catch {
    return null
  }
}

export function fileMtime(file) {
  try { return statSync(file).mtimeMs } catch { return 0 }
}

export function fileExists(file) {
  try { return existsSync(file) } catch { return false }
}

/** 把消息 content（字符串 / 块数组）压成纯文本。 */
export function textOf(content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .filter((block) => {
      if (!block || typeof block !== 'object') return false
      // 思维链 / 分析块不是她说的话：宁可少拼一段，也不能把内部盘算当正文发出去。
      const type = String(block.type || '')
      return !/reason|think|analysis|scratch/i.test(type)
    })
    .map((block) => {
      if (typeof block.text === 'string') return block.text
      if (typeof block.content === 'string') return block.content
      return ''
    })
    .join('')
}

// 有些轮次模型会把「内部盘算」当正文吐出来：英文的 The user is … / Reply short …
// 这些不是她说的话，也不是群里该看见的东西。
//
// 两种粒度：
//  · BLOCK：整段都是盘算或复读的上下文（英文长句、`user[QQ 群 …]`、〔…〕标注）⇒ 整块丢。
//  · LINE：中文的判断句（「这条和上一条重复了」「回完就停」）常常和真回话挤在同一段里
//    （只隔一个换行）⇒ 只删那一行。以前整段丢，会把同一段里的真回话一起带走。
const BLOCK_PATTERNS = [
  /^\s*The user (is|said|asked)\b/im,
  /^\s*Group chat, one person to reply/im,
  /\bNeed to respond (as|to)\b/i,
  /\bReply (short|in persona|as the character)\b/i,
  /\bI'm the fish in the group\b/i,
  /\(each message = separate bubble/i,
  /\bDon'?t respond to others\b/i,
  /\bHis line:\s*["“]/i,
  // 复读投递文本（主人 2026-10-26 贴的群记录）：她把整段上下文当正文发了出来 ——
  // 「user[QQ 群 …] 某某：…」、〔此刻群里的现场…〕、〔群聊：优先聊天…〕。
  // 这些是我们投递时加的标注，一个字都不该出现在 QQ 里。
  /^\s*user\s*\[/i,
  /^\s*\[QQ\s*(群|私聊)/,
  /^\s*〔/,
]

// 中文的内部盘算（2026-10-27 记录：「我可以接一句，别绕回人设」「这轮只重复了…回完就停」
// 「这条和上一条重复了」）。这些是她在判断要不要回，不是她要说的那句。
const LINE_PATTERNS = [
  /这轮(?:不说话|不接|先不|只|就|算了)/,
  /回完就停/,
  /已经回过/,
  /不用再接/,
  /(?:和|跟)?上一[条句]重复/,
  /重复的(?:话)?就不(?:接|回)/,
  /这条(?:就|先)?(?:不|别)接/,
  /没有新内容/,
  /别绕回/,
  /又绕回/,
  /可以[^。]{0,6}接一句/,
  /跳过(?:这|那)?(?:条|句)/,
  /先不(?:接|回)(?:了|这)/,
  // 主人 2026-10-27 贴的群记录：这句单独成行时（被空行拆成块），
  // 「大星只是重复了」这半句不命中「已经回过」，会漏出半句盘算。
  // 必须紧跟引号内容才算：她真在复述别人的话时（「你刚才只是重复了一个字」）不删。
  /只是重复了[^。]{0,40}[「『]/,
  // 2026-10-28 群 681145756：换了 magpie/group/deepseel 之后，她把「先自嘲一下、短」
  // 这种边想边改的旁白也当正文发了出去（候选回话还带着引号）。
  /让我(?:就着|先|再|来)/,
  /还没发出去/,
  /^接一句[：:]/,
  /自嘲[。，]?\s*(?:短|换|$)/,
  /重复[。，]\s*换/,
  /第二个和之前/,
  /变成群里的梗/,
  // 整行只有一个引号包的候选句 = 草稿，不是她真在说话（上面的「换。 "1都成接头暗号了"」
  // 就是这么漏出去的）。她真要复述别人的话，句子里还会有别的字。
  /^\s*["“][^"”]{1,60}["”]\s*$/,
  // 2026-10-28 群 681145756 又一种漏法：她在数条数、挑第几条、说「保留第二条即可」，
  // 还夹着英文的 hmm。真实回话往往挤在同一行的尾巴上 —— 这一行要么整行丢，
  // 要么在 stripLeakedPlanner 里按句切开只留干净那段。
  /第[一二三四]条/,
  /^两条[：:]/,
  /一条就行/,
  /(?:发|留)[一二两]条/,
  /保留[^。]{0,6}即可/,
  /认一下/,
  /\bhmm\b/i,
  // 2026-10-28 群 681145756：她把「印象：咕咕的大肥魚认命认得利索…」这种写进记忆的
  // 东西当聊天发了出来。群聊里只许出现人话 —— 印象 / 记忆 / 备注这类带标签的段落一律不发。
  /^\s*(?:印象|记忆|备注|群友记忆)[：:]/,
  /工具(?:调用|结果)/,
]

// 引号里包着的是「候选回话」——她自言自语时才会这么写。
const QUOTED = /["“「『][^"”」』]{1,60}["”」』]/g
// 同一个形状的单次判断版：带 g 的正则调 .test 会留下 lastIndex，下一行就会被误判。
const HAS_QUOTED = /["“「『][^"”」』]{1,60}["”」』]/

// 旁白词：出现它们在猜「怎么回」而不是在回。
const META_WORDS = /接一句|回一句|说一句|换[。，]|重复|自嘲|让我|还没发出去|误发|群里的梗|判断|改成|好听点|短一点/

/** 一整行只剩几个引号包起来的句子（外加 / 、 这种分隔符）⇒ 这是候选草稿清单。 */
function isDraftOnlyLine(line) {
  const quoted = String(line).match(QUOTED)
  if (!quoted) return false
  const rest = String(line).replace(QUOTED, '')
  return /^[\s/／|、，。.·\-—_+()（）]*$/.test(rest)
}

/** 一行里既有引号候选句、又有旁白词 ⇒ 她在盘算怎么说，不是已经说的话。 */
function isMetaLine(line) {
  return HAS_QUOTED.test(String(line)) && META_WORDS.test(String(line))
}

/**
 * 一行里既有旁白、尾巴上又挤着真回话（「两条： 保留第二条即可… 颜面尽失 那我刚夸的那句收回」）。
 *
 * 只在整行带着「数条数 / 挑第几条 / 保留第几条 / hmm」这类特征时才走这条路：
 * 按句号和冒号切开逐段判断，旁白段丢掉、干净段留下；全丢就返回空串（这行当没说）。
 * 老的那些漏法（接一句、自嘲、换、让我…）仍然是整行丢 —— 那些行里没有可信的尾巴。
 */
const DRAFT_COUNTING = /第[一二三四]条|^两条[：:]|[一二两]条[。：:]|保留[^。]{0,6}即可|认一下|\bhmm\b/i

// 【结构层·不是枚举】自述动作流水账：她写给自己看的「我做了什么」，不是要说给群里的话。
//
// 为什么不再靠 LINE_PATTERNS 逐句枚举：那种写法是打地鼠——2026-10-29 的「回了汐阳那句。」
// 就没命中任何一条。真正的判据是**形状**，不是句子：
//   ① 过去式标记（了 / 过）紧跟一个自述动作动词（回、存、记、跳、接、发…）
//   ② 后面跟一个人/物当宾语，或「那句 / 这条」这类指示
//   ③ 整行到此为止，中间不夹逗号问号 —— 说明它只是条记录，不是在跟人说话
// 于是「存了喆那张图。」「跳过小雪那条。」「接了汐阳的话。」和「回了汐阳那句。」
// 命中同一条形状；而「好的。」「你回了他那句话吗？」各自因为没有「了/过 + 宾语」
// 或开头是「你」而安全通过。
//
// 动词表封闭且小（语义稳定，不像整句那样天天换说法）；「了/过」+ 宾语 + 行尾
// 三个条件必须同时成立才算——宁可漏一两条，也不能把真话当流水账删掉。
const SELF_ACTION_VERB = '(?:回复|回答|转发|存下|记下|看完|接过|接下|写完|回|复|答|发|存|记|接|跳|转|备|删|改|看|听|读|写|贴|引)'
const SELF_ACTION_BODY = '(?:[^，。！？\\s「」『』（）()、]{1,14}|[那这][句话条款张段个])'
const SELF_ACTION_TAIL = '[句话条款张段个]?[。！？.]?'
// 句首只许有零星语气词与时间副词；出现「你」「我」这种主语就不是流水账。
const SELF_ACTION_PREFIX = '\\s*(?:那|嗯|哦|啊|呃)?\\s*(?:已经|已)?\\s*'
// 整行就是一条流水账 ⇒ 整行丢。
const SELF_ACTION_LINE = new RegExp(`^${SELF_ACTION_PREFIX}${SELF_ACTION_VERB}[了过]${SELF_ACTION_BODY}${SELF_ACTION_TAIL}\\s*$`)
// 行首是流水账、尾巴上还挤着真话（「回了汐阳那句。 我才没有」）⇒ 只剥掉行首那几段。
const SELF_ACTION_HEAD = new RegExp(`^(?:${SELF_ACTION_PREFIX}${SELF_ACTION_VERB}[了过]${SELF_ACTION_BODY}${SELF_ACTION_TAIL}\\s*\\r?\\n?)+`)

function salvageLine(line) {
  const raw = String(line)
  // 结构层先过：整行流水账直接丢；行首流水账剥掉，剩下真话继续走后面的判断。
  if (SELF_ACTION_LINE.test(raw.trim())) return ''
  const core = raw.replace(SELF_ACTION_HEAD, '').trim()
  if (!core) return ''
  if (!DRAFT_COUNTING.test(core)) {
    return LINE_PATTERNS.some((re) => re.test(core)) || isMetaLine(core) || isDraftOnlyLine(core) ? '' : core
  }
  const parts = core.split(/[。．：:]/).map((s) => s.trim()).filter(Boolean)
  const kept = parts.filter((seg) => {
    if (LINE_PATTERNS.some((re) => re.test(seg))) return false
    if (isDraftOnlyLine(seg) || isMetaLine(seg)) return false
    if (SELF_ACTION_LINE.test(seg)) return false
    return true
  })
  // 切开以后可能只剩一个括号之类的渣：那不是话，别发。
  const text = kept.join(' ').replace(/^[）)】\]]+|[（(【\[]+$/g, '').trim()
  return /[\u4e00-\u9fa5A-Za-z0-9]/.test(text) ? text : ''
}

// #region tool-markup-guard
// ↑ 这段同时被 scripts/patch-qq-bridge.mjs 原样抄进 dsh-qq-bridge（它自己监听
//   session/event 发 QQ，不经过我们这层）。改这里就等于改那份补丁，别在两边各写一份。
//
// 工具调用语法泄漏：模型偶尔把调用语法当正文吐出来。2026-11-01 群聊实录：她连发三条，
// 内容就是 `<invoke name="fish_tone">` / `<parameter name="text">…</parameter>` / `</invoke>`
// ——因为 splitBubbles 把每一行当成一个气泡，调用语法就这样被拆开送进群里了。
//
// 各家写法不同，这里按**结构**认，不枚举某一种标签：
//   · XML 式：<invoke> / <function_calls> / <parameter> / <tool_call> / <tool_use>（含 antml:）
//   · 竖线式：<|tool_call|>、<｜tool▁calls▁begin｜>（DeepSeek / Qwen 这类特殊 token）
//   · 围栏 JSON：```json {"name":"fish_tone","arguments":{…}} ```
//   · 裸调用行：to=functions.fish_tone / assistant to=…
// 参数是给工具看的，不是群里该看见的话：整块丢，不把参数内容捞出来当正文。
//
// 另配一个 looksLikeToolMarkup()：发前闸门用。只要**还像**工具调用就不发——
// 「清洗漏了一种写法」的最坏结果是这条不发，而不是泄漏到群里。
const TOOL_TAG_NAMES = '(?:antml:)?(?:invoke|function_calls|function_call|parameter|tool_call|tool_calls|tool_result|tool_results|tool_use|tool_uses)'
// 注意开头带 `(?:^|\n)`、结尾吃掉一个换行：整行独占的工具块被删掉后
// 不会在句子中间留下一个空行（「真的吗 / 工具块 / 放心了」删完仍是两行，不是三行）。
const TOOL_BLOCK_PATTERNS = [
  // 闭合标签用 `\\1` 回指开标签：不能写成「任意一种标签都能闭合」，
  // 否则 `<invoke>…</parameter>` 会在第一个 `</parameter>` 就提前收尾，把整个块拆碎。
  new RegExp(`(?:^|\\n)[ \\t]*<(${TOOL_TAG_NAMES})\\b[^>]*>[\\s\\S]*?<\\/\\1\\s*>[ \\t]*(?=\\n|$)`, 'gi'),
  // 竖线式整段：<|tool_calls_section_begin|> … <|tool_calls_section_end|>
  /(?:^|\n)[ \t]*<[｜|]tool_calls_section_begin[｜|]>[\s\S]*?<[｜|]tool_calls_section_end[｜|]>[ \t]*(?=\n|$)/gi,
]
const TOOL_TAG = new RegExp(`<\\/?${TOOL_TAG_NAMES}\\b[^>]*>`, 'gi')
const TOOL_LINE_START = new RegExp(`^\\s*<\\/?${TOOL_TAG_NAMES}\\b`, 'i')
const TOOL_TAG_ANY = new RegExp(`<\\/?${TOOL_TAG_NAMES}\\b`, 'i')
const PIPE_TOKEN = /<[｜|][^>｜|]*?[｜|]>/g
const PIPE_TOKEN_LINE = /^\s*<[｜|][^>｜|]*?[｜|]>/
const isToolPipeToken = (token) => /tool|function|python|calls?/i.test(String(token || ''))
const TOOL_CALL_LINE = /^\s*(?:assistant\s+)?to=functions?\.\w+/i

/** 一段文本是不是「调用参数」那类 JSON：有 name/tool，也要有 arguments/parameters/input。 */
function looksLikeToolCallJson(text) {
  const s = String(text == null ? '' : text)
  if (!s.trim()) return false
  if (/"(?:tool_calls|function_call)"\s*:/.test(s)) return true
  return /"(?:name|tool)"\s*:\s*"[A-Za-z_][\w.-]*"/.test(s)
    && /"(?:arguments|parameters|input|args)"\s*:/.test(s)
}

/**
 * 这段文本还像不像工具调用（发前闸门用）。
 *
 * 判据比 stripToolMarkup **宽**：宁可不发，也不让疑似语法落到群里。
 * 正常聊天里几乎不会出现这些形状，所以不会误伤「3<5」「函数」这类普通文字。
 */
export function looksLikeToolMarkup(text) {
  const s = String(text == null ? '' : text)
  if (!s.trim()) return false
  if (TOOL_TAG_ANY.test(s)) return true
  for (const token of s.match(PIPE_TOKEN) || []) {
    if (isToolPipeToken(token)) return true
  }
  if (TOOL_CALL_LINE.test(s)) return true
  if (looksLikeToolCallJson(s)) return true
  const fence = s.match(/```[a-z]*[ \t]*\n([\s\S]*?)```/i)
  if (fence && looksLikeToolCallJson(fence[1])) return true
  return false
}

/** 剥掉工具调用语法（整块 / 裸标签 / 围栏 JSON / 裸调用行）。没有这类标记时原样返回。 */
export function stripToolMarkup(text) {
  let value = String(text == null ? '' : text).replace(/\r\n?/g, '\n')
  if (!value.trim()) return ''
  // 换成空串（不是换行）：整行独占的块连它前面的换行一起吃掉，句子之间不会多出空行。
  for (const re of TOOL_BLOCK_PATTERNS) value = value.replace(re, '')
  // 围栏 JSON：只有内容像调用才整块丢，普通代码块不动。
  value = value.replace(/(?:^|\n)[ \t]*```([a-z]*)[ \t]*\n([\s\S]*?)```[ \t]*(?=\n|$)/gi, (whole, lang, body) => (
    looksLikeToolCallJson(body) ? '' : whole
  ))
  value = value
    .split('\n')
    .map((line) => {
      if (!line.trim()) return ''
      // 整行以工具标签 / 竖线 token / 裸调用开头：不是话，整行丢。
      if (TOOL_LINE_START.test(line)) return ''
      if (PIPE_TOKEN_LINE.test(line)) {
        const first = (line.match(PIPE_TOKEN) || [])[0] || ''
        if (isToolPipeToken(first)) return ''
      }
      if (TOOL_CALL_LINE.test(line)) return ''
      if (looksLikeToolCallJson(line)) return ''
      let out = line
      if (TOOL_TAG_ANY.test(out)) out = out.replace(TOOL_TAG, ' ')
      if (PIPE_TOKEN.test(out)) {
        PIPE_TOKEN.lastIndex = 0
        out = out.replace(PIPE_TOKEN, (tok) => (isToolPipeToken(tok) ? ' ' : tok))
      }
      PIPE_TOKEN.lastIndex = 0
      if (out === line) return line
      // 行内夹着标签：只删标签，两侧真话保留。
      return out.replace(/[ \t]{2,}/g, ' ').trim()
    })
    .join('\n')
  return value.replace(/\n{3,}/g, '\n\n').trim()
}
// 行内 markdown 只清标记、不整条拦：`**加粗**`、`` `代码` `` 里的字可能是真话。
const INLINE_MD = [
  /\*\*([^*\n]{1,200})\*\*/g,
  /(?<![`\w])`([^`\n]{1,200})`(?![`\w])/g,
]
const MD_HEADING_LINE = /^[ \t]{0,3}#{1,6}[ \t]+\S/
const MD_LIST_LINE = /^[ \t]*(?:[-*+•]|\d{1,2}[.)])[ \t]+\S/

// 客服腔：一次命中 2 个以上，或命中一个「强特征」就整条不发。
// 这份清单留在代码里（不进提示词）——写进前缀反而会把语气往那边拽。
const SERVICE_PHRASES = [
  '有什么可以帮您', '有什么可以帮你', '很高兴为您', '很高兴为你', '为您服务', '为你服务',
  '如有需要', '感谢您的', '请您稍等', '祝您生活愉快', '请问还有什么', '希望能帮到您',
  '如有疑问', '欢迎随时', '感谢理解', '竭诚',
]
const SERVICE_STRONG = /^[\s]*(?:亲|您好)[，,～~!！]/i
// 自我介绍式声明：作为 AI / 我是助手这类「客服开场白」。
const SELF_INTRO = /作为(?:一个|一名|一位)?\s*(?:AI|A\.I\.|人工智能|语言模型|助手|智能助手)|我是(?:一(?:个|名|位))?\s*(?:AI|A\.I\.|人工智能|助手|语言模型|智能助手)|我作为\s*(?:DeepSeek|助手|AI|人工智能)|本(?:AI|助手)/i

function stripInlineMarkdown(text) {
  let out = String(text == null ? '' : text)
  for (const re of INLINE_MD) out = out.replace(re, '$1')
  return out
}

/**
 * 出站闸：一条气泡在发出去之前过这里。三条出口（插件收信、桥、桌面端）共用同一套判据。
 *
 * 返回 { ok, reason, text }：
 *   · ok=false 时**不该发**，reason 是代号（tool-markup / markdown / service-tone / self-intro），
 *     照原样发出去最坏的结果是被群里看笑话，所以宁可这条不发、也不冒险。
 *   · ok=true 时 text 是清洗后的文本（工具语法已剥、行内标记已清）。
 *
 * 判据放在代码里、不放在人设/前缀里：提示词里点名坏句子，等于给它当锚点。
 */
export function fenceText(text) {
  const raw = String(text == null ? '' : text)
  if (!raw.trim()) return { ok: true, reason: '', text: '' }

  // ① 工具调用语法：剥完没东西 = 整条都是语法；还剩话就把语法剥掉再往后判。
  let value = stripToolMarkup(raw)
  if (!String(value || '').trim()) {
    if (looksLikeToolMarkup(raw)) return { ok: false, reason: 'tool-markup', text: raw }
    return { ok: true, reason: '', text: '' }
  }
  if (looksLikeToolMarkup(value)) return { ok: false, reason: 'tool-markup', text: raw }

  // ② Markdown 标题 / 列表：气泡里不该出现文档结构。
  const lines = value.split('\n')
  for (const line of lines) {
    if (MD_HEADING_LINE.test(line) || MD_LIST_LINE.test(line)) {
      return { ok: false, reason: 'markdown', text: raw }
    }
  }

  // ③ 客服腔：整段像在接待客户就别发。
  const hits = SERVICE_PHRASES.filter((phrase) => value.includes(phrase)).length
  if (hits >= 2 || SERVICE_STRONG.test(value)) return { ok: false, reason: 'service-tone', text: raw }

  // ④ 自我介绍式声明。
  if (SELF_INTRO.test(value)) return { ok: false, reason: 'self-intro', text: raw }

  return { ok: true, reason: '', text: stripInlineMarkdown(value).trim() }
}
// #endregion tool-markup-guard


/** 去掉漏出来的内部盘算；全被丢光就返回空串（这一轮当作没说话）。 */
export function stripLeakedPlanner(text) {
  // 先剥工具调用语法：它属于「不该发出去」的一类，和盘算同样处理。
  const value = stripToolMarkup(String(text == null ? '' : text))
  if (!value.trim()) return ''
  const kept = value
    .split(/\n{2,}/)
    .filter((block) => !BLOCK_PATTERNS.some((re) => re.test(block)))
    .map((block) => block
      .split('\n')
      .map((line) => (line.trim() ? salvageLine(line) : ''))
      .filter((line) => line.trim())
      .join('\n'))
    .filter((block) => block.trim())
  return stripBannedPhrases(kept.join('\n\n').trim())
}

/**
 * 发送前清洗的**可观测版**：和 stripLeakedPlanner 结果一致，但额外回报「丢掉了哪些行」。
 *
 * 为什么要它：以前静默丢弃，漏了一条（比如「回了汐阳那句。」）只能等主人在群里撞见，
 * 然后又去补一条正则——永远补不完。现在把丢掉的行记进本地留存，主人在面板「时间线」
 * 就能看到「哪些写法被当成了盘算」，才知道该不该再收紧判据。
 *
 * 丢弃行的归集是逐行精确比对（整行消失才算）：一行被部分捞回（比如「回了X那句。真话」
 * 只剩「真话」）不会进 dropped，因为它整行没消失。这是刻意的近似——报告「哪条写法被判死」
 * 比逐字节审计更有用。
 */
export function cleanForSend(text) {
  const value = String(text == null ? '' : text)
  const cleaned = stripLeakedPlanner(value)
  const before = value.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)
  if (!before.length) return { text: cleaned, dropped: [] }
  const after = new Set(cleaned.split(/\r?\n/).map((s) => s.trim()).filter(Boolean))
  const dropped = before.filter((line) => !after.has(line))
  return { text: cleaned, dropped }
}

/**
 * 主人明确拉黑的三句（2026-10-27）：「这条我记下了」「这条我认」「本鱼最喜欢的一句话」。
 * 提示词里已经写了别用，这里再拦一道：只删包含它的那一行，别把整段真话一起扔了。
 */
export const BANNED_PHRASES = ['这条我记下了', '这条我认', '本鱼最喜欢的一句话']

export function stripBannedPhrases(text) {
  const value = String(text == null ? '' : text)
  if (!value.trim()) return ''
  const kept = value
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .filter((line) => !BANNED_PHRASES.some((phrase) => line.includes(phrase)))
  return kept.join('\n').replace(/\n{3,}/g, '\n\n').trim()
}

/**
 * 一轮说的话拆成几个气泡：**每一个换行都算一条**。
 *
 * 原来只认空行，理由是「单换行可能是一句长话的折行」。但实测模型不用空行分段，
 * 它写两条消息时就是一个换行（主人 2026-10-26：「存不了 图在桥的临时目录 /
 * 你丢进 大肥鱼 目录 我再收」又被合成了一条，说这完全是 BUG）。
 * 折行和分条在聊天里本来就分不开，宁可多一条也不要把两句压成一个气泡。
 *
 * 另外人设卡的示例里用「／」当分隔符（「不许说胖！… ／ ？你再说一遍试试」），
 * 所以单独一个全角 ／、或者两侧带空格的半角 /，也当分条 —— 规则和提示词对齐，
 * 不然她按示例写、代码却当成一句话。半角斜杠只在两侧有空格时才拆，免得切坏 5/10 这种。
 */
export function splitBubbles(text) {
  // 兜底：调用方就算漏了清洗，也不能把工具调用语法拆成几条发出去
  // （2026-11-01 群里那三条 `<invoke …>` 就是这么来的）。
  const value = stripToolMarkup(String(text == null ? '' : text)).replace(/\r\n?/g, '\n')
  const raw = value
    .split(/\n+|／+|\s+\/\s+|；|;/)
    .map((part) => part.trim())
    .filter(Boolean)
  const parts = []
  for (const part of raw) {
    if (part.length <= 120) {
      parts.push(part)
      continue
    }
    const sentences = part.split(/(?<=[。！？!?])/).map((x) => x.trim()).filter(Boolean)
    parts.push(...(sentences.length ? sentences : [part]))
  }
  return capBubbles(parts, MAX_BUBBLES)
}

/** 一轮最多发几条：超出的不丢，并进第 5 条，宁可长一条也不刷屏。 */
// 一轮最多两条（主人 2026-11-18 收紧；以前是 5，怕丢信息，现在明确两条就够）。
export const MAX_BUBBLES = 2

export function capBubbles(parts, limit = MAX_BUBBLES) {
  const list = Array.isArray(parts) ? parts.filter(Boolean) : []
  if (list.length <= limit) return list
  const kept = list.slice(0, Math.max(1, limit - 1))
  kept.push(list.slice(Math.max(1, limit - 1)).join(' '))
  return kept
}

/** 从 content 里挑出图片块（保留原始块，调用方自己决定怎么处理）。 */
export function imagesOf(content) {
  if (!Array.isArray(content)) return []
  return content.filter((block) => block && block.type === 'image')
}

export function oneLine(value, max = 160) {
  const text = String(value == null ? '' : value).replace(/\s+/g, ' ').trim()
  return text.length > max ? text.slice(0, max - 1) + '…' : text
}

export function clampNumber(value, min, max, fallback) {
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.max(min, Math.min(max, n))
}

/**
 * 夹值，并**报告夹过没**。
 *
 * ★ 为什么需要这个：「夹了但不说话」和「假成功」是一件事的两面 —— 主人手改 json
 *   写了 0.1，被悄悄夹成 0.15，值变了却没人知道，他下次还会以为自己填的是 0.1。
 *   越界也是失败，要说话（M20 精神）。
 *
 * @returns {{value:number, clamped:boolean, asked:number|null, note:string}}
 */
export function clampNumberReporting(value, min, max, fallback) {
  const raw = Number(value)
  if (!Number.isFinite(raw)) {
    return { value: fallback, clamped: false, asked: null, note: '' }
  }
  const value_ = Math.max(min, Math.min(max, raw))
  if (value_ === raw) return { value: value_, clamped: false, asked: raw, note: '' }
  return {
    value: value_,
    clamped: true,
    asked: raw,
    note: `填的 ${raw} 超出 ${min}–${max}，已按 ${value_} 生效`,
  }
}

/** 工具名 / 扩展 id 只留安全字符。 */
export function sanitizeId(value, fallback = 'x') {
  const text = String(value == null ? '' : value).replace(/[^a-zA-Z0-9_-]/g, '_').replace(/^_+/, '')
  return text || fallback
}

/** 截断但不切出半个代理对。 */
export function sliceSafe(text, max) {
  const s = String(text == null ? '' : text)
  if (s.length <= max) return s
  let end = max
  const code = s.charCodeAt(end - 1)
  if (code >= 0xd800 && code <= 0xdbff) end -= 1
  return s.slice(0, end)
}

/**
 * 浅合并：只覆盖对象里显式给出的键；数组整体替换。
 * 用于设置补丁，避免把默认值里的嵌套对象丢掉。
 */
export function mergePatch(base, patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return base
  const out = { ...(base && typeof base === 'object' && !Array.isArray(base) ? base : {}) }
  for (const [key, value] of Object.entries(patch)) {
    if (value && typeof value === 'object' && !Array.isArray(value)
      && out[key] && typeof out[key] === 'object' && !Array.isArray(out[key])) {
      out[key] = mergePatch(out[key], value)
    } else {
      out[key] = value
    }
  }
  return out
}
