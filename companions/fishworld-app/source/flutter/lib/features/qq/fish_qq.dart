import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter/foundation.dart' show kIsWeb;

import '../../data/bridge.dart';
import '../../data/asr_probe.dart';
import '../../data/fish_data.dart';
import '../../data/qq_gateway.dart';
import '../../theme/whale_tokens.dart';
import '../../ui/card_kit.dart';
import '../../core/ui_motion.dart';
import '../../core/page_visibility.dart';
import '../ui_kit/ui_kit.dart';
import '../ui_kit/layout_kit.dart';
import '../../ui/fish_nav.dart';
import '../../ui/sidebar.dart';
import '../ui_kit/setup_checklist.dart';
import '../../data/open_url_web.dart'
    if (dart.library.io) '../../data/open_url_stub.dart' as opener;
import '../../data/ui_store.dart';

part 'qq_widgets.dart';
part 'qq_widgets_card.dart';
part 'qq_widgets_bili.dart';
part 'qq_widgets_field.dart';
part 'qq_widgets_num.dart';
part 'qq_widgets_misc.dart';
part 'qq_widgets_undelivered.dart';
part 'qq_part_person_rules.dart';
part 'qq_part_person_ui.dart';
part 'qq_part_person_page.dart';
part 'qq_part_qzone_logic.dart';
part 'qq_part_qzone_ui.dart';
part 'qq_part_pick_targets.dart';
part 'qq_part_bili_forward.dart';
part 'qq_part_protocol.dart';
part 'qq_part_qq_card.dart';

// ★ 第 6 段 #20①（2026-11-27）：这两个原是 State 里的 static 成员，
//   part 里的 mixin 方法看不到实例 static ⇒ 提到文件级（同库私有，part 可见）。
const List<List<String>> kQqCapGroups = [
  ['收发', 'enabled,sendMessage,dailyMessages,stickerSubType'],
  ['读取', 'readHistory,groupNotice,videoFrames,forwardExpand'],
  [
    '攒批与开口',
    // ★ 2026-12-01 文言中转（工单七）：放这一组 —— 它改的是「怎么说」，跟攒批/开口同一类。
    //   后端真值在 qq.outbound.wenyanRelay；面板走 platforms 镜像键（http.mjs 里同步写回）。
    'batchEnabled,batchQuietSec,batchUnfinishedExtraSec,batchMaxWaitSec,liveContextCount,wenyanRelay'
  ],
  ['空间与外发', 'qzoneEnabled,qzoneDailyDiary,autoPokeBack,pokeTalk'],
];

/// chatKey 前缀就是类型真源：`group:` = 群，`private:` = 好友。
/// 不另存 type 字段——存了就有两份真源，早晚对不上。
bool isQqGroupKey(Map<String, Object?> m) =>
    (m['chatKey'] ?? '').toString().startsWith('group:');


// ignore_for_file: prefer_interpolation_to_compose_strings

// 本页调色板：在页面 build 时从 Theme 派生，子组件统一读这几个变量。
Color _canvas = Colors.transparent; // 画布用全局辉光，不在这里平涂
Color _card = Colors.transparent;
Color _line = Colors.transparent;
Color _text = Colors.transparent;
Color _muted = Colors.transparent;
Color _error = Colors.transparent;
Color _positive = Colors.transparent;
Color _success = Colors.transparent;
Color _onPrimary = Colors.transparent;

void qqApplyPaletteForTest(ColorScheme s) => _applyPalette(s);

void _applyPalette(ColorScheme s) {
  _canvas = Colors.transparent;
  _card = s.surface; // ★ 2026-11-29 UI 收口：外层卡底 = scheme.surface（原为深一档的次级面 #232A36）
  _line = s.outlineVariant;
  _text = s.onSurface;
  _success = WhaleTokens.successFor(s.brightness);
  _muted = s.onSurfaceVariant;
  _error = s.error;
  _positive = s.primary;
  _onPrimary = s.onPrimary;
}

/// 测试桩：12s 轮询真跑了几次（判据 3b「不可见时轮询要停」拿它数）。
int debugQqPollCount = 0;

class FishPlatformsPage extends StatefulWidget {
  const FishPlatformsPage({super.key});
  @override
  State<FishPlatformsPage> createState() => _FishPlatformsPageState();
}

class _FishPlatformsPageState extends State<FishPlatformsPage> with QqRulesPart, QqQzoneLogicPart, QqQzoneUiPart, QqBiliForwardPart, QqProtocolPart, QqCardPart {
  Future<FishSnapshot> _future = FishWorld.load();
  final _groupCtl = TextEditingController();
  final _groupNameCtl = TextEditingController();
  // 好友单独一组：QQ 号 + 可选备注。和群分开，是因为 chatKey 前缀不同
  // （group: / private:），混在一个输入框里没法校验，也没法显示类型。
  final _friendCtl = TextEditingController();
  final _friendNameCtl = TextEditingController();
  final _baseCtl = TextEditingController();
  final _tokenCtl = TextEditingController();
  Map<String, dynamic>? _live;
  bool _busy = false;

