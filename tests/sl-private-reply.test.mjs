// #sl 只回主人私聊（主人 2026-11-24 定案 · 任务 sl_private_reply）
//
// 定案三句：
//   ① 只有**绑定主人**（关系表 owner.qqId = 1838601405）发的 #sl 才处理；
//   ② 处理了也**只回主人私聊** private:1838601405 —— 哪怕命令是从群里发的；
//   ③ 群里 / 外人一律不发：非主人的 #sl 零回复。
//
// 这份夹具用**假 world + 假 qq + 假 deliver**：不连真 QQ、不落盘（worldPath 给空串，
// 所有写盘分支都按「没绑工作区」跳过）。发送端记录 { chatKey, text }，投递端记录整包 payload。
//
// 每条测试的注释都写明「改坏哪行会红」。
import assert from 'node:assert/strict'
import test from 'node:test'

import { createQQInbox } from '../lib/qq-inbox.mjs'

const OWNER = '1838601405'
const OWNER_PRIVATE = 'private:' + OWNER

const cleanSid = (id) => String(id == null ? '' : id).replace(/^session-/, '')

/**
 * 假夹具。
 * @param {Array} targets  白名单目标（chatKey / kind / sessionId / mode / cursorAt）
 * @param {object} rows    chatKey → 该房间的最近消息（qq.recent 返回）
 * @param {Function} [deliverImpl]  自定义 deliver 返回值（默认会话路径 {ok:true}）
 */
function fixture({ targets, rows = {}, deliverImpl, cfg } = {}) {
  const items = targets.map((t) => ({ enabled: true, mode: '', cursorAt: 0, ...t }))
  const sent = []      // 发送端：{ chatKey, text }
  const delivered = [] // 投递端：deliver 的整包 payload
  const activity = []

  const qq = {
    loginInfo: async () => ({ ok: true, userId: '777', nickname: '鱼' }),
    isMuted: () => false,
    // 事件端口给一个没人监听的口：拉QQ事件 一次 fetch 就失败返回 0，
    // 免得真机上 3002 有桥在跑、把真实事件混进断言。
    bridgeConfig: () => ({ 目标会话: '', 事件端口: 59999 }),
    recent: async (chatKey) => ({ ok: true, messages: rows[chatKey] || [] }),
    send: async (chatKey, segments) => {
      sent.push({ chatKey, text: segments.map((s) => s.text).join('') })
      return { ok: true }
    },
    sendTextBatch: async (chatKey, texts) => {
      for (const text of texts) sent.push({ chatKey, text })
      return { ok: true }
    },
    forward: async () => ({ ok: true, entries: [] }),
    groupNotices: async () => ({ ok: true, notices: [] }),
    poke: async () => ({ ok: true }),
  }

  const world = {
    // worldPath 留空 ⇒ worldRootOf()='' ⇒ 入库/留痕/记忆预热全部按「没绑工作区」跳过。
    status: () => ({ worldPath: '' }),
    listRelations: () => ({ owner: { qqId: OWNER }, people: [] }),
    chatTargets: () => items.filter((t) => t.enabled !== false && t.sessionId),
    chatWhitelist: () => items.slice(),
    chatTargetForSession: (id) => items.find((t) => cleanSid(t.sessionId) === cleanSid(id)) || null,
    markChatSeen: (chatKey, patch) => {
      const t = items.find((x) => x.chatKey === chatKey)
      if (t) t.cursorAt = Number(patch && patch.at) || t.cursorAt
    },
    // 没有任何测试会话是「主人会话」——#sl 这条硬路由必须在非主人会话上也成立。
    isOwnerSession: (id) => cleanSid(id) === 'owner',
    ownerSession: () => 'owner',
    appendSecurity: () => ({ ok: true }),
  }

  // sendMessage=true：出站总开关开着，才轮得到「目标选错」暴露成断言失败。
  // cfg 可覆盖个别键（比如 batchEnabled:false —— 攒批开着时消息会先进桶，
  // 断言「零投递」就测不出「丢弃分支被删」了，那条变异必须能红）。
  const platforms = {
    platform: () => ({ enabled: true, readHistory: true, sendMessage: true, groupReplyMode: 'shy', historyLimit: 20, ...(cfg || {}) }),
  }

  const inbox = createQQInbox({
    qq,
    world,
    platforms,
    logger: { warn() {}, info() {}, debug() {} },
    activity: { append: (row) => activity.push(row) },
    deliver: async (payload) => {
      delivered.push(payload)
      return deliverImpl ? deliverImpl(payload) : { ok: true }
    },
  })

  return { inbox, sent, delivered, activity, items }
}

