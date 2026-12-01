import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter/foundation.dart' show kIsWeb;

import '../../data/bridge_web.dart' if (dart.library.io) '../../data/bridge_stub.dart' as bridge;
import '../../data/open_url_web.dart' if (dart.library.io) '../../data/open_url_stub.dart' as opener;
import '../../ui/fish_nav.dart';
import '../../ui/sidebar.dart';
import '../../ui/fish_tooltip.dart';
import '../../theme/whale_tokens.dart';
import '../../data/ui_store.dart';
import '../../data/ui_store_watch.dart';
import '../../data/local_store.dart';
import '../../data/ui_state_sync.dart';
import '../../data/qq_gateway.dart';

part 'setup_checklist_part.dart';

/// 引导条持久化键（2026-12-01 L4：走桥侧 ui_state）。
const String fishSetupHiddenKey = 'fw.setup.hidden';
const String fishSetupCollapsedKey = 'fw.setup.collapsed';

/// 首次设置清单：6 步，全部用现有接口判定；每步一个可执行动作。
class FishSetupChecklist extends StatefulWidget {
  /// 测试注入：非 null 就跳过桥调用，直接用这份步骤。
  ///
  /// ★ 为什么必须有这个钩子：步骤来自 `qqGateway`（条件导入的实现），
  ///   widget 测试里桥不可用 ⇒ 只能造出「1/4 未完成」那一种状态，
  ///   「4/4 全部完成就消失」这条判据会**假绿**（列表根本没渲染，当然 findsNothing）。
  ///   有了它，完成态/收起态都能在测试里真造出来。
  final List<({String title, String desc, bool done})>? debugSteps;
  /// 测试注入：直接给桥侧状态（跳过真实桥）。null = 走真桥。
  final Map<String, String>? debugUiState;
  const FishSetupChecklist({super.key, this.debugSteps, this.debugUiState});
  @override
  State<FishSetupChecklist> createState() => _FishSetupChecklistState();
}

// `_StepState` / `_Step` 已随渲染一起搬到 setup_checklist_part.dart（瘦身，见那边注释）。

class _FishSetupChecklistState extends State<FishSetupChecklist> with UiStoreWatch {
  bool _loading = true;
  bool _collapsed = readLocal(fishSetupCollapsedKey) == '1';
  /// ★ L4：永久关闭也进内存，Web 侧不落本地（只读桥），靠桥读回来。
  bool _hidden = readLocal(fishSetupHiddenKey) == '1';
  final Set<int> _openSteps = <int>{};
  List<_Step> _steps = const [];
  final Map<int, String> _err = {};
  final Map<int, String> _okMsg = {};
  final Set<int> _busy = {};
  String _webui = 'http://127.0.0.1:5099';

  @override
  void initState() {
    super.initState();
    // 测试注入：跳过桥，直接用给的步骤（见 widget.debugSteps 的注释）
    final seed = widget.debugSteps;
    if (seed != null) {
      _steps = [
        for (final s in seed)
          _Step(
            title: s.title,
            desc: s.desc,
            state: s.done ? _StepState.done : _StepState.todo,
            actionLabel: '',
          ),
      ];
      _loading = false;
    } else {
      _load();
    }
    // ★ L4：桥侧真值。测试可用 debugUiState 注入；生产走真桥（读不到就保留本地）。
    final injected = widget.debugUiState;
    if (injected != null) {
      _applyUiState(injected);
    } else {
      _syncUiStateFromBridge();
    }
  }

  void _applyUiState(Map<String, String> remote) {
    if (remote.containsKey(fishSetupCollapsedKey)) {
      _collapsed = remote[fishSetupCollapsedKey] == '1';
    }
    if (remote.containsKey(fishSetupHiddenKey)) {
      _hidden = remote[fishSetupHiddenKey] == '1';
    }
  }

  /// ★ L4：桥侧是引导状态的唯一真值。
  ///   桌面读到就镜像进本地；Web 只在内存里用。桥不通 ⇒ 什么都不做（保留本地/当前值）。
  Future<void> _syncUiStateFromBridge() async {
    final remote = await uiStateLoadPreferred();
    if (remote == null || !mounted) return;
    bool has(String k) => remote.containsKey(k);
    if (has(fishSetupHiddenKey) || has(fishSetupCollapsedKey)) {
      setState(() => _applyUiState(remote));
    }
    // ★ 迁移：老用户的关闭状态只在本地 —— 桥缺这个键就补种一次，面板才看得到。
    await uiStateSeedMissingBridge(remote);
  }

