// 出站身份闸（主人 2026-11-26 拍板「装」）判据：发送前核对登录号，不符拒发。
// 改坏哪行会红：① ident 核对被删/跳过 → ①③④红；② 期望号比对反了 → ②红；
// ③ 查不到却放行 → ③红；④ 没配期望号也拦 → ④红。
import assert from 'node:assert';
import test from 'node:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createQQ } from '../lib/qq.mjs';

const HOMES = [];
function freshHome() {
  const h = mkdtempSync(join(tmpdir(), 'wg-outbound-'));
  HOMES.push(h);
  return h;
}

function makeQq(home, expected, loginUserId) {
  let sent = 0;
  // 期望号在**桥配置**里（bridgeConfig 读 <home>/qq-bridge-config.json）；
  // 发送闸门读的是**鱼世界配置**的 qq 段 —— 两处分开写清楚。
  // ④（不配期望号）也要写桥配置，否则白名单先拒，测不到闸本身。
  const raw = { 私聊QQ: '1838601405' };
  if (expected != null) raw['出站期望账号'] = expected;
  writeFileSync(join(home, 'qq-bridge-config.json'), JSON.stringify(raw), 'utf8');
  // ★ view() 让 transportMode() 判定为 astrbot 通道 —— 否则 call() 会打到
  //   真的协议端（127.0.0.1:3000），测试就变成往真号发消息了。
  const astrbot = {
    view: () => ({ canUseForQQ: true }),
    callOneBot: async (action) => {
      if (action === 'get_login_info') {
        if (loginUserId == null) return { ok: false, error: 'bridge-down' };
        return { ok: true, retcode: 0, data: { user_id: loginUserId, nickname: 'n' } };
      }
      // 发文字的实发动作是 send_private_msg / send_group_msg（不是 send_msg）。
      if (action === 'send_private_msg' || action === 'send_group_msg') {
        sent++;
        return { ok: true, retcode: 0, data: { message_id: 1 } };
      }
      return { ok: true, retcode: 0, data: {} };
    },
  };
  const qq = createQQ({
    home,
    config: () => ({ qq: { enabled: true, respectBridgeSwitches: false } }),
    logger: { info() {}, warn() {} },
    sandbox: null,
    astrbot,
  });
  return { qq, sentCount: () => sent };
}

test('① 登录号不符期望 → 拒发，发送端零调用', async () => {
  const home = freshHome();
  const { qq, sentCount } = makeQq(home, '457310173', '1838601405');
  const r = await qq.send('private:1838601405', [{ kind: 'text', text: '测' }], { force: true });
  assert.equal(r.ok, false, '不符必须拒发');
  assert.match(r.reason, /outbound-identity/, '拒发原因要写明身份不符');
  assert.equal(sentCount(), 0, '身份不符时一个 send_msg 都不许发');
});

test('② 登录号与期望一致 → 正常发出', async () => {
  const home = freshHome();
  const { qq, sentCount } = makeQq(home, '457310173', '457310173');
  const r = await qq.send('private:1838601405', [{ kind: 'text', text: '测' }], { force: true });
  assert.equal(r.ok, true, '对号要照常发');
  assert.equal(sentCount(), 1, '对号放行且真的发出去了');
});

test('③ 身份查不到（协议端不在线）→ 拒发，不静默放行', async () => {
  const home = freshHome();
  const { qq, sentCount } = makeQq(home, '457310173', null);
  const r = await qq.send('private:1838601405', [{ kind: 'text', text: '测' }], { force: true });
  assert.equal(r.ok, false, '查不到身份时不静默放行');
  assert.match(r.reason, /outbound-identity-unreachable/, '拒发原因要写明查不到');
  assert.equal(sentCount(), 0, '查不到时一个 send_msg 都不许发');
});

test('④ 没配期望号 → 闸未启用，放行', async () => {
  const home = freshHome();
  const { qq, sentCount } = makeQq(home, null, '1838601405');
  const r = await qq.send('private:1838601405', [{ kind: 'text', text: '测' }], { force: true });
  assert.equal(r.ok, true, '没配期望号时闸不拦');
  assert.equal(sentCount(), 1, '没配期望号时照常发出');
});