const GROUP = { chatKey: 'group:20002', kind: 'group', sessionId: 'session-g20002', mode: 'frenzy' }
const FRIEND = { chatKey: 'private:5000', kind: 'private', sessionId: 'session-p5000' }
// 主人自己的私聊在真机白名单里被 world 拦着（那条线归桥管），但只要它以某种方式成了
// 投递目标，回复就只能落在主人私聊上 —— 这条钉的是目标值本身（含主人号取自关系表）。
const OWNER_CHAT = { chatKey: OWNER_PRIVATE, kind: 'private', sessionId: 'session-powner', mode: '' }

// ── ① 主人私聊发 #sl → 回复目标 = private:1838601405 ─────────────────────
// 改红哪行：sl回复目标 里把主人号来源改错（写死别的号 / 读桥配置不读关系表）
//          ⇒ deliver 的 chatKey 与回合结束的发送目标都不是 1838601405，两条断言都红。
test('主人私聊发 #sl → 投递与回复都落在 private:1838601405', async () => {
  const fx = fixture({ targets: [OWNER_CHAT] })

  const r = await fx.inbox.ingestFromBridge({
    chatKey: OWNER_PRIVATE, messageId: 'm1', sender: OWNER, text: '#sl', at: 1000,
  })
  assert.equal(r.delivered, true, '主人的 #sl 要被处理')
  assert.equal(fx.delivered.length, 1)
  assert.equal(fx.delivered[0].chatKey, OWNER_PRIVATE, '★ 投递目标 = 主人私聊')
  assert.equal(fx.delivered[0].kind, 'private')

  await fx.inbox.onTurnEnd({ sessionId: 'session-powner', text: '状态正常' })
  assert.equal(fx.sent.length, 1, '★ 回合结束要发一条')
  assert.equal(fx.sent[0].chatKey, OWNER_PRIVATE, '★ 回复目标 = 主人私聊')
})

// ── ② 主人群里发 #sl → 仍只回私聊，绝不进群 ───────────────────────────────
// 改红哪行：ingestFromBridge 里 `chatKey: sl回 || key0` 的 `sl回 ||` 去掉
//          ⇒ 投递目标退回 group:20002，第一条断言红；
//          onTurnEnd 里 `if (slChatKey)` 那道硬路由删掉 ⇒ 回合结束发进群，后两条断言红。
test('主人群里发 #sl → 投递改写成私聊，回合结束只发私聊、群里零发送', async () => {
  const fx = fixture({ targets: [GROUP] })

  const r = await fx.inbox.ingestFromBridge({
    chatKey: 'group:20002', messageId: 'm2', sender: OWNER, text: '#sl', at: 2000,
  })
  assert.equal(r.delivered, true, '群档位是 frenzy（每条都回），主人的 #sl 要被处理')
  assert.equal(fx.delivered.length, 1)
  assert.equal(fx.delivered[0].chatKey, OWNER_PRIVATE, '★ 投递目标被硬改写成主人私聊（不是群）')
  assert.equal(fx.delivered[0].kind, 'private')

  await fx.inbox.onTurnEnd({ sessionId: 'session-g20002', text: '状态正常' })
  assert.equal(fx.sent.length, 1, '★ 只发一条')
  assert.equal(fx.sent[0].chatKey, OWNER_PRIVATE, '★ 回合结束只发主人私聊')
  assert.equal(fx.sent.filter((x) => x.chatKey.startsWith('group:')).length, 0, '★ 群里零发送')
})