  @override
  List<String> get storeKeys => const [
        'model.draft.baseUrl',
        'model.draft.model',
        'model.draft.key',
        // ★ 2026-11-29 阶段二：这两个键的真值在 local_store，但设置页清完会广播一声，
        //   保活后页面不重建，靠这里收通知把自己刷回来。
        fishSetupHiddenKey,
        fishSetupCollapsedKey,
      ];

  @override
  void onStoreChanged(String key) {
    if (!mounted || _loading) return;
    if (key == fishSetupHiddenKey || key == fishSetupCollapsedKey) {
      setState(() {
        _hidden = readLocal(fishSetupHiddenKey) == '1';
        _collapsed = readLocal(fishSetupCollapsedKey) == '1';
      });
      _syncUiStateFromBridge();
      return;
    }
    _load();
  }

  Future<void> _load() async {
    if (!kIsWeb) { await _loadDesktop(); return; }
    final p = await bridge.bridgeFishProfileGet();
    final model = await bridge.bridgeModelConfig();
    final snap = await bridge.bridgeFishSnapshot();
    final proto = await bridge.bridgeProtocolStatus();
    final st = await bridge.bridgeQqState() ?? await bridge.bridgeQqStatus();
    final targets = await bridge.bridgeQqTargets();
    if (!mounted) return;
    final owner = (p?['owner'] as Map?) ?? const {};
    final os = (owner['session'] as Map?) ?? const {};
    final ownerSession = [os['bridge'], os['config'], os['relation']].map((e) => (e ?? '').toString()).firstWhere((e) => e.isNotEmpty, orElse: () => '');
    final sessions = (p?['sessions'] as List?) ?? const [];
    final sessionExists = ownerSession.isNotEmpty && sessions.any((e) => e is Map && (e['id'] ?? '').toString() == ownerSession);
    final ownerAlive = owner['sessionAlive'] == true || sessionExists;
    final modelOk = model != null && (model['baseUrl'] ?? '').toString().isNotEmpty && (model['model'] ?? '').toString().isNotEmpty && model['hasKey'] == true;
    var qqOn = false;
    var readOn = false;
    final qqMap = (snap?['qq'] as Map?) ?? const {};
    final platform = (qqMap['platform'] as Map?) ?? const {};
    for (final f in ((platform['fields'] as List?) ?? const [])) {
      if (f is Map && f['key'] == 'enabled') qqOn = f['value'] == true;
      if (f is Map && f['key'] == 'readHistory') readOn = f['value'] == true;
    }
    final qqCfg = (qqMap['config'] as Map?) ?? const {};
    final ownerBound = ownerAlive || ((qqCfg['私聊QQ'] ?? '').toString().isNotEmpty && (qqCfg['目标会话'] ?? '').toString().isNotEmpty);
    final protoStatus = (proto?['status'] as Map?) ?? const {};
    final protoEnabled = protoStatus['enabled'] == true;
    final w = (proto?['webui'] ?? '').toString();
    if (w.isNotEmpty) _webui = w;
    final login = (st?['login'] as Map?) ?? const {};
    final logged = login['ok'] == true;
    final list = ((targets?['targets'] as List?) ?? (targets?['items'] as List?) ?? const []);
    final wlOk = list.isNotEmpty && list.every((e) => e is Map && (e['sessionId'] ?? '').toString().isNotEmpty);

    final todo = <_Step>[];
    var activeAssigned = false;
    void add(String title, String desc, bool done, String label, Future<void> Function() act, int idx, {bool gated = false}) {
      final blocked = gated && !ownerBound;
      _StepState st;
      if (_err.containsKey(idx)) { st = _StepState.error; }
      else if (done) { st = _StepState.done; }
      else if (blocked) { st = _StepState.todo; }
      else if (!activeAssigned) { st = _StepState.active; activeAssigned = true; }
      else { st = _StepState.todo; }
      todo.add(_Step(title: title, desc: (blocked && !done) ? '先完成第 1 步' : desc, state: st, actionLabel: label, action: blocked ? null : act, error: _err[idx]));
    }

    add('绑定主人会话', ownerBound ? '主人会话正常' : '把鱼的消息投到你的会话里', ownerBound, '去绑定', () async { FishNav.go(NavRoute.profile); }, 0);
    add('填模型 API', modelOk ? '模型配置完整' : '地址 / 模型 / Key 三样都要有', modelOk, '去设置', () async { FishNav.focus(NavRoute.settings, 'settings.model'); }, 1, gated: true);
    add('启用 QQ', (qqOn && readOn) ? 'QQ 主开关和读历史都开着' : '主开关 + 读历史一次开两个', qqOn && readOn, '启用', () async {
      setState(() => _busy.add(2));
      final a1 = await bridge.bridgeQqField('enabled', true);
      final b1 = await bridge.bridgeQqField('readHistory', true);
      if (!mounted) return;
      setState(() => _busy.remove(2));
      if (a1 == null || b1 == null || a1['ok'] != true || b1['ok'] != true) {
        setState(() => _err[2] = '启用失败：' + ((a1?['error'] ?? b1?['error'] ?? '没连上主程序').toString()));
      } else { setState(() => _err.remove(2)); }
      await _load();
    }, 2, gated: true);
    add('拉起协议端', protoEnabled ? '协议端目录已找到' : '找 SnowLuma 并拉起', protoEnabled, '启动并打开登录页', () async {
      final r = await bridge.bridgeProtocolStart();
      if (!mounted) return;
      if (r == null || r['ok'] != true) {
        setState(() => _err[3] = '启动失败：' + (r?['error'] ?? '没连上主程序').toString());
      } else {
        setState(() => _err.remove(3));
        final w2 = (r['webui'] ?? _webui).toString();
        await Future.delayed(const Duration(milliseconds: 1500));
        opener.openUrl(w2);
      }
      await _load();
    }, 3, gated: true);
    add('登录 QQ', logged ? '已登录' : '打开登录页扫码；首次要先设 WebUI 密码', logged, '去登录', () async { opener.openUrl(_webui); }, 4, gated: true);
    add('加白名单', wlOk ? '白名单已配好' : '每个群/好友都要选投到哪个会话', wlOk, '去添加', () async { FishNav.focus(NavRoute.platforms, 'qq.whitelist', field: 'qq.group'); }, 5, gated: true);
    // ★ 2026-11-28 平台页收口【A】：原来这里「全部完成就自动收成一条」，
    //   现在改成 build 里 allDone 直接不渲染（desktop 4/4 与 web 6/6 同一套），
    //   所以自动收起这段删掉 —— 留着会和「完成即消失」打架。
    setState(() { _steps = todo; _loading = false; });
  }