  /// ★ 2026-12-01 T4：桥「未投队列」条数。重启 DSH 后绑定会话没被拉起时，消息会排进桥的队列；
  ///   这里读出来显示在「连接」区，并给一个「一键补投」入口（redeliver all）。
  int _pending = 0;

  /// ★ 2026-12-01 L22/T3：语音转写就绪状态（面板「平台/QQ」卡显示一行）。
  AsrProbe _asr = const AsrProbe(false, 0, '', '');

  Future<void> _loadAsr() async {
    try {
      final dir = await qqGateway.asrModelDir();
      final p = probeAsrModel(dir);
      if (mounted) setState(() => _asr = p);
    } catch (_) {/* 读不到就保持未就绪，不编 */}
  }

  Future<void> _loadPending() async {
    try {
      final r = await qqGateway.undelivered();
      final c = (r?['count'] as num?)?.toInt() ?? 0;
      if (mounted && c != _pending) setState(() => _pending = c);
    } catch (_) {/* 读不到就当 0，不打扰 */}
  }

  Future<void> _redeliverAll() async {
    try {
      await qqGateway.redeliver(all: true);
    } catch (_) {}
    await _loadPending();
  }
  bool _protocolBusy = false;
  bool _protoRunning = false;
  bool _protoKnown = false;
  bool _advOpen = false;
  bool _needAuth = false;
  String _testMsg = '';
  bool _testErr = false;
  String _webui = 'http://127.0.0.1:5099';
  bool _autoOpened = false;
  String? _loginHintUrl;
  String _actionMsg = '';
  bool _actionErr = false;
  bool _actionBusy = false;
  VoidCallback? _retryAction;
  bool _preview = false;
  // ⭐ 2026-11-20（主人要求 A）：桥超窗未投的消息。
  //   以前「投不进去就丢掉」只写桥日志，主人看不到 —— 这里存下来给卡片显示。
  Map<String, dynamic>? _undelivered;
  bool _undeliveredBusy = false;
  bool _picking = false;

  // ⭐ 2026-11-28：对人的记录（Sherlock）已挪到「鱼的记忆」页 → FishPersonRecords。
  //   关系数据和平台无关，不该混在平台页的 tab 里；状态与逻辑随面板走
  //   （qq_part_person_page.dart），本页不再持有。

  // ⭐ 2026-11-23：QQ 空间（面板侧看/互动），QQ 平台「空间」二级。
  //   状态（额度）与列表分开拉：额度每次进页都要，列表等主人点「翻一翻」。
  //   _qzBusy 罩住翻页/点赞/评论——额度和互动句柄都经不起并发点。
  Map<String, dynamic>? _qzStatus;
  bool _qzLoading = false;
  bool _qzBusy = false;
  bool _qzLoaded = false; // 翻过一次才有资格谈「空态」
  String _qzErr = '';
  final _qzTargetCtl = TextEditingController(); // 目标 QQ 号，留空=自己
  final _qzProfileCtl = TextEditingController(); // 资料卡查询号
  List<Map<String, dynamic>> _qzItems = const [];
  int _qzTotal = 0;
  int _qzPos = 0;
  bool _qzHasMore = false;
  Map<String, dynamic>? _qzProfile;

  // ★ 2026-11-28 工单：一级 = 平台（QQ / B站，只有两个），
  //   二级 = 当前平台内部（QQ: 接入 / 空间 / 规则）。两级的层级不能混。
  int _platform = 0; // 0=QQ 1=B站
  // ★ 2026-11-29 平台页重排：QQ 二级从 3 个变 4 个 —— 接入 / 名单 / 空间 / 规则。
  //   拆的理由：原来「接入」一卡五段（协议头/今日动态/接入配置+运行状态/允许名单+档位/能力开关），
  //   卡高超过一屏；名单相关的东西和「连接/配置」不是一件事，放一起谁都找不到。
  int _qqTab = 0; // 0=接入 1=名单 2=空间 3=规则
  // B站 原来没有二级；2026-11-29：拆 账号 / 状态 / 能力开关。
  //   最小页「账号」也有内容（账号卡 + 登录动作 + 同步时间），不会只剩两行字加大空白。
  int _biliTab = 0; // 0=账号 1=状态 2=能力开关
  final Map<String, Object?> _draft = {};
  Map<String, dynamic>? _config;
  List<Map<String, dynamic>> _localChats = const [];
  final Map<String, bool> _chatEnabledDraft = {};
  final FocusNode _groupFocus = FocusNode();
  String _ownerQQValue = '';
  void _rememberOwner(FishSnapshot data) {
    _ownerQQValue = data.qq.configText('私聊QQ');
  }

  Timer? _timer;

  /// 名单页的搜索词（2026-11-29：名单多了以后找不到人是常态；只筛列表，不改数据）。
  String _chatQuery = '';

  // B站·能力开关 页的筛选状态（2026-11-29）
  String _biliQuery = '';
  bool _biliOnlyOn = false;
  bool _biliShowAll = false;

  /// 当前可见性（null = 还没读过）。保活后 mounted 恒真，轮询靠它起停。
  bool? _visible;