// ── ③ 非主人任何位置发 #sl → 零回复（现状钉死） ───────────────────────────
// 改红哪行：ingestFromBridge 的 `if (senderId !== 主人) … return command` 丢弃分支删掉
//          ⇒ 非主人的 #sl 被投递并回话，delivered/sent 断言红；
//          tick 里 L1064 那个同样的丢弃分支删掉 ⇒ 轮询路径那半也红。
test('非主人在群里 / 私聊发 #sl → 零投递零回复', async () => {
  const fx = fixture({ targets: [GROUP, FRIEND] })

  const inGroup = await fx.inbox.ingestFromBridge({
    chatKey: 'group:20002', messageId: 'n1', sender: '600', text: '#sl', at: 3000,
  })
  assert.equal(inGroup.reason, 'command', '★ 群里外人的 #sl 直接当命令丢弃')
  const inPrivate = await fx.inbox.ingestFromBridge({
    chatKey: 'private:5000', messageId: 'n2', sender: '5000', text: '#sl', at: 3001,
  })
  assert.equal(inPrivate.reason, 'command', '★ 私聊外人的 #sl 同样丢弃')

  assert.equal(fx.delivered.length, 0, '★ 一条都不投')
  // 不投 ⇒ 这一轮根本不会开、也不会有 turn/end ⇒ 回合结束这一步无从谈起。
  // （不去手调 onTurnEnd 充数：那是「鱼已经说完了」的出口，硬塞一句正文当然会发。）
  assert.equal(fx.sent.length, 0, '★ 零回复')
})

// ── ④ 轮询路径（tick）：主人在群里发 #sl → 同样改写 + 只回私聊 ────────────
// 改红哪行：tick 里 `chatKey: sl回 || target.chatKey` 的 `sl回 ||` 去掉
//          ⇒ 投递目标退回群，第一条断言红；
//          `|| sl回`（#sl 不进攒批桶）去掉 ⇒ #sl 被攒进桶、这一轮根本不投，
//          delivered.length===1 的断言红（攒批要等安静窗口，测试里等不到）。
test('tick 轮询：主人群里发 #sl → 直投且目标是私聊，回合结束只发私聊', async () => {
  const fx = fixture({
    targets: [{ ...GROUP, cursorAt: 1000 }],
    rows: { 'group:20002': [{ id: 't1', userId: OWNER, nickname: '主人', text: '#sl', at: 2000, parts: [] }] },
  })

  const r = await fx.inbox.tick()
  assert.equal(r.ok, true)
  assert.equal(fx.delivered.length, 1, '★ #sl 不进攒批桶，这一轮就直投（改坏 `|| sl回` 这里红）')
  assert.equal(fx.delivered[0].chatKey, OWNER_PRIVATE, '★ 投递目标 = 主人私聊')

  await fx.inbox.onTurnEnd({ sessionId: 'session-g20002', text: '状态正常' })
  assert.equal(fx.sent.length, 1)
  assert.equal(fx.sent[0].chatKey, OWNER_PRIVATE, '★ 回复只去主人私聊')
  assert.equal(fx.sent.filter((x) => x.chatKey.startsWith('group:')).length, 0, '★ 群里零发送')
})

// ── ⑤ 轮询路径（tick）：外人发 #sl → 零投递 ───────────────────────────────
// 改红哪行：tick 里 `if (String(raw.userId) !== 主人) { … continue }` 那个丢弃分支删掉
//          ⇒ 外人的 #sl 被投出去，delivered 断言红。
test('tick 轮询：群里外人发 #sl → 零投递零回复', async () => {
  const fx = fixture({
    // batchEnabled:false —— 攒批开着时消息先进桶，「零投递」就测不出丢弃分支被删了。
    cfg: { batchEnabled: false },
    targets: [{ ...GROUP, cursorAt: 1000 }],
    rows: { 'group:20002': [{ id: 't2', userId: '600', nickname: '路人', text: '#sl', at: 2000, parts: [] }] },
  })

  const r = await fx.inbox.tick()
  assert.equal(r.ok, true)
  assert.equal(fx.delivered.length, 0, '★ 外人的 #sl 一条都不投')
  // 没投就没有这一轮，自然没有 turn/end —— 不手调 onTurnEnd 充数（那是已说完话的出口）。
  assert.equal(fx.sent.length, 0, '★ 零回复')
})