  Future<void> _loadDesktop() async {
    final st = await qqGateway.loginState();
    final cfgR = await qqGateway.loadConfig();
    final cfg = (cfgR?['config'] as Map?) ?? const {};
    final proto = (st?['protocol'] as Map?) ?? const {};
    final login = (st?['login'] as Map?) ?? const {};
    final protoRunning = proto['running'] == true;
    final logged = login['ok'] == true;
    final base = (cfg['baseUrl'] ?? '').toString();
    final allow = (cfg['allowChats'] as List?) ?? const [];
    final enabled = cfg['enabled'] == true;
    final w = (proto['webui'] ?? 'http://127.0.0.1:5099').toString();
    _webui = w;
    final todo = <_Step>[
      _Step(title: '配协议端地址', desc: base.isEmpty ? '默认 127.0.0.1:3000，可改' : '当前 ' + base, state: base.isNotEmpty ? _StepState.done : _StepState.active, actionLabel: '去填写', action: () async { FishNav.focus(NavRoute.platforms, 'qq.access'); }),
      _Step(title: '启动协议端', desc: protoRunning ? '协议端在跑' : '拉起本机 SnowLuma，等 5099 监听', state: protoRunning ? _StepState.done : _StepState.active, actionLabel: '启动', action: () async { await qqGateway.startProtocol(); await _load(); }),
      _Step(title: '登录 QQ', desc: logged ? '已登录' : '打开 5099 扫码登录', state: logged ? _StepState.done : _StepState.todo, actionLabel: '去登录', action: () async { opener.openUrl(_webui); }),
      _Step(title: '加白名单并启用', desc: allow.isNotEmpty && enabled ? '白名单已配好' : '加群/好友，并打开 QQ 主开关', state: allow.isNotEmpty && enabled ? _StepState.done : _StepState.todo, actionLabel: '去添加', action: () async { FishNav.focus(NavRoute.platforms, 'qq.whitelist', field: 'qq.group'); }),
    ];
    var activeAssigned = false;
    for (var i = 0; i < todo.length; i++) {
      if (todo[i].state == _StepState.done) continue;
      todo[i] = _Step(title: todo[i].title, desc: todo[i].desc, state: activeAssigned ? _StepState.todo : _StepState.active, actionLabel: todo[i].actionLabel, action: todo[i].action, error: _err[i]);
      activeAssigned = true;
    }
    setState(() { _steps = todo; _loading = false; });
  }