  @override
  void initState() {
    super.initState();
    final cached = UiStore.get('fw.platforms.live');
    if (cached != null) {
      try {
        final raw = jsonDecode(cached);
        if (raw is Map) _live = Map<String, dynamic>.from(raw);
      } catch (_) {}
    }
    FishNav.registerField('qq.group', _groupFocus);    // ★ 2026-11-28：从旧单一 tab 键迁移到「平台 + 平台内二级」两级。
    _migrateTabFromLegacy();
    _loadPending(); // T4：进来就读一次未投队列条数
    _loadAsr();     // L22：进来就读一次语音转写就绪状态
    // setup_checklist 的「去填写 / 去添加」落在 QQ 卡里的 qq.access / qq.whitelist：
    //   先切回 QQ 平台 + 接入二级，锚点才会注册到（否则停在别的二级上找不到）。
    FishNav.registerOpener('qq.access', _openQqAccess);
    FishNav.registerOpener('qq.whitelist', _openQqList);
    _loadLive();
    // ⭐ 2026-11-20：超窗未投的消息要在进页面时就拿到 ——
    //   这是「主人以为没回」的现场，不能等他自己点刷新才出现。
    _loadUndelivered(silent: true);
    // 「空间」同理：进页先拿状态（额度），列表等主人点「翻一翻」。
    if (_platform == 0 && _qqTab == 2) _loadQzone();
    // ★ 2026-11-29 阶段二：12s 轮询不再在 initState 里无条件起 —— 保活后页面一直挂着，
    //   不可见还每 12s 打两个桥。改由 didChangeDependencies 按 PageVisibility 起停。
    _loadConfig();
    bridgeHealth().then((ok) {
      if (mounted) setState(() => _preview = !ok);
    }).catchError((_) {});
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    // ★ 2026-11-29 阶段二：可见性变了就起停轮询（保活后 mounted 恒真，必须靠这个信号）。
    final visible = PageVisibility.of(context);
    if (visible == _visible) return;
    _visible = visible;
    if (visible) {
      _startTimer(pullNow: true);
    } else {
      _stopTimer();
    }
  }

  /// 起 12s 轮询；[pullNow] = 刚变可见，立刻补拉一次（别让主人看着 12 秒前的数据）。
  void _startTimer({bool pullNow = false}) {
    _stopTimer();
    if (pullNow) {
      _loadLive(silent: true);
      // 未投队列跟着一起刷：新丢的消息要在 12 秒内出现在卡上，
      // 否则主人还是会以为「发了没回」。silent 不转圈，不打扰。
      _loadUndelivered(silent: true);
    }
    _timer = Timer.periodic(const Duration(seconds: 12), (_) {
      debugQqPollCount++;
      _loadLive(silent: true);
      _loadUndelivered(silent: true);
    });
  }

  void _stopTimer() {
    _timer?.cancel();
    _timer = null;
  }

  @override
  void dispose() {
    _stopTimer();
    _groupFocus.dispose();
    _baseCtl.dispose();
    _tokenCtl.dispose();
    _groupCtl.dispose();
    _groupNameCtl.dispose();
    _friendCtl.dispose();
    _friendNameCtl.dispose();
    _qzTargetCtl.dispose();
    _qzProfileCtl.dispose();
    super.dispose();
  }

  static const Map<String, String> _modeLabels = {
    'shy': '社恐',
    'quiet': '安静',
    'normal': '正常',
    'active': '活跃',
    'frenzy': '狂热',
  };

  /// 旧 `fw.platforms.tab`（单一 0..4）迁移到两级键：
  ///   0=QQ接入 1=B站 2=规则 3=对人的记录(已挪到鱼的记忆→落到接入) 4=空间。
  /// ★ 2026-11-29：QQ 二级多了「名单」，旧编号整体后移 —— 空间 1→2、规则 2→3。
  ///   存过的旧值必须跟着换算，否则主人下次打开会落在错的一级上。
  void _migrateTabFromLegacy() {
    final p = int.tryParse(UiStore.get('fw.platforms.platform') ?? '');
    final t = int.tryParse(UiStore.get('fw.platforms.qqtab') ?? '');
    final b = int.tryParse(UiStore.get('fw.platforms.bilitab') ?? '');
    if (b != null) _biliTab = b.clamp(0, 2);
    if (p != null || t != null) {
      if (p != null) _platform = p == 1 ? 1 : 0;
      if (t != null) _qqTab = _remapOldQqTab(t);
      return;
    }
    switch (int.tryParse(UiStore.get('fw.platforms.tab') ?? '')) {
      case 1:
        _platform = 1;
        break;
      case 2:
        _qqTab = 3; // 旧「规则」= 2 → 新 3
        break;
      case 4:
        _qqTab = 2; // 旧「空间」= 1 → 新 2
        break;
      default:
        break;
    }
  }

