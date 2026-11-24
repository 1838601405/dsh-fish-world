# 内置进来的外部代码

本插件有几段代码是从别的开源项目**抄进来**的（不是借鉴思路，是逐行搬）。每搬一件在这里登记一条，五样齐全：上游是哪、抄了什么、抄的时候有什么问题、我们改了哪几处、最后一次核对上游是什么时候。

许可证义务见 `THIRD-PARTY-NOTICES.md`；上游原文的版权声明在对应文件头与那里保留。

---

## dsh-feiyu-mood（心情：判断 + 衰减 + 时间线）

- **上游**：<https://github.com/Yuuyuko-uu/dsh-feiyu-mood> · MIT · 作者 Yuuyuko-uu
- **抄时的版本**：commit `7eb89c1bf971bd2255a9e79972328dee59d51f5c`（tag `v0.5.0`，package.json version 0.5.0）
- **抄了哪些文件、约多少行**：只抄 `lib/index.js`（上游共 1271 行 / 68KB）里的**一部分**，落成本仓 `lib/mood.mjs`（约 400 行）：
  - 状态结构与规整：`blankState` / `normState` → `blankMood` / `normalizeMood`
  - 时间衰减：`decay` / `noteDecay`（心情半衰期 12 小时、单根情绪 90 分钟、走够 3 格记一条）
  - 判断：`judge` / `parseDelta` / `判断系统` prompt / `干活轮补充` / `搭话轮补充`（逐字移植）
  - 文本抽取：`fullTextOf` / `stripBridgePrefix`（网桥人设前缀那两刀）
  - 应用判定：`applyDelta`（大心情只吃 1/3、七根情绪即时动）
  - 旧数据挑「面板当时显示的那条」：`pickBestLegacyMood`（口径与旧 `collectMood` 一致）
  - **没抄**：`systemPrompt` 注入（injectMode 那套）、`client.js` 挂饰、设置页与 `config.json`、多 slot（一份心情绑一个会话）、`webServer` 全部路由、`selfupdate.mjs`、`assets/`。
- **抄时已知的问题**：`state.json` **无上限增长** —— 抄时（2026-11-24）已经 **2.09MB**（实测 2,090,415 字节），当天 13:00 还在被写；根因是时间线只追加、没有条数与体积上限，多 slot 又把 N 份心情堆在同一个文件里。这条正是本次内置要治的病，所以新格式不抄它的结构。
- **我们改了哪几处**：
  1. **数据换文件换结构**：落 `<世界根>/鱼的状态/心理/心情.json`，只有「当前心情 + 时间线」两样；硬上限 `MOOD_MAX_BYTES = 200KB`、`MOOD_TIMELINE_DAYS = 14`、`MOOD_PER_DAY_MAX = 24` 全部是**代码常量**，每次写入都裁剪（超了丢最旧）。
  2. **会话钩子换接口**：上游挂在 `agent.ctx` 的 `agent/inbox/inserted` + `agent/turn-stopping`；本插件用自己已有的 `session/event`（`user/message` / `assistant/message` / `turn/end`），判断仍走串行 `judgeChain`。
  3. **只判主人会话**：上游靠 `targetSession` 配置指定，这里没有配置文件，写死「主人会话」（心情属于鱼自己，旁路会话不烧 token）。
  4. **名字写死**：判断 prompt 里的自称 / 称呼由配置项变成常量 `MOOD_SELF_NAME = '蓝鲸娘'`、`MOOD_OWNER_NAME = '主人'`；`selfAliases` 留空（不走别名行）。
  5. **`autoJudge` 变常量**：`MOOD_AUTO_JUDGE = true`（上游是配置项）。
  6. **新增一次性幂等迁移** `migrateLegacyMood`：心情.json 不存在 && state.json 存在 → 先备份 `state.json.bak-YYYYMMDD-HHmmss` → 只搬「collectMood 当时会选中的那条 best」+ 最近 7 天时间线，其余丢弃；重复调用直接跳过。**衰减计时（lastDecayAt）从迁移那一刻重新起算**，不沿用旧值 —— 实测真机那份 best 的时间是 10-28（隔了 27 天），沿用旧计时会把刚搬来的值当场抹回基线，判据 4 当场作废（2026-11-24 第一次真机迁移踩到，已修）。
  7. **新增断档信号**：面板读数多一个 `disabled` 字段（心情.json 不存在 = 内置没落地 = 心情能力停用），**不退回**旧 `state.json` 的冻结值。
  8. **不做的两件**：不注入 systemPrompt（心情不进她的嘴，只进面板）、不写任何上游轮询 / 更新监控（上游更新主人自己每周看）。
- **最后一次核对上游**：2026-11-24（抄的就是这一天；此后未再核对）。

---

## dsh-fish-memory（记忆：写入端）

- **上游**：<https://github.com/Yuuyuko-uu/dsh-fish-memory> · 「Yuuyuko-uu 插件许可 1.2」（允许安装/修改/商用；再分发代码或实质部分须保留许可、在 README 写明派生来源并说明改动）· 作者 Yuuyuko-uu
- **参考的版本**：npm `dsh-fish-memory@1.6.6`（2026-11-24 从 npm 取 tarball —— 本机当时已经没装这个包）
- **没有复制代码**：`lib/memory-write.mjs` 是独立写的写入端。只按它的**数据文件格式**对齐：
  - 文件：`$DSH_HOME/fish-memory/session-<会话id>.json`，顶层 `version / policy / memories / traces / deleted`；
  - 条目：`id / text / at / createdAt / category / importance / emotion / tags / source / reinforcedAt / lastReinforcedDay / related`，可选 `事实键`；
  - 房间线索：读取端的 `roomOfSession` 从 `traces[].query` 里认 `group:xxx` / `private:xxx`，所以写入时补一条 `{ query: chatKey, kind: 'write' }`。
  这么做是为了让读取端（`lib/memory-hub.mjs` 的召回、`lib/memory-digest.mjs` 的每日摘要、提示词里那段「你记得的事」）一行都不用改，旧记忆也不丢。
- **为什么要有**：2026-11-24 主人拍板卸掉上游（和心情一起，理由是重复的第二套）。但读取端一直在、写入端没了 —— 卸完以后**读得到、写不进去**，新对话不再产生记忆。这一层补的是写入。
- **我们改了哪几处（与上游的口径差异）**：
  1. **靠工具调用记，不额外调模型**：鱼自己调 `fish_world(action=remember)`；上游也是「常驻提示告诉她该记就直接记」的机制，我们照这个思路，但入口并进鱼世界已有的 `fish_world` 工具，不再注册独立工具（工具列表不膨胀）。
  2. **上限写死代码常量**：`MEMORY_MAX_ITEMS = 2000`，每次写入裁剪；没有上游那套 policy 面板（每日配额 / 半衰期调节）。
  3. **坏文件不覆盖**：会话库解析失败就报错返回，不整份重写（上游是读出来改完再写回）。
  4. **写入 trace**：见上，为了重启后仍能认出这份库属于哪个房间。
  5. **没有搬的**：设置页与 `client.js`、扩词 / 提炼 / 检索那一整套（读取端本来就是我们自己的 `memory-hub`）、`selfupdate.mjs`、Web UI 路由、默认开关与迁移逻辑。
- **许可要求**：因为没有把上游代码放进仓库，不触发许可第 5 条的再分发义务；来源、版本与差异仍在此登记，`THIRD-PARTY-NOTICES.md` 有同一条。
- **最后一次核对上游**：2026-11-24（参考的就是这一天的 npm 包）。