  Future<void> _saveDraftAndTest() async {
    final b = (UiStore.get('model.draft.baseUrl') ?? '').trim();
    final m = (UiStore.get('model.draft.model') ?? '').trim();
    final k = (UiStore.get('model.draft.key') ?? '').trim();
    setState(() => _busy.add(1));
    final r = await bridge.bridgeModelConfigSave(baseUrl: b, model: m, apiKey: k);
    if (!mounted) return;
    setState(() => _busy.remove(1));
    if (r == null || r['ok'] != true) {
      setState(() => _err[1] = '保存失败：' + (r == null ? '没连上主程序' : (r['error'] ?? '未知错误').toString()));
      return;
    }
    UiStore.set('model.draft.key', '');
    await _testModel();
  }

  Future<void> _testModel() async {
    // 先核对「已保存配置」和设置页当前输入，别拿旧配置测。
    final saved = await bridge.bridgeModelConfig();
    if (!mounted) return;
    final sb = (saved?['baseUrl'] ?? '').toString().trim();
    final sm = (saved?['model'] ?? '').toString().trim();
    final db = (UiStore.get('model.draft.baseUrl') ?? '').trim();
    final dm = (UiStore.get('model.draft.model') ?? '').trim();
    final dk = (UiStore.get('model.draft.key') ?? '').trim();
    if ((db.isNotEmpty && db != sb) || (dm.isNotEmpty && dm != sm) || dk.isNotEmpty) {
      setState(() { _okMsg.remove(1); _err[1] = '有未保存的修改，先保存再测'; });
      return;
    }
    setState(() => _busy.add(1));
    final r = await bridge.bridgeChat([{'role': 'user', 'content': '你好，用一句话回我'}], );
    if (!mounted) return;
    setState(() => _busy.remove(1));
    if (r != null && r['ok'] == true) {
      final reply = (r['reply'] ?? '').toString().trim();
      setState(() { _err.remove(1); _okMsg[1] = '连接成功' + (reply.isEmpty ? '' : '：' + (reply.length > 24 ? reply.substring(0, 24) + '…' : reply)); });
    } else {
      setState(() { _okMsg.remove(1); _err[1] = '测试失败：' + (r == null ? '没连上主程序' : (r['error'] ?? '未知错误').toString()); });
    }
  }

  static const Map<int, List<List<String>>> _docs = {
    0: [['为什么', '鱼在这个会话里说话，记忆也落在这个工作区。'], ['怎么做', '鱼的设定 → 主人 → 选会话保存。'], ['常见问题', '没绑时下面 5 步都会显示不可用。']],
    1: [['为什么', '独立运行时鱼靠它说话（DSH 里有宿主模型可跳过）。'], ['怎么做', '地址 + 模型名 + Key 三样都要填，点「测试连接」验证。'], ['常见问题', '只填 Key 不填地址会失败；401 是 Key 不对。']],
    2: [['为什么', '打开后鱼才会收发 QQ。'], ['怎么做', '一个主开关，同时打开「收发」和「读聊天历史」。'], ['常见问题', '只开一个不算启用。']],
    3: [['为什么', 'QQ 消息要经 SnowLuma 的 OneBot 接口进来。'], ['怎么做', '点「启动并打开登录页」，浏览器会弹 5099。'], ['常见问题', '找不到协议端目录 → 设环境变量 SNOWLUMA_DIR。']],
    4: [['为什么', '协议端没登录，OneBot 端口就不开，鱼收不到消息。'], ['怎么做', '在 5099 先设 WebUI 密码，再扫码登 QQ。'], ['常见问题', 'WebUI 密码不是 QQ 密码；登录态会过期，需重登。']],
    5: [['为什么', '决定鱼能在哪些群/私聊说话。'], ['怎么做', '从 QQ 选择群/好友 → 选「投到哪个会话」→ 启用。'], ['常见问题', '没选会话的条目不会收信；主人私聊不用加。']],
  };