  /// 旧的 QQ 二级编号（0 接入 / 1 空间 / 2 规则）→ 新的（0 接入 / 1 名单 / 2 空间 / 3 规则）。
  /// 已经存过新编号的不受影响：新值里 1 表示名单，2 表示空间 —— 与旧值语义冲突，
  /// 所以用 `fw.platforms.qqtab.v` 记一个版本位，老键只当「旧编号」读一次。
  int _remapOldQqTab(int t) {
    final v = UiStore.get('fw.platforms.qqtab.v') ?? '';
    if (v == '2') return t.clamp(0, 3); // 已经是新编号
    // 旧编号：0→0、1→2（空间）、2→3（规则）
    return switch (t) { 1 => 2, 2 => 3, _ => 0 };
  }

  /// setup_checklist 定位到 qq.access / qq.whitelist 前，先切回对应二级，
  /// 让锚点真的注册在树上（否则停在别的二级上就找不到）。
  void _openQqAccess() {
    if (!mounted) return;
    if (_platform != 0 || _qqTab != 0) {
      setState(() {
        _platform = 0;
        _qqTab = 0;
      });
    }
  }

  /// 锚点 `qq.whitelist` 现在在「名单」二级（2026-11-29 从接入里拆出来的）。
  void _openQqList() {
    if (!mounted) return;
    if (_platform != 0 || _qqTab != 1) {
      setState(() {
        _platform = 0;
        _qqTab = 1;
      });
    }
  }

  /// 读桥的超窗未投队列。
  ///
  /// ★ 这是「丢弃要可见」的落点：桥投不进去的消息以前只写它自己的日志，
  ///   主人以为没回。现在拿上来显示，并给「补投」按钮由主人决定要不要让它回。
  Future<void> _loadUndelivered({bool silent = false}) async {
    if (!silent) setState(() => _undeliveredBusy = true);
    try {
      final r = await qqGateway.undelivered();
      if (!mounted) return;
      setState(() {
        _undelivered = r;
        _undeliveredBusy = false;
      });
    } catch (_) {
      if (!mounted) return;
      setState(() => _undeliveredBusy = false);
    }
  }

  /// 未投条数（读不出来就算 0，不显示卡片）。
  int _undeliveredCount() {
    final d = _undelivered;
    if (d == null || d['ok'] != true) return 0;
    final n = d['count'];
    return n is int ? n : 0;
  }

  /// 补投：id 为空表示全部。
  Future<void> _redeliver(String? id) async {
    setState(() => _undeliveredBusy = true);
    final r = await qqGateway.redeliver(id: id, all: id == null);
    if (!mounted) return;
    final ok = r?['ok'] == true;
    setState(() {
      _undeliveredBusy = false;
      _actionMsg = ok
          ? (id == null ? '已提交全部补投' : '已提交补投')
          : '补投失败：' + ((r?['error'] ?? '未知原因').toString());
      _actionErr = !ok;
      _retryAction = ok ? null : () => _redeliver(id);
    });
    // 补投后队列会变，重新读一次（稍等桥处理）
    await Future.delayed(const Duration(milliseconds: 600));
    if (mounted) await _loadUndelivered(silent: true);
  }

  Future<void> _loadConfig() async {
    final r = await qqGateway.loadConfig();
    if (!mounted) return;
    if (r != null && r['ok'] == true && r['config'] is Map) {
      setState(() => _config = Map<String, dynamic>.from(r['config'] as Map));
    }
  }

  Future<void> _saveQzone(String key, num value) async {
    final before = _config == null
        ? null
        : Map<String, dynamic>.from((_config!['qzone'] as Map?) ?? {});
    setState(() {
      final q = Map<String, dynamic>.from((_config?['qzone'] as Map?) ?? {});
      q[key] = value;
      _config = {...?_config, 'qzone': q};
    });
    final r = await bridgeConfigSave({
      'qzone': {key: value}
    });
    if (!mounted) return;
    if (r != null && r['ok'] == true) {
      _clearAction();
      if (r['config'] is Map)
        setState(() => _config = Map<String, dynamic>.from(r['config'] as Map));
    } else {
      setState(() {
        if (before != null) _config = {...?_config, 'qzone': before};
      });
      final err =
          r == null ? '没连上主程序（本地预览没有桥）' : (r['error'] ?? '未知错误').toString();
      _setAction('保存失败：' + err, err: true, retry: () => _saveQzone(key, value));
    }
  }

  void _setAction(String msg, {bool err = false, VoidCallback? retry}) {
    _actionBusy = msg.endsWith('…');
    if (!mounted) return;
    setState(() {
      _actionMsg = msg;
      _actionErr = err;
      _retryAction = retry;
    });
  }

  void _clearAction() {
    if (!mounted) return;
    setState(() {
      _actionMsg = '';
      _actionErr = false;
      _retryAction = null;
    });
  }

  void _snack(String text) {
    if (!mounted) return;
    AppToast.show(context, text);
  }