// ── ⑥ API 直回路径：目标在投递包里就已经是私聊 ────────────────────────────
// 会话不活时 delivery-router 会拿**这份 payload 的 chatKey** 直接调 API 发出去，
// 那条路不经过 onTurnEnd —— 所以 chatKey 必须在投递时就改写好。
// 改红哪行：同 ②，`sl回 || key0` 的 `sl回 ||` 去掉 ⇒ payload.chatKey 是群，断言红。
test('API 直回路径：#sl 的投递包 chatKey 已是主人私聊', async () => {
  const fx = fixture({
    targets: [GROUP],
    // 模拟 delivery-router 落到 API 直回：当场回完，没有 turn/end。
    deliverImpl: () => ({ ok: true, replied: true, mode: 'api' }),
  })

  await fx.inbox.ingestFromBridge({
    chatKey: 'group:20002', messageId: 'a1', sender: OWNER, text: '#sl', at: 4000,
  })
  assert.equal(fx.delivered.length, 1)
  assert.equal(fx.delivered[0].chatKey, OWNER_PRIVATE, '★ API 直回按这份 chatKey 发，必须是主人私聊')
  assert.equal(fx.delivered[0].kind, 'private')
  assert.equal(fx.sent.length, 0, 'API 直回不走 onTurnEnd（这条只是确认没有第二条）')
})

// ── ⑦ 硬路由独立于 bound：#sl 之后同会话又进来一条普通群消息 ──────────────
// boundSessions 会在每条消息投递时按**它自己的房间**改写；如果 #sl 的回复只靠 bound，
// 这里 #sl 那一轮结束时 bound 已经被改回群 ⇒ 回复进群（泄漏）。
// 改红哪行：onTurnEnd 开头 `取sl私聊回(sessionId)` 那道 mark（或投递处 `记sl私聊回`）删掉
//          ⇒ 第一次 onTurnEnd 发进 group:20002，断言红。
test('#sl 后同会话又来一条普通群消息：#sl 那一轮仍只发私聊，普通那一轮照常发群', async () => {
  const fx = fixture({ targets: [GROUP] })

  await fx.inbox.ingestFromBridge({
    chatKey: 'group:20002', messageId: 's1', sender: OWNER, text: '#sl', at: 5000,
  })
  // 同一会话紧接着一条普通群消息：它把 bound 改回群（这正是 mark 存在的理由）。
  await fx.inbox.ingestFromBridge({
    chatKey: 'group:20002', messageId: 's2', sender: '600', nickname: '路人', text: '在吗', at: 5001,
  })
  assert.equal(fx.delivered.length, 2)
  assert.equal(fx.delivered[0].chatKey, OWNER_PRIVATE)
  assert.equal(fx.delivered[1].chatKey, 'group:20002', '普通消息照常投回原房间')

  // 第一轮结束 = #sl 那一轮：mark 还在 ⇒ 只发私聊。
  await fx.inbox.onTurnEnd({ sessionId: 'session-g20002', text: '状态正常' })
  assert.equal(fx.sent.length, 1)
  assert.equal(fx.sent[0].chatKey, OWNER_PRIVATE, '★ #sl 那一轮只发主人私聊（mark 压过已被改回群的 bound）')

  // 第二轮结束 = 普通那一轮：mark 已消费，按 bound 回原房间。
  await fx.inbox.onTurnEnd({ sessionId: 'session-g20002', text: '在的' })
  assert.equal(fx.sent.length, 2)
  assert.equal(fx.sent[1].chatKey, 'group:20002', '★ 普通消息的回复照常回群（#sl 的硬路由只劫它自己那一轮）')
})