  void _toggleCollapsed(bool value) {
    setState(() => _collapsed = value);
    // ★ L4：本地立即生效（桌面），再尽力推桥；断桥不回滚（不重置）。Web 只推桥。
    uiStateWriteThrough(fishSetupCollapsedKey, value ? '1' : '0');
  }

  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    if (_loading) return const SizedBox.shrink();
    // ★ 2026-11-28 平台页收口【A】三态之一：手动永久关闭（点过「×」就不再出现）。
    //   恢复入口在设置页（「重新显示首次引导」会清掉这个键）。
    //   ★ P2：读的是**落盘**的 local_store，不是 UiStore 内存表 —— 桌面版重启后仍然关闭。
    if (_hidden) return const SizedBox.shrink();
    final doneCount = _steps.where((s) => s.state == _StepState.done).length;
    final allDone = doneCount == _steps.length && _steps.isNotEmpty;
    // ★ 三态之二：全部完成 → **不渲染**（不是收成一条「已就绪」）。
    //   desktop 4/4 与 web 6/6 走同一套判定 —— 原来 desktop 连收都不收，是两套逻辑。
    if (allDone) return const SizedBox.shrink();
    final progress = _steps.isEmpty ? 0.0 : doneCount / _steps.length;

    // ★ 三态之三：未完成 + 收起态 —— 只占一行（≤40px），不带进度条。
    //   原来收起态仍带标题(16px) + 进度条 + 上下 padding ≈ 90px，等于没收起。
    //   具体渲染在 setup_checklist_part.dart 的 _collapsedBar。
    if (_collapsed) return _collapsedBar(context, scheme, doneCount);

    final header = Row(children: [
      Icon(Icons.rocket_launch_outlined, size: WhaleTokens.iconMd, color: scheme.primary),
      const SizedBox(width: 8),
      Text('开始使用鱼的世界', style: TextStyle(fontSize: WhaleTokens.fsTitle, fontWeight: FontWeight.w700, color: scheme.onSurface)),
      const SizedBox(width: 8),
      Text(doneCount.toString() + ' / ' + _steps.length.toString(), style: TextStyle(fontSize: WhaleTokens.fsSmall, color: scheme.onSurfaceVariant)),
      const Spacer(),
      IconButton(
        visualDensity: VisualDensity.compact,
        tooltip: '收起',
        onPressed: () => _toggleCollapsed(true),
        icon: Icon(Icons.expand_less, size: WhaleTokens.iconMd, color: scheme.onSurfaceVariant),
      ),
      // ★ 永久关闭：设置页能恢复，所以这里给「×」而不是彻底销毁。
      IconButton(
        visualDensity: VisualDensity.compact,
        tooltip: '不再显示（设置页可以恢复）',
        onPressed: _hidePermanently,
        icon: Icon(Icons.close, size: WhaleTokens.iconMd, color: scheme.onSurfaceVariant),
      ),
    ]);
    final bar = Padding(
      padding: const EdgeInsets.only(top: 6, bottom: 4),
      child: ClipRRect(
        borderRadius: BorderRadius.circular(WhaleTokens.rSm),
        child: LinearProgressIndicator(value: progress, minHeight: 4, backgroundColor: scheme.onSurface.withValues(alpha: .08), color: scheme.primary),
      ),
    );
    return Container(
      key: const ValueKey('setup-guide'),
      margin: const EdgeInsets.only(bottom: 12),
      padding: const EdgeInsets.fromLTRB(16, 10, 10, 8),
      decoration: BoxDecoration(color: scheme.surface, borderRadius: BorderRadius.circular(WhaleTokens.rMd), border: Border.all(color: scheme.outlineVariant)),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        header,
        bar,
        // 收起态已在上面单独 return（只占一行），走到这里一定是展开态
        const SizedBox(height: 4),
        for (var i = 0; i < _steps.length; i++) _row(context, i, _steps[i]),
      ]),
    );
  }

  /// 永久关闭：写落盘的 `fw.setup.hidden`，build 立刻返回空。
  ///
  /// 为什么不是「删掉这个组件」：主人可能过几天想再看一遍，所以留设置页的恢复入口
  /// （「重新显示首次引导」清 hidden + collapsed）。这样既满足「彻底离开页面」，
  /// 又不会让人后悔时找不到。
  /// ★ P2：落盘（local_store）而不是内存表 —— 桌面版重启后不该自己回来。
  void _hidePermanently() {
    _hidden = true;
    setState(() {});
    // ★ L4：写穿桥（桌面同时写本地）—— 关一次，桌面和面板都不再出现。
    uiStateWriteThrough(fishSetupHiddenKey, '1');
  }

}