  Future<void> _loadLive({bool silent = false}) async {
    // P7-3：优先读单一状态机；老后端没有 /qq/state 时退回旧两接口。
    final r = await qqGateway.loginState();
    var protoRunning = _protoRunning;
    var webui = _webui;
    var protoKnown = _protoKnown;
    var needAuth = _needAuth;
    if (r != null) {
      final proto = r['protocol'];
      if (proto is Map) {
        protoKnown = true;
        protoRunning = proto['running'] == true;
        final w = (proto['webui'] ?? '').toString();
        if (w.isNotEmpty) webui = w;
      }
      needAuth = r['needAuth'] == true;
    }
    if (!mounted) return;
    setState(() {
      if (r != null) {
        _live = r;
        _preview = false;
      }
      _needAuth = needAuth;
      if (needAuth) _advOpen = true;
      _protoRunning = protoRunning;
      _protoKnown = protoKnown;
      _webui = webui;
    });
    if (r != null) UiStore.set('fw.platforms.live', jsonEncode(r));
  }

  Future<void> _openLogin() async {
    final ok = opener.openUrl(_webui);
    if (!mounted) return;
    _setAction(ok
        ? '已打开登录页 ' + _webui + ' · 需要扫码登录 QQ（登录后 4 秒内自动刷新）'
        : '打不开浏览器，请手动访问 ' + _webui + ' 扫码登录');
  }

  Future<void> _saveConfig() async {
    _setAction('保存中…');
    try {
      final r = await qqGateway.saveConfig(
          baseUrl: _baseCtl.text, token: _tokenCtl.text);
      if (!mounted) return;
      if (r != null && r['ok'] == true) {
        _baseCtl.clear();
        _tokenCtl.clear();
        await _loadLive(silent: true);
        if (!mounted) return;
        _setAction('接入配置已保存（回读校验通过）');
      } else {
        final err =
            r == null ? '没连上主程序（本地预览没有桥）' : (r['error'] ?? '未知错误').toString();
        _setAction('保存失败：' + err, err: true, retry: _saveConfig);
      }
    } catch (e) {
      _setAction('保存失败：' + e.toString(), err: true, retry: _saveConfig);
    }
  }

  Future<void> _toggleLive() async {
    if (_busy) return;
    final running = _live?['running'] == true;
    setState(() => _busy = true);
    try {
      final r = await qqGateway.setReceiving(!running);
      if (!mounted) return;
      if (r != null && r['ok'] == true) {
        _clearAction();
        await _loadLive(silent: true);
        if (!mounted) return;
        _snack(running ? 'QQ 接收已停止' : 'QQ 接收已开启');
      } else {
        final err =
            r == null ? '没连上主程序（本地预览没有桥）' : (r['error'] ?? '未知').toString();
        _setAction((running ? '停止接收失败：' : '开始接收失败：') + err,
            err: true, retry: _toggleLive);
      }
    } catch (e) {
      _setAction('操作失败：' + e.toString(), err: true, retry: _toggleLive);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _stopProtocol({bool restart = false}) async {
    _setAction(restart ? '正在结束旧进程…' : '正在结束协议端…');
    final r = await qqGateway.stopProtocol();
    final res = r?['result'] as Map?;
    final ok = r != null && r['ok'] == true && (res?['ok'] != false);
    if (!mounted) return;
    if (!ok) {
      final err = r == null
          ? '没连上主程序'
          : (res?['error'] ?? r['error'] ?? '结束失败').toString();
      _setAction('结束失败：' + err,
          err: true, retry: () => _stopProtocol(restart: restart));
      return;
    }
    setState(() => _protoRunning = false);
    if (restart) {
      await Future.delayed(const Duration(seconds: 1));
      if (!mounted) return;
      await _startProtocol();
      return;
    }
    await _loadLive(silent: true);
    if (!mounted) return;
    _setAction('协议端已结束（剩余进程 ' + ((res?['remaining'] ?? 0).toString()) + '）');
  }

  Future<void> _confirmStopProtocol() async {
    final ok = await showDialog<bool>(
        context: context,
        builder: (ctx) => AlertDialog(
              title: const Text('结束协议端'),
              content: const Text(
                  '这是真关进程：关掉后鱼完全收发不了，QQ 会掉线；只不想收发请用右上角「停止接收」，那个不关进程。',
                  style: TextStyle(fontSize: WhaleTokens.fsLabel)),
              actions: [
                TextButton(
                    onPressed: () => Navigator.pop(ctx, false),
                    child: const Text('取消')),
                FilledButton(
                    onPressed: () => Navigator.pop(ctx, true),
                    child: const Text('结束进程'))
              ],
            ));
    if (ok == true) await _stopProtocol();
  }

  @override
  Widget build(BuildContext context) {
    _applyPalette(Theme.of(context).colorScheme);
    return FutureBuilder<FishSnapshot>(
      future: _future,
      builder: (ctx, snap) {
        // ★ 阶段一（2026-11-29 切页不闪）：缓存命中 → 首帧直接出内容。
        if (snap.connectionState != ConnectionState.done) {
          final seed = FishWorld.firstFrame;
          if (seed != null) return _body(context, seed);
          return _skeleton();
        }
        if (snap.hasError) return _empty(snap.error.toString());
        final data = snap.data ?? FishSnapshot.empty();
        if (!data.ok)
          return _empty(kIsWeb
              ? '还没读到鱼与世界的数据。请打开 DSH 桌面端，确认工作区已绑定。'
              : '这台机器上还没有鱼与世界的数据。');
        return _body(context, data);
      },
    );
  }

  Widget _body(BuildContext context, FishSnapshot data) {
    return ColoredBox(
      color: _canvas,
      child: SingleChildScrollView(
        // ★ 2026-11-28 平台页收口【B】：左右 padding 用 pageGutter(16) ——
        //   和页头 FishPageHeader 的 horizontal padding 是**同一个值**，
        //   这样两边左沿天然对齐（原来是 gap 12，比页头少 4px，怎么限宽都对不齐）。
        padding: const EdgeInsets.fromLTRB(
            WhaleTokens.pageGutter, WhaleTokens.pageGutter, WhaleTokens.pageGutter, 160),
        // ★ 同时去掉这里的 Center + ConstrainedBox(1100)：
        //   限宽归路由表（pages.dart 的 contentWidthFor），页面自己再限一次
        //   就是又一处会和页头错位的地方。
        child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  // ★ 2026-11-28：页头已渲染「鱼与世界」（RoutePage），这里不再自绘标题。
                  //   顶部直接是一级平台切换（连体分段控件，只有 QQ / B站 两个）。
                  // ★ 2026-12-01 T6：平台 + 页签并到同一行（原来两行同款胶囊，层级看不出、多占 80px）。
                  //   左：平台小号胶囊；中：1px 竖线；右：页签文字 tab（下划线，不套胶囊）。窄窗 <900 换行。
                  LayoutBuilder(builder: (ctx, box) {
                    final narrow = box.maxWidth < 900;
                    final platformCtl = _FishSegmented(
                      labels: const ['QQ', 'B站'],
                      value: _platform,
                      onChanged: _setPlatform,
                    );
                    final tabs = _platform == 0
                        ? _FishTabs(labels: const ['接入', '名单', '空间', '规则'], value: _qqTab, onChanged: _setQqTab)
                        : _FishTabs(labels: const ['账号', '状态', '能力开关'], value: _biliTab, onChanged: _setBiliTab);
                    if (narrow) {
                      return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        platformCtl,
                        const SizedBox(height: 8),
                        tabs,
                      ]);
                    }
                    return Row(children: [
                      platformCtl,
                      Container(
                        width: 1,
                        height: 20,
                        margin: const EdgeInsets.symmetric(horizontal: 16),
                        color: Theme.of(ctx).colorScheme.outlineVariant,
                      ),
                      Expanded(child: tabs),
                    ]);
                  }),
                  // ★ 2026-11-28 平台页收口【A】：首次引导**只在 QQ·接入**下出现。
                  //   原来它在这个 if 外面 ⇒ B站 / 空间 / 规则 三个 tab 都渲染。
                  //   20px 间距一起进条件里，避免留一段空当。
                  if (_platform == 0 && _qqTab == 0) ...[
                    const SizedBox(height: 20),
                    const FishSetupChecklist(),
                  ],
                  if (_preview && kIsWeb) _PreviewBanner(),
                  // ⭐ 2026-11-20：超窗未投的消息要显眼 —— 这是「主人以为没回」的根因。
                  //   放在页面靠上位置；没有未投就一个字都不加（不占地方、不制造噪音）。
                  if (_undeliveredCount() > 0)
                    Padding(
                      padding: const EdgeInsets.only(bottom: 14),
                      child: _UndeliveredCard(
                        data: _undelivered!,
                        busy: _undeliveredBusy,
                        onRedeliver: _redeliver,
                      ),
                    ),
                  if (_actionMsg.isNotEmpty)
                    Padding(
                      padding: const EdgeInsets.only(bottom: 12),
                      child: FishStatusAction(
                        status: _actionBusy
                            ? FishStatusKind.busy
                            : (_actionErr
                                ? FishStatusKind.error
                                : FishStatusKind.ok),
                        message: _actionMsg,
                        action: FishAction(
                          label: _retryAction != null ? '重试' : '刷新状态',
                          kind: FishActionKind.retry,
                          handler: _retryAction ?? () => _loadLive(),
                        ),
                      ),
                    ),
                  if (_loginHintUrl != null)
                    Padding(
                      padding: const EdgeInsets.only(bottom: 12),
                      child: Container(
                        padding: const EdgeInsets.symmetric(
                            horizontal: 12, vertical: 9),
                        decoration: BoxDecoration(
                            color: _card,
                            borderRadius: BorderRadius.circular(WhaleTokens.rSm),
                            border: Border.all(color: _line)),
                        child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Row(children: [
                                Icon(Icons.open_in_new,
                                    size: 14, color: _muted),
                                const SizedBox(width: 7),
                                Text('已尝试打开登录页 · ',
                                    style:
                                        TextStyle(fontSize: WhaleTokens.fsBody, color: _muted)),
                                TextButton(
                                  style: TextButton.styleFrom(
                                      padding: EdgeInsets.zero,
                                      minimumSize: Size.zero,
                                      tapTargetSize:
                                          MaterialTapTargetSize.shrinkWrap),
                                  onPressed: () => _openLogin(),
                                  child: const Text('点这里手动打开',
                                      style: TextStyle(fontSize: WhaleTokens.fsBody)),
                                ),
                              ]),
                              const SizedBox(height: 4),
                              SelectableText(_loginHintUrl!,
                                  style:
                                      TextStyle(fontSize: WhaleTokens.fsSmall, color: _muted)),
                              const SizedBox(height: 4),
                              Text(
                                  '登录页可能要输入 WebUI 密码（你自己设的），进去后再扫码登 QQ；登录成功这里会自动转「接收中」。',
                                  style: TextStyle(
                                      fontSize: WhaleTokens.fsSmall,
                                      height: 1.5,
                                      color: _muted)),
                            ]),
                      ),
                    ),
                  // 内容跟着「平台 + 平台内二级」走：
                  //   QQ → 接入 / 名单 / 空间 / 规则
                  //   B站 → 账号 / 状态 / 能力开关
                  if (_platform == 0) ...[
                    if (_qqTab == 0) _qqAccessPage(context, data),
                    if (_qqTab == 1) _qqListPage(context, data),
                    if (_qqTab == 2) _qzoneCard(),
                    if (_qqTab == 3) _rulesCard(data),
                  ] else ...[
                    if (_biliTab == 0) _biliAccountPage(context, data),
                    if (_biliTab == 1) _biliStatusPage(context, data),
                    if (_biliTab == 2) _biliCapsPage(context, data),
                  ],
                ]),
      ),
    );
  }

  String _nicknameOf() {
    final raw = _live?['login'];
    final login = raw is Map ? raw : null;
    final n = (login?['nickname'] ?? '').toString();
    final u = (login?['userId'] ?? '').toString();
    return n.isNotEmpty ? n : u;
  }

  /// 心跳是谁写的，翻成人话：'plugin' → 「插件在跑」/ 'desktop' → 「桌面版在跑」。
  /// 空串表示读不到（没心跳或旧格式），界面就不追加这段。
  String _heartbeatSource() {
    final raw = (_live?['heartbeatSource'] ?? '').toString().trim();
    if (raw.isEmpty) return '';
    if (raw == 'plugin') return '插件在跑';
    if (raw == 'desktop') return '桌面版在跑';
    return raw;
  }

  /// 心跳多久算「停了」：约定是 6 分钟写一次，容两拍就是 15 分钟。
  static const int _heartbeatStaleMs = 15 * 60 * 1000;

  /// 心跳状态：'ok' 正常 / 'stale' 停了 / 'none' 从没写过。
  /// 单独给一个字符串，界面要按状态上色，不能只靠一句「刚刚」。
  String _heartbeatState() {
    final ms = int.tryParse((_live?['lastTickAt'] ?? '0').toString()) ?? 0;
    if (ms <= 0) return 'none';
    final age = DateTime.now().millisecondsSinceEpoch - ms;
    return age > _heartbeatStaleMs ? 'stale' : 'ok';
  }

  String _heartbeatText() {
    final ms = int.tryParse((_live?['lastTickAt'] ?? '0').toString()) ?? 0;
    // ★ 没有心跳就说「心跳停了」，不再谎报「刚刚」。
    //   旧逻辑在 lastTickAt 缺值时用 now 顶上，服务停了一夜界面也显示正常。
    if (ms <= 0) return '心跳停了（没有记录）';
    final diff =
        DateTime.now().difference(DateTime.fromMillisecondsSinceEpoch(ms));
    if (diff.inMilliseconds > _heartbeatStaleMs) {
      return '心跳停了 · ' +
          (diff.inMinutes >= 60
              ? (diff.inHours.toString() + ' 小时前')
              : (diff.inMinutes.toString() + ' 分钟前'));
    }
    if (diff.inSeconds < 60) return '刚刚';
    if (diff.inMinutes < 60) return diff.inMinutes.toString() + ' 分钟前';
    if (diff.inHours < 24) return diff.inHours.toString() + ' 小时前';
    final t = DateTime.fromMillisecondsSinceEpoch(ms);
    return t.month.toString().padLeft(2, '0') +
        '-' +
        t.day.toString().padLeft(2, '0') +
        ' ' +
        t.hour.toString().padLeft(2, '0') +
        ':' +
        t.minute.toString().padLeft(2, '0');
  }

  String _sessionTitle(FishSnapshot data, String sid) {
    if (sid.isEmpty) return '未命名会话';
    for (final c in data.qq.chats) {
      if (c.session == sid && c.title.isNotEmpty) return c.title;
    }
    return '未命名会话';
  }

  /// chatKey 前缀就是类型真源：`group:` = 群，`private:` = 好友。
  /// 不另存 type 字段——存了就有两份真源，早晚对不上。
  /// 添加区的一行：类型标签 + 号 + 名 + 添加按钮。
  Widget _addRow(
    BuildContext context, {
    required String label,
    required TextEditingController idCtl,
    required String idHint,
    required TextEditingController nameCtl,
    required String nameHint,
    required FocusNode? focusNode,
    required VoidCallback onAdd,
  }) {
    return Row(children: [
      SizedBox(
          width: 40,
          child: Text(label,
              style: TextStyle(fontSize: WhaleTokens.fsBody, color: _text.withValues(alpha: 0.55)))),
      // ★ 2026-11-29 宽度规则：号码 / 名字输入框定宽 160（原来两个 Expanded 会各拉到 328），
      //   一行 = 标签 + 两个定宽字段 + 添加按钮，不再跟着卡片拉伸。
      SizedBox(
          width: 160,
          child: _SmallField(controller: idCtl, hint: idHint, focusNode: focusNode)),
      const SizedBox(width: 8),
      SizedBox(width: 160, child: _SmallField(controller: nameCtl, hint: nameHint)),
      const SizedBox(width: 8),
      _GhostButton(label: '添加', onTap: onAdd),
    ]);
  }

  /// 分组小标题：类型 + 条数，和列表条目同一套用词（群 / 好友）。
  Widget _groupHeader(String label, int count) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 6, top: 2),
      child: Row(children: [
        Text(label,
            style: TextStyle(
                fontSize: WhaleTokens.fsSmall,
                fontWeight: FontWeight.w600,
                color: _text.withValues(alpha: 0.55))),
        const SizedBox(width: 6),
        Text(count.toString(),
            style: TextStyle(fontSize: WhaleTokens.fsSmall, color: _muted)),
      ]),
    );
  }

  Widget _localChatRow(BuildContext context, FishSnapshot data,
      Map<String, Object?> m, String globalMode) {
    final key = (m['chatKey'] ?? '').toString();
    final name = (m['name'] ?? '').toString();
    final on = m['enabled'] != false;
    final mode = (m['mode'] ?? '').toString();
    return Container(
      margin: const EdgeInsets.only(bottom: 8),
      padding: const EdgeInsets.fromLTRB(12, 10, 8, 10),
      decoration: BoxDecoration(
          color: _card,
          borderRadius: BorderRadius.circular(WhaleTokens.rSm),
          border: Border.all(color: _line)),
      child: Row(children: [
        // 类型徽标：群 → 真群头像（q1.qlogo.cn，与登录账号同一条通道 _QqAvatar：
        // 三级降级 真头像 → 「群」字圆 → 图标，全程安静不裂图）；好友保持文字徽标。
        // 群号走 nk= 与 QQ 号同端点，实测 681145756 返回 image/png ✓。
        if (isQqGroupKey(m))
          Container(
            margin: const EdgeInsets.only(right: 10),
            child: _QqAvatar(
              userId: key.substring(key.indexOf(':') + 1),
              initial: '群',
            ),
          )
        else
          Builder(builder: (_) {
            final tone = _text.withValues(alpha: 0.55);
            return Container(
              margin: const EdgeInsets.only(right: 10),
              padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
              decoration: BoxDecoration(
                  color: tone.withValues(alpha: 0.12),
                  borderRadius: BorderRadius.circular(WhaleTokens.rSm)),
              child: Text('好友', style: TextStyle(fontSize: WhaleTokens.fsCaption, color: tone)),
            );
          }),
        Expanded(
          child:
              Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(name.isEmpty
                    ? (isQqGroupKey(m) ? '群 ' : '好友 ') +
                        key.substring(key.indexOf(':') + 1)
                    : (isQqGroupKey(m) ? '群 · ' : '好友 · ') + name,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(fontSize: WhaleTokens.fsLabel, color: _text)),
            const SizedBox(height: 2),
            // 小字给号码本身：群号 / QQ 号，别把 chatKey 原样糊上去。
            Text((isQqGroupKey(m) ? '群号 ' : 'QQ ') + key.substring(key.indexOf(':') + 1),
                style: TextStyle(fontSize: WhaleTokens.fsSmall, color: _muted)),
          ]),
        ),
        FishSwitch(value: on, onChanged: (v) => _toggleLocalChat(data, key, v)),
        const SizedBox(width: 10),
        _GlassDropdown(
          value: mode.isEmpty ? '' : mode,
          items: [
            ['', '跟随全局'],
            for (final e in _modeLabels.entries) [e.key, e.value],
          ],
          onChanged: (v) => _setLocalChatMode(data, key, v),
        ),
        IconButton(
          tooltip: '移除',
          visualDensity: VisualDensity.compact,
          icon: Icon(Icons.delete_outline, size: WhaleTokens.iconMd, color: _muted),
          onPressed: () => _removeLocalChat(data, key),
        ),
      ]),
    );
  }

  Future<void> _toggleLocalChat(FishSnapshot data, String key, bool v) async {
    final list = _chatMaps(data);
    for (final m in list) {
      if (m['chatKey'] == key) m['enabled'] = v;
    }
    await _saveChats(data, list);
  }

  Future<void> _setLocalChatMode(
      FishSnapshot data, String key, String mode) async {
    final list = _chatMaps(data);
    for (final m in list) {
      if (m['chatKey'] == key) m['mode'] = mode;
    }
    await _saveChats(data, list);
  }

  Future<void> _removeLocalChat(FishSnapshot data, String key) async {
    final list = _chatMaps(data)..removeWhere((e) => e['chatKey'] == key);
    await _saveChats(data, list);
  }
}
