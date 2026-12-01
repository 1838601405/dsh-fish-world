import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../data/fish_data.dart';
import '../data/bridge_web.dart' if (dart.library.io) '../data/bridge_stub.dart' as bridge;
import '../data/image_pick_web.dart' if (dart.library.io) '../data/image_pick_stub.dart' as picker;
import '../data/qq_gateway.dart';
import '../ui/fish_nav.dart';
import '../theme/whale_tokens.dart';
import 'fish_common.dart';
import 'ui_kit/ui_kit.dart' show FishUiCard;

part 'fish_profile_parts.dart';

// ignore_for_file: prefer_interpolation_to_compose_strings

/// 鱼的设定：形象 / 信息 / 角色 / 人设 / 主人绑定 / 存储位置（可写）。
///
/// ★ 2026-11-27 整改：两栏布局（左身份 / 右配置），解决「全宽单列、内容只占左半边」的空旷。
///   · 左栏：鱼的样子 + 鱼的信息并成一张（头像左、信息右），角色卡收成一行；
///   · 右栏：人设卡（只摘要，不摊原文）、主人绑定、存储位置（默认折叠）。
///   窄于 1024px 收成单列。
class FishProfilePage extends StatefulWidget {
  const FishProfilePage({super.key});
  @override
  State<FishProfilePage> createState() => _FishProfilePageState();
}

/// 绑定状态**只有两种**：未绑定 / 已绑定。
///
/// ★ 2026-11-21 主人定的：以前是 failed / bound / unbound 三态，
///   外加「已保存」临时态，界面会在这几个之间来回跳。
///   现在「保存失败」不是状态，是**一次操作的反馈** —— 它不改变「绑没绑上」这件事，
///   所以单独用一个 `_ownerFailMsg` 表达，不占状态位。
enum _OwnerHint { unbound, bound }

/// 回读配置时，该不该把 server 上的值填进输入框？
///
/// ★ 为什么抽成顶层纯函数（2026-11-21）：
///   「保存后输入框内容不变」这条要能被**真测**。
///   如果只写在 State 私有方法里，判据只能对源码做字符串匹配 ——
///   那是在验"写了没"，不是验"对不对"（改了逻辑照样绿）。
///   抽出来后判据能直接喂参数、断言结果，改坏必红。
///
/// 规则：**只在输入框为空时才填**。有内容就保留 ——
/// 那是用户正在打的草稿，或者刚保存成功的那个号，都不该被回读值冲掉。
bool shouldFillInputFromServer(String current, String fromServer) {
  return current.trim().isEmpty && fromServer.trim().isNotEmpty;
}

class _FishProfilePageState extends State<FishProfilePage> {
  Future<FishSnapshot> _future = FishWorld.load();
  Map<String, dynamic>? _live;
  bool _bridge = false;
  /// 三态：**null = 还不知道**（`_load()` 还没跑完）。
  bool? _desktop;
  String _name = '';
  String _title = '';
  String _persona = '';
  String _roleId = '';
  String _personaErr = '';
  String _actionMsg = '';
  bool _actionErr = false;
  final _qqCtl = TextEditingController();
  final _sessionFocus = FocusNode();
  String _ownerSession = '';
  /// 回复路径：'session' 投会话 / 'api' 直接调模型。由后端返回，界面只照写。
  String _replyMode = '';
  String _localName = '';
  String _localTitle = '';
  String _localOwnerQQ = '';
  bool _binding = false;
  String _ownerFailMsg = '';
  String _boundQQ = '';
  String _boundAt = '';
  final _qqFocus = FocusNode();
  bool _storageExpanded = false;

  @override
  void initState() {
    super.initState();
    // 让「鱼与世界」那边点「去绑主人会话」能把焦点落到这个输入框。
    FishNav.registerField('pf-owner-qq', _qqFocus);
    // 会话下拉也注册上：保存报「请选一个 DSH 会话」时，「去选会话」能直接跳过来。
    FishNav.registerField('pf-owner-session', _sessionFocus);
    _load();
  }

  @override
  void dispose() {
    _qqCtl.dispose();
    _qqFocus.dispose();
    _sessionFocus.dispose();
    FishNav.fields.remove('pf-owner-qq');
    FishNav.fields.remove('pf-owner-session');
    super.dispose();
  }

  Future<void> _load() async {
    setState(() { _future = FishWorld.reload(); });
    // 先确定模式，再决定画什么：`_desktop = null` 期间只画骨架。
    final isDesktop = qqGateway.isDesktop;
    if (mounted) {
      setState(() => _desktop = isDesktop);
    } else {
      _desktop = isDesktop;
    }
    if (isDesktop) {
      final cfgR = await qqGateway.loadConfig();
      final cfg = (cfgR?['config'] as Map?) ?? const {};
      if (!mounted) return;
      setState(() {
        _bridge = false;
        _localName = (cfg['fishName'] ?? '').toString();
        _localTitle = (cfg['ownerTitle'] ?? '').toString();
        _localOwnerQQ = (cfg['ownerQQ'] ?? cfg['私聊QQ'] ?? '').toString();
        if (shouldFillInputFromServer(_qqCtl.text, _localOwnerQQ)) _qqCtl.text = _localOwnerQQ;
        final at = (cfg['ownerQQSavedAt'] ?? '').toString();
        if (_localOwnerQQ.isNotEmpty) {
          _boundQQ = _localOwnerQQ;
          final short = _shortStamp(at);
          if (short.isNotEmpty) _boundAt = short;
        }
      });
      return;
    }
    final r = await bridge.bridgeFishProfileGet();
    if (!mounted) return;
    if (r != null && r['ok'] == true) {
      final fish = (r['fish'] as Map?) ?? const {};
      final owner = (r['owner'] as Map?) ?? const {};
      final sessions = (r['sessions'] as List?) ?? const [];
      final savedSession = _sessionIdFromOwner(owner);
      final mode = (r['replyMode'] ?? '').toString();
      setState(() {
        _live = Map<String, dynamic>.from(r);
        _bridge = true;
        _name = (fish['name'] ?? '').toString();
        _title = (fish['ownerTitle'] ?? r['ownerTitle'] ?? '主人').toString();
        final known = savedSession.isNotEmpty &&
            sessions.any((e) => e is Map && (e['id'] ?? '').toString() == savedSession);
        _ownerSession = savedSession.isNotEmpty && (known || mode != 'api')
            ? savedSession
            : '';
        if (!known && mode == 'session' && _ownerSession.isEmpty) {
          _ownerSession = _defaultSessionFrom(sessions);
        }
        _replyMode = mode.isNotEmpty
            ? mode
            : (_ownerSession.isNotEmpty ? 'session' : 'api');
        final qqFromServer = _qqIdFromOwner(owner);
        if (shouldFillInputFromServer(_qqCtl.text, qqFromServer)) _qqCtl.text = qqFromServer;
        _boundQQ = qqFromServer;
        _roleId = ((r['current'] as Map?)?['id'] ?? '').toString();
      });
      await _loadPersona(_roleId);
    }
  }

  /// 选中的会话 id 已不在当前 sessions 列表里（会话被删 / 没加载到）。
  ///
  /// ★ 2026-11-28 v4：下拉白空的根因就是这个状态 —— 但它同时是**不能当有效值保存**的。
  ///   判断只认「sessions 里有没有这个 id」，不认 mode：
  ///   原来那段 `savedSession.isNotEmpty && (known || mode != 'api')` 会在 mode=session
  ///   且 known=false 时把失效 id 原样留下，正是下拉空白 + 假装绑着的来源。
  bool get _ownerSessionInvalid =>
      _ownerSession.isNotEmpty &&
      !((_live?['sessions'] as List?) ?? const [])
          .any((e) => e is Map && ((e['id'] ?? '').toString()) == _ownerSession);

  /// 从 `owner` 里取主人会话 id。
  String _sessionIdFromOwner(Map<dynamic, dynamic> owner) {
    final nested = owner['session'];
    if (nested is Map) {
      final v = (nested['bridge'] ?? '').toString().trim();
      if (v.isNotEmpty) return v;
    }
    return (owner['sessionId'] ?? '').toString().trim();
  }

  /// 从 `owner` 里取主人 QQ。
  String _qqIdFromOwner(Map<dynamic, dynamic> owner) {
    final nested = owner['qq'];
    if (nested is Map) {
      for (final k in const ['bridge', 'config', 'relation']) {
        final v = (nested[k] ?? '').toString().trim();
        if (v.isNotEmpty) return v;
      }
    }
    return (owner['qqId'] ?? '').toString().trim();
  }

  String _defaultSessionFrom(List<dynamic> sessions) {
    for (final e in sessions) {
      if (e is Map) {
        final id = (e['id'] ?? '').toString().trim();
        if (id.isNotEmpty) return id;
      }
    }
    return '';
  }

  Future<void> _loadPersona(String roleId) async {
    final r = await bridge.bridgeFishPersonaGet(roleId);
    if (!mounted) return;
    if (r != null && r['ok'] == true) {
      setState(() {
        _persona = (r['text'] ?? '').toString();
        if (_roleId.isEmpty) _roleId = (r['roleId'] ?? '').toString();
        _personaErr = '';
      });
    } else {
      setState(() => _personaErr = r == null ? '没连上主程序（本地预览没有桥）' : (r['error'] ?? '读取失败').toString());
    }
  }

  void _setAction(String msg, {bool err = false}) => setState(() { _actionMsg = msg; _actionErr = err; });

  bool get _canSaveOwner =>
      !_binding && _desktop != null && (_desktop! || _bridge);

  /// ★ 第 4 段 #16 脏状态（2026-11-27）：输入框里的号和**已绑定/已保存**的不一样才算改过。
  ///
  /// 规格：「改了输入，保存按钮才从灰变亮，没改时它是灰的」。
  /// 没绑主人（_boundQQ 空）时只要输入框非空就算可存 —— 那是首次绑定，不存在「没改」。
  bool get _ownerDirty {
    final typed = _qqCtl.text.trim();
    if (_boundQQ.isEmpty) return typed.isNotEmpty;
    return typed != _boundQQ.trim();
  }

  void _submitOwner() {
    if (!_canSaveOwner) return;
    _saveProfile(qq: _qqCtl.text.trim(), session: _desktop == true ? null : _ownerSession);
  }

  Widget _ownerFailInline(ColorScheme scheme) {
    return Row(children: [
      Icon(Icons.error_outline, size: WhaleTokens.iconSm, color: scheme.error),
      const SizedBox(width: 6),
      Text('保存失败：' + (_ownerFailMsg.isEmpty ? _actionMsg.replaceFirst('保存失败：', '') : _ownerFailMsg),
          style: TextStyle(fontSize: WhaleTokens.fsBody, color: scheme.error)),
      const SizedBox(width: 12),
      TextButton(
        onPressed: _canSaveOwner ? _submitOwner : null,
        style: TextButton.styleFrom(
            minimumSize: const Size(48, 26),
            padding: const EdgeInsets.symmetric(horizontal: 8),
            textStyle: const TextStyle(fontSize: WhaleTokens.fsBody)),
        child: const Text('重试'),
      ),
    ]);
  }

  _OwnerHint get _ownerHintState =>
      _boundQQ.isNotEmpty ? _OwnerHint.bound : _OwnerHint.unbound;

  bool get _ownerFail => _ownerFailMsg.isNotEmpty;

  /// 未绑定提示：中性色，不抢注意力。红只留给保存失败。
  Widget _ownerHintWidget(BuildContext context, ColorScheme scheme, {required bool desktop}) {
    final color = scheme.onSurfaceVariant;
    final text = desktop
        ? '主人 QQ 用你真实的号。'
        : '主人 QQ + 会话都要对；绑错等于鱼认错人。';
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
      decoration: BoxDecoration(
          color: color.withValues(alpha: .07),
          borderRadius: BorderRadius.circular(WhaleTokens.rSm)),
      child: Row(children: [
        Icon(Icons.info_outline, size: WhaleTokens.iconMd, color: color),
        const SizedBox(width: 6),
        Expanded(child: Text(text, style: TextStyle(fontSize: WhaleTokens.fsSmall, color: color))),
      ]),
    );
  }

  String _shortStamp(String raw) {
    if (raw.isEmpty) return '';
    final t = DateTime.tryParse(raw);
    if (t == null) return '';
    final l = t.toLocal();
    return l.hour.toString().padLeft(2, '0') +
        ':' +
        l.minute.toString().padLeft(2, '0');
  }

  Future<void> _saveProfile({String? name, String? title, String? qq, String? session}) async {
    if (_desktop == true) {
      if (qq != null) {
        setState(() { _binding = true; _ownerFailMsg = ''; });
      }
      final started = DateTime.now();
      var ok = true;
      if (name != null) ok = (await qqGateway.saveField('fishName', name))?['ok'] == true && ok;
      if (title != null) ok = (await qqGateway.saveField('ownerTitle', title))?['ok'] == true && ok;
      if (qq != null) ok = (await qqGateway.saveField('ownerQQ', qq))?['ok'] == true && ok;
      if (!mounted) return;
      final spent = DateTime.now().difference(started).inMilliseconds;
      if (spent < 320) {
        await Future<void>.delayed(Duration(milliseconds: 320 - spent));
        if (!mounted) return;
      }
      setState(() => _binding = false);
      if (ok) {
        final back = await qqGateway.loadConfig();
        final cfg = (back?['config'] as Map?) ?? const {};
        final saved = (cfg['ownerQQ'] ?? '').toString();
        final want = (qq ?? '').trim();
        if (!mounted) return;
        if (saved.isEmpty) {
          setState(() {
            _ownerFailMsg = '回读没有看到主人 QQ';
            _setAction('保存失败：回读没有看到主人 QQ', err: true);
          });
        } else if (want.isNotEmpty && saved != want) {
          setState(() {
            _ownerFailMsg = '回读是 ' + saved + '，和输入的 ' + want + ' 不一致';
            _setAction('保存失败：回读与输入不一致', err: true);
          });
        } else {
          final now = DateTime.now();
          final stamp = now.hour.toString().padLeft(2, '0') +
              ':' +
              now.minute.toString().padLeft(2, '0');
          setState(() {
            _boundQQ = saved;
            _boundAt = stamp;
            _ownerFailMsg = '';
            _actionErr = false;
            _actionMsg = '已保存 · ' + saved;
          });
          await _load();
          if (!mounted) return;
          setState(() => _boundQQ = saved);
        }
      } else {
        setState(() {
          _ownerFailMsg = '本机配置写不进';
          _setAction('保存失败：本机配置写不进', err: true);
        });
      }
      return;
    }
    final r = await bridge.bridgeFishProfile(name: name, ownerTitle: title, ownerQQ: qq, ownerSession: session);
    if (!mounted) return;
    if (r != null && r['ok'] == true) {
      final mode = (r['replyMode'] ?? '').toString();
      final applied = mode.isNotEmpty ? mode : (session != null && session.isNotEmpty ? 'session' : 'api');
      final now = DateTime.now();
      final stamp = now.hour.toString().padLeft(2, '0') + ':' + now.minute.toString().padLeft(2, '0');
      setState(() {
        _replyMode = applied;
        _actionErr = false;
        _ownerFailMsg = '';
        final q = (qq ?? '').trim();
        if (q.isNotEmpty) {
          _boundQQ = q;
          _boundAt = stamp;
          _actionMsg = '已保存 · ' + q + (applied == 'api' ? ' · API 直回' : ' · 投会话');
        } else {
          _actionMsg = '已保存';
        }
      });
      await _load();
      if (!mounted) return;
      if (_replyMode.isEmpty) setState(() => _replyMode = applied);
    } else {
      final why = r == null ? '没连上主程序（本地预览没有桥）' : (r['error'] ?? '未知错误').toString();
      setState(() => _ownerFailMsg = why);
      _setAction('保存失败：' + why, err: true);
    }
  }

  Future<void> _roles(String action, {String id = '', String name = ''}) async {
    final r = await bridge.bridgeFishRoles(action, id: id, name: name);
    if (!mounted) return;
    if (r != null && r['ok'] == true) { await _load(); }
    else { _setAction('操作失败：' + (r == null ? '没连上主程序' : (r['error'] ?? '未知错误').toString()), err: true); }
  }

  Future<void> _changeAvatar() async {
    if (!_bridge) { _setAction('换图需要桥（打开 DSH 面板）', err: true); return; }
    final b64 = await picker.pickImageBase64();
    if (b64.isEmpty) return;
    final r = await bridge.bridgeFishRoleImage(_roleId, b64);
    if (!mounted) return;
    if (r != null && r['ok'] == true) { _setAction('形象已更新'); await _load(); }
    else { _setAction('换图失败：' + (r == null ? '没连上主程序' : (r['error'] ?? '未知错误').toString()), err: true); }
  }

  // ── 布局 ───────────────────────────────────────────────────────

  /// 页面头部（两条渲染分支共用）。
  ///
  /// ★ 2026-11-28 v4【一、1】：原来骨架态和正常态各抄了一份「鱼的设定」标题，
  ///   改一处忘另一处就是这么来的。现在只剩这一个方法，而且**不再画页面名**
  ///   —— 页头（pages.dart 的 RoutePage → FishPageHeader(meta.label)）已经渲染了。
  ///   这一行留给以后放页面级控件（比如右上角操作）。
  Widget _pageHead(BuildContext context) {
    return const Row(children: [Spacer()]);
  }

  @override
  Widget build(BuildContext context) {
    return FutureBuilder<FishSnapshot>(
      future: _future,
      builder: (ctx, snap) {
        // ★ 阶段一（2026-11-29 切页不闪）：缓存命中 → 首帧直接出内容。
        if (snap.connectionState != ConnectionState.done) {
          final seed = FishWorld.firstFrame;
          if (seed != null) return _content(context, seed);
          return _skeleton(context);
        }
        if (snap.hasError) return _empty(snap.error.toString());
        final data = snap.data ?? FishSnapshot.empty();
        if (!data.ok) {
          return _empty('还没读到鱼的设定。请打开 DSH 桌面端，确认「鱼的世界」工作区已绑定。');
        }
        return _content(context, data);
      },
    );
  }

  Widget _content(BuildContext context, FishSnapshot data) {
    // ★ 三态：null = 还不知道桌面版还是面板版（_load 还没跑完）。
    //   状态未知时不许画主人卡 —— 否则会按「面板分支」渲染，桌面版恒返回 null
    //   ⇒ 冷启动闪一帧空输入框，看着像绑定丢了（原测试 owner_persist ① 抓过）。
    //   2026-11-27 第 5 段重写时漏了这段，测试抓回。
    if (_desktop == null) {
      return SingleChildScrollView(
        padding: const EdgeInsets.fromLTRB(WhaleTokens.pageGutter, WhaleTokens.pageGutter, WhaleTokens.pageGutter, 104),
        child: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 1520),
            child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              const SizedBox(height: 8),
              // ★ 2026-11-28 v4【一、1】：删掉自绘标题（页头已经有页面名）。
              //   顺手把两条渲染分支（_desktop == null 骨架态 / 正常态）的
              //   头部收成这一个方法调用 —— 原来两分支各抄了一份，
              //   改一处忘另一处就是这么来的。
              _pageHead(context),
              const SizedBox(height: 12),
              // 骨架卡的独立标识（原 FishCard(id: 'pf-owner-wait')）——
              // 重写后没有 FishCard，用 KeyedSubtree + ValueKey 等价承载，
              // 判据 owner_persist ① 据此确认「未知态画的是专用骨架，不是主人卡」。
              KeyedSubtree(
                key: const ValueKey('pf-owner-wait'),
                child: _panel(context, child: Row(children: [
                  const SizedBox(width: 14, height: 14, child: CircularProgressIndicator(strokeWidth: 1.6)),
                  const SizedBox(width: 10),
                  Text('正在读本机配置…', style: TextStyle(fontSize: WhaleTokens.fsBody, color: Theme.of(context).colorScheme.onSurfaceVariant)),
                ])),
              ),
            ]),
          ),
        ),
      );
    }
    final desktop = _desktop!;
    final profile = data.profile;
    final roots = data.roots;
    return SingleChildScrollView(
      padding: const EdgeInsets.fromLTRB(WhaleTokens.pageGutter, WhaleTokens.pageGutter, WhaleTokens.pageGutter, 104),
      child: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 1520),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              // 跟骨架态用同一个头部（见 _pageHead）
              _pageHead(context),
              const SizedBox(height: 12),
              LayoutBuilder(builder: (_, box) {
                // ★ 2026-11-28 v4【二、8.b】：原来宽屏走两列（左身份 / 右配置），
                //   左栏内容少（一张合并卡 + 角色行）、右栏内容多（人设 + 绑定 + 存储），
                //   两列底边差 170px（左 290 / 右 460），怎么都对不齐。
                //   工单给了两个选项，这里选**退回单列限宽**：
                //   比硬用 IntrinsicHeight 撑两列干净，也没有每帧两次布局的开销。
                //   宽度 1000 居中（表单式内容不需要收藏页那么宽）。
                return Align(
                  alignment: Alignment.topCenter,
                  child: ConstrainedBox(
                    constraints: const BoxConstraints(maxWidth: 1000),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        _identityColumn(context, profile, roots),
                        const SizedBox(height: 12),
                        _configColumn(context, profile, data, desktop, roots),
                      ],
                    ),
                  ),
                );
              }),
            ],
          ),
        ),
      ),
    );
  }

  /// 左栏（身份）：鱼的样子 + 鱼的信息并成一张，角色卡收成一行。
  Widget _identityColumn(BuildContext context, FishProfile profile, List<String> roots) {
    final scheme = Theme.of(context).colorScheme;
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      // 合并卡：头像在左，信息在右横排（省掉一整张卡的高度）。
      _panel(context, child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
        // 头像 + 换图
        Column(mainAxisAlignment: MainAxisAlignment.center, children: [
          IgnorePointer(child: FishAvatar(profile: profile, size: WhaleTokens.avatarMd)),
          const SizedBox(height: 8),
          TextButton.icon(
            onPressed: _bridge ? _changeAvatar : null,
            icon: const Icon(Icons.image_outlined, size: WhaleTokens.iconSm),
            label: const Text('换图', style: TextStyle(fontSize: WhaleTokens.fsBody)),
            style: TextButton.styleFrom(
                minimumSize: Size.zero,
                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                foregroundColor: scheme.onSurfaceVariant,
                shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(WhaleTokens.rSm))),
          ),
        ]),
        const SizedBox(width: 16),
        Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          _EditableLine(
            label: '鱼的名字',
            value: _bridge ? _name : (desktop(_desktop) && _localName.isNotEmpty ? _localName : profile.name),
            enabled: _bridge || _desktop == true,
            onSave: (v) { setState(() => _localName = v); _saveProfile(name: v); },
          ),
          _EditableLine(
            label: '对主人的称呼',
            value: _bridge ? _title : (desktop(_desktop) && _localTitle.isNotEmpty ? _localTitle : profile.ownerTitle),
            enabled: _bridge || _desktop == true,
            onSave: (v) { setState(() => _localTitle = v); _saveProfile(title: v); },
          ),
          _kv('人设文件', profile.personaFile.isEmpty ? '—' : profile.personaFile),
          _kv('当前角色', _roleId.isEmpty ? '—' : _roleId),
        ])),
      ])),
      const SizedBox(height: 12),
      // 角色卡收成一行：角色：鱼 › + 加号（≤80px）。
      _roleRow(context, profile),
    ]);
  }

  bool desktop(bool? d) => d == true;

  Widget _roleRow(BuildContext context, FishProfile profile) {
    final scheme = Theme.of(context).colorScheme;
    final roles = _bridge
        ? [for (final e in ((_live?['roles'] as List?) ?? const [])) FishPersona.fromJson(e)]
        : profile.roles;
    final activeId = _roleId.isNotEmpty ? _roleId : profile.active;
    final active = roles.firstWhere((e) => e.id == activeId, orElse: () => const FishPersona());
    final name = active.name.isEmpty ? (active.id.isEmpty ? '鱼' : active.id) : active.name;
    return _panel(context, padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10), child: Row(children: [
      Icon(Icons.badge_outlined, size: WhaleTokens.iconMd, color: scheme.onSurfaceVariant),
      const SizedBox(width: 7),
      Text('角色：' + name, style: TextStyle(fontSize: WhaleTokens.fsLabel, color: scheme.onSurface)),
      const Spacer(),
      // › 菜单：新建 / 重命名 / 删除
      PopupMenuButton<String>(
        tooltip: '角色操作',
        color: scheme.surface,
        elevation: 0,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(WhaleTokens.rSm), side: BorderSide(color: scheme.outlineVariant)),
        onSelected: (v) {
          if (v == 'create') _roleDialog();
          if (v == 'rename' && activeId.isNotEmpty) _renameDialog(activeId);
          if (v == 'delete' && activeId.isNotEmpty) _deleteDialog(activeId);
        },
        itemBuilder: (_) => [
          const PopupMenuItem(value: 'create', child: Text('新建角色', style: TextStyle(fontSize: WhaleTokens.fsBody))),
          PopupMenuItem(value: 'rename', enabled: activeId.isNotEmpty, child: Text('重命名', style: TextStyle(fontSize: WhaleTokens.fsBody))),
          PopupMenuItem(value: 'delete', enabled: activeId.isNotEmpty, child: Text('删除', style: TextStyle(fontSize: WhaleTokens.fsBody))),
        ],
        // ★ 第 4 段 #15 修（2026-11-27）：child 原来是 `IconButton(onPressed: null)` ——
        //   嵌套的可点控件会自己吃掉点击，PopupMenuButton 根本打不开（点了没反应）。
        //   child 必须是**纯展示**控件，点击交给 PopupMenuButton 自己处理。
        child: Padding(
          padding: const EdgeInsets.all(8),
          child: Icon(Icons.chevron_right, size: WhaleTokens.iconMd, color: scheme.onSurfaceVariant),
        ),
      ),
      // ★ 2026-11-28 v4【二、8.c】：chevron（角色菜单）和加号原来只隔 4px，
      //   视觉上快贴一起了。工单要求「至少分开 12px」，这里放到 12。
      const SizedBox(width: 12),
      IconButton(
        icon: const Icon(Icons.add, size: WhaleTokens.iconMd),
        tooltip: '新建角色',
        onPressed: _bridge ? _roleDialog : null,
        visualDensity: VisualDensity.compact,
      ),
    ]));
  }

  /// 右栏（配置）：人设卡 + 主人绑定 + 存储位置。
  Widget _configColumn(BuildContext context, FishProfile profile, FishSnapshot data, bool desktop, List<String> roots) {
    final scheme = Theme.of(context).colorScheme;
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      // 人设卡：只摘要，不摊原文（原文是给机器看的）。
      _panel(context, child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(crossAxisAlignment: CrossAxisAlignment.center, children: [
          Icon(Icons.auto_fix_high_outlined, size: WhaleTokens.iconMd, color: scheme.onSurfaceVariant),
          const SizedBox(width: 7),
          Expanded(child: Text(_personaSummary(profile), style: TextStyle(fontSize: WhaleTokens.fsLabel, color: scheme.onSurface))),
          const SizedBox(width: 8),
          TextButton(
            onPressed: _bridge ? () => _openEditor(_persona.isNotEmpty ? _persona : profile.personaText) : null,
            child: const Text('编辑', style: TextStyle(fontSize: WhaleTokens.fsBody)),
          ),
        ]),
        if (_personaErr.isNotEmpty)
          Padding(padding: const EdgeInsets.only(top: 6), child: Text(_personaErr, style: TextStyle(fontSize: WhaleTokens.fsSmall, color: scheme.error))),
      ])),
      const SizedBox(height: 12),
      // 主人绑定：锚点必须在这里注册 —— 「鱼与世界」页的「去绑主人会话」要跳过来
      // （2026-11-27 第 5 段重写时漏掉，测试 owner_binding 抓回）。
      // ★ 包一层 FishAnchor 是对的：原来走 FishCard(anchor:) 内部也是包它；
      //   旧判据「不许外层再包 FishAnchor」针对的是 FishCard 已包一层的双包，
      //   现在没有 FishCard 了，这一层就是唯一那层。
      FishAnchor(anchor: 'pf-owner', child: _ownerCard(context, desktop)),
      const SizedBox(height: 12),
      // 存储位置（默认折叠，只显示 root 一行）
      _storageCard(context, profile, roots),
    ]);
  }

  /// 人设摘要：字数 · 预设 · version · 预算。原文不展示。
  String _personaSummary(FishProfile profile) {
    final len = _persona.isNotEmpty ? _persona.characters.length : profile.personaLength;
    final (preset, version, budget) = _personaMeta(_persona.isNotEmpty ? _persona : profile.personaText);
    final parts = <String>['人设 ' + len.toString() + ' 字'];
    if (preset.isNotEmpty) parts.add('预设 ' + preset);
    if (version.isNotEmpty) parts.add('version ' + version);
    if (budget.isNotEmpty) parts.add('预算 ' + budget);
    return parts.join(' · ');
  }

  /// 从人设正文的 front matter（两个 --- 之间）里取 preset / version / budget。
  (String, String, String) _personaMeta(String text) {
    final fm = RegExp(r'^---\s*\n([\s\S]*?)\n---', multiLine: true).firstMatch(text);
    if (fm == null) return ('', '', '');
    final body = fm.group(1) ?? '';
    final preset = RegExp(r'^preset:\s*(.+)$', multiLine: true).firstMatch(body)?.group(1)?.trim() ?? '';
    final version = RegExp(r'^version:\s*(.+)$', multiLine: true).firstMatch(body)?.group(1)?.trim() ?? '';
    final budgetM = RegExp(r'budget:\s*\{([^}]*)\}').firstMatch(body);
    final parts = <String>[];
    if (budgetM != null) {
      for (final m in RegExp(r'(\w+):\s*(\d+)').allMatches(budgetM.group(1) ?? '')) {
        parts.add(m.group(2)!);
      }
    }
    return (preset, version, parts.join(' / '));
  }

  Widget _ownerCard(BuildContext context, bool desktop) {
    final scheme = Theme.of(context).colorScheme;
    return _panel(context, child: CallbackShortcuts(
      bindings: <ShortcutActivator, VoidCallback>{
        const SingleActivator(LogicalKeyboardKey.escape): () { _qqFocus.unfocus(); },
        const SingleActivator(LogicalKeyboardKey.enter): _submitOwner,
        const SingleActivator(LogicalKeyboardKey.numpadEnter): _submitOwner,
      },
      child: Focus(
        autofocus: false,
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [
            Text('主人绑定', style: TextStyle(fontSize: WhaleTokens.fsLabel, fontWeight: FontWeight.w600, color: scheme.onSurface)),
            const Spacer(),
            Text(_boundAt.isEmpty ? '' : '上次保存 ' + _boundAt, style: TextStyle(fontSize: WhaleTokens.fsCaption, color: scheme.onSurfaceVariant)),
          ]),
          const SizedBox(height: 10),
          if (_ownerHintState == _OwnerHint.unbound) ...[
            _ownerHintWidget(context, scheme, desktop: desktop),
            const SizedBox(height: 10),
          ],
          Row(crossAxisAlignment: CrossAxisAlignment.center, children: [
            SizedBox(width: 88, child: Text('主人 QQ', style: TextStyle(fontSize: WhaleTokens.fsBody, color: scheme.onSurfaceVariant))),
            // ★ 输入框吃剩余宽（原来固定 200）：右栏在 1400 视口下只有 ~374px，
            //   88+200+按钮(保存中…态更宽) 会溢出 8px —— widget_test 抓过。
            //   Expanded 后任何右栏宽度都不溢出（按钮固定，输入框让位）。
            Expanded(
              child: TextField(
                controller: _qqCtl,
                focusNode: _qqFocus,
                enabled: !_binding,
                onSubmitted: (_) => _submitOwner(),
                onChanged: (_) => setState(() {}),
                onTapOutside: (_) => _qqFocus.unfocus(),
                textInputAction: TextInputAction.done,
                decoration: const InputDecoration(isDense: true, border: OutlineInputBorder(), contentPadding: EdgeInsets.symmetric(horizontal: 8, vertical: 6)),
                style: const TextStyle(fontSize: WhaleTokens.fsLabel),
              ),
            ),
            const SizedBox(width: 8),
            // ★ 第 4 段 #16：脏状态 —— 没改就是灰的（onPressed: null），改了才亮。
            FilledButton(
              onPressed: (_canSaveOwner && _ownerDirty) ? _submitOwner : null,
              style: FilledButton.styleFrom(padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8), shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(WhaleTokens.rSm))),
              child: _binding
                  ? Row(mainAxisAlignment: MainAxisAlignment.center, children: [
                      const SizedBox(width: 12, height: 12, child: CircularProgressIndicator(strokeWidth: 1.6)),
                      const SizedBox(width: 6),
                      const Text('保存中…', style: TextStyle(fontSize: WhaleTokens.fsBody)),
                    ])
                  : const Text('保存', maxLines: 1, softWrap: false),
            ),
          ]),
          if (_ownerHintState == _OwnerHint.bound) ...[
            const SizedBox(height: 8),
            Row(children: [
              Icon(Icons.check_circle_outline, size: WhaleTokens.iconSm, color: WhaleTokens.successFor(scheme.brightness)),
              const SizedBox(width: 6),
              Expanded(child: Text(
                  '已绑定 · ' + _boundQQ +
                      (_boundAt.isEmpty ? '' : ' · ' + _boundAt) +
                      ' · ' +
                      (_replyMode == 'api' ? 'API 直回' : '投会话'),
                  style: TextStyle(fontSize: WhaleTokens.fsBody, color: WhaleTokens.successFor(scheme.brightness)))),
            ]),
          ],
          if (_ownerFail) ...[
            const SizedBox(height: 8),
            _ownerFailInline(scheme),
          ],
          if (!desktop) ...[
            const SizedBox(height: 10),
            Row(children: [
              SizedBox(width: 88, child: Text('主人会话', style: TextStyle(fontSize: WhaleTokens.fsBody, color: scheme.onSurfaceVariant))),
              SizedBox(
                width: 300,
                child: DropdownButtonFormField<String>(
                  focusNode: _sessionFocus,
                  value: _ownerSession,
                  onChanged: _bridge ? (v) => setState(() => _ownerSession = v ?? '') : null,
                  decoration: const InputDecoration(isDense: true, border: OutlineInputBorder(), contentPadding: EdgeInsets.symmetric(horizontal: 8, vertical: 6)),
                  items: [
                    const DropdownMenuItem(value: '', child: Text('不用会话 · API 直接回复', style: TextStyle(fontSize: WhaleTokens.fsBody))),
                    // ★ 2026-11-28 v4【二、8.a】：下拉显示空白的根因修复。
                    //   DropdownButton 的 value 若在 items 里找不到完全相同的 value，
                    //   就**不显示任何文字**（Flutter 的行为，release 下不报错只是空白）。
                    //   情形：保存的 owner 会话 id 已不在当前 sessions 列表里（会话被删/没加载到），
                    //   而 _ownerSession 仍保留了那个旧 id ⇒ 空白。
                    //   兜底：把这个旧 id 也做成一项，明确显示「原会话已失效」，别让用户对着空气猜。
                    if (_ownerSessionInvalid)
                      DropdownMenuItem(
                        value: _ownerSession,
                        // ★ 2026-11-28 v4【四、6】：主人定「设成不可选」。
                        //   显示失效却还能当有效值保存，用户会以为绑上了 —— 这是 bug 级。
                        //   这里 disabled：能看见它是什么、但选不了，配合下面那句提示重选。
                        enabled: false,
                        child: Text('（原会话已失效）$_ownerSession',
                            style: const TextStyle(fontSize: WhaleTokens.fsBody)),
                      ),
                    for (final e in ((_live?['sessions'] as List?) ?? const []))
                      if (e is Map)
                        DropdownMenuItem(
                          value: ((e['id'] ?? '').toString()),
                          child: Text(((e['title'] ?? e['id'] ?? '').toString()), style: const TextStyle(fontSize: WhaleTokens.fsBody)),
                        ),
                  ],
                ),
              ),
            ]),
            const SizedBox(height: 6),
            Padding(
              padding: const EdgeInsets.only(left: 88),
              child: Text(
                  _ownerSessionInvalid
                      // ★ v4【四、6】：失效态明说「请重新选」，别让用户以为还绑着
                      ? '原会话已失效，请在上面的下拉里重新选一个会话。'
                      : (_ownerSession.isEmpty
                          ? '没选会话：鱼自己调模型、自己发 QQ（不经过 DSH 会话）。'
                          : '选了会话：消息投到那个 DSH 会话，由里面的 agent 回。'),
                  style: TextStyle(
                      fontSize: WhaleTokens.fsSmall,
                      color: _ownerSessionInvalid ? scheme.error : scheme.onSurfaceVariant)),
            ),
          ],
        ]),
      ),
    ));
  }

  Widget _storageCard(BuildContext context, FishProfile profile, List<String> roots) {
    final scheme = Theme.of(context).colorScheme;
    final storage = <FishStorage>[
      ...profile.storage,
      if (roots.isNotEmpty) FishStorage(label: '当前实际使用的 root', path: roots.first),
    ];
    final rootLine = roots.isEmpty ? '（没读到 root）' : roots.first;
    return _panel(context, child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Row(children: [
        Icon(Icons.folder_open_outlined, size: WhaleTokens.iconMd, color: scheme.onSurfaceVariant),
        const SizedBox(width: 7),
        Text('存储位置', style: TextStyle(fontSize: WhaleTokens.fsLabel, fontWeight: FontWeight.w600, color: scheme.onSurface)),
        const Spacer(),
        TextButton(
          onPressed: () => setState(() => _storageExpanded = !_storageExpanded),
          child: Text(_storageExpanded ? '收起' : '展开', style: TextStyle(fontSize: WhaleTokens.fsBody, color: scheme.primary)),
        ),
      ]),
      const SizedBox(height: 8),
      // 默认只显示 root 一行；展开后看九处，每行路径中间省略。
      Row(children: [
        Expanded(child: Text(rootLine, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: WhaleTokens.fsBody, color: scheme.onSurface, fontFamily: 'monospace'))),
        const SizedBox(width: 6),
        IconButton(icon: const Icon(Icons.content_copy, size: WhaleTokens.iconMd), tooltip: '复制', onPressed: () => _copy(rootLine), visualDensity: VisualDensity.compact),
      ]),
      if (_storageExpanded) ...[
        const SizedBox(height: 8),
        ...storage.map((s) => Padding(
          padding: const EdgeInsets.only(bottom: 6),
          child: Row(children: [
            SizedBox(width: 90, child: Text(s.label.isEmpty ? '未命名' : s.label, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: WhaleTokens.fsSmall, color: scheme.onSurfaceVariant))),
            Expanded(child: Text(s.path.isEmpty ? '—' : s.path, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: WhaleTokens.fsBody, color: scheme.onSurface, fontFamily: 'monospace'))),
            const SizedBox(width: 4),
            IconButton(icon: const Icon(Icons.content_copy, size: WhaleTokens.iconSm), tooltip: '复制', onPressed: () => _copy(s.path), visualDensity: VisualDensity.compact),
          ]),
        )),
      ],
    ]));
  }

  Future<void> _copy(String text) async {
    if (text.isEmpty) return;
    await Clipboard.setData(ClipboardData(text: text));
    if (mounted) _setAction('已复制');
  }

  // ── 卡片面板 / 空态 / 骨架 ──────────────────────────────────────

  Widget _panel(BuildContext context, {required Widget child, EdgeInsetsGeometry padding = const EdgeInsets.all(16)}) {
    // ★ 2026-11-29 UI 收口 A3：设定页自建 _panel 收编 —— 壳交给 FishUiCard（装饰/圆角/描边同一份）
    return FishUiCard(padding: padding, child: child);
  }

  Widget _kv(String label, String value) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 6),
        child: Row(children: [
          SizedBox(width: 88, child: Text(label, style: TextStyle(fontSize: WhaleTokens.fsBody, color: Theme.of(context).colorScheme.onSurfaceVariant))),
          Expanded(child: Text(value, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: WhaleTokens.fsLabel, color: Theme.of(context).colorScheme.onSurface))),
        ]),
      );

  Widget _empty(String text) {
    final scheme = Theme.of(context).colorScheme;
    return SingleChildScrollView(
      padding: const EdgeInsets.fromLTRB(WhaleTokens.pageGutter, WhaleTokens.pageGutter, WhaleTokens.pageGutter, 104),
      child: Center(
        child: Container(
          padding: const EdgeInsets.all(20),
          constraints: const BoxConstraints(maxWidth: 460),
          decoration: BoxDecoration(color: scheme.surface, borderRadius: BorderRadius.circular(WhaleTokens.rLg), border: Border.all(color: scheme.outlineVariant)),
          child: Text(text, style: TextStyle(fontSize: WhaleTokens.fsSub, height: 1.6, color: scheme.onSurfaceVariant)),
        ),
      ),
    );
  }

  Widget _skeleton(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return SingleChildScrollView(
      key: const ValueKey('page-skeleton'),
      padding: const EdgeInsets.fromLTRB(WhaleTokens.pageGutter, WhaleTokens.pageGutter, WhaleTokens.pageGutter, 104),
      child: Center(
        child: ConstrainedBox(constraints: const BoxConstraints(maxWidth: 1520),
            child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              Container(height: 30, margin: const EdgeInsets.only(bottom: 12), decoration: BoxDecoration(color: scheme.onSurface.withValues(alpha: 0.06), borderRadius: BorderRadius.circular(WhaleTokens.rSm))),
              Row(children: [Expanded(flex: 2, child: Container(height: 200, margin: const EdgeInsets.only(right: 12), decoration: BoxDecoration(color: scheme.onSurface.withValues(alpha: 0.05), borderRadius: BorderRadius.circular(WhaleTokens.rLg)))), Expanded(child: Container(height: 320, decoration: BoxDecoration(color: scheme.onSurface.withValues(alpha: 0.05), borderRadius: BorderRadius.circular(WhaleTokens.rLg))))]),
            ])),
      ),
    );
  }

  // ── 编辑 / 角色操作（保留）──────────────────────────────────────

  Future<void> _openEditor(String initial) async {
    final ctl = TextEditingController(text: initial);
    String err = '';
    var saving = false;
    final saved = await showDialog<String>(
      context: context,
      barrierDismissible: false,
      builder: (ctx) => StatefulBuilder(builder: (ctx, setD) {
        Future<void> commit() async {
          setD(() { saving = true; err = ''; });
          final r = await bridge.bridgeFishPersonaSave(_roleId, ctl.text);
          if (!ctx.mounted) return;
          if (r != null && r['ok'] == true) { Navigator.pop(ctx, ctl.text); return; }
          setD(() { saving = false; err = r == null ? '没连上主程序' : (r['error'] ?? '保存失败').toString(); });
        }
        final count = ctl.text.characters.length.toString() + ' 字';
        return CallbackShortcuts(
          bindings: {
            const SingleActivator(LogicalKeyboardKey.keyS, control: true): commit,
            const SingleActivator(LogicalKeyboardKey.escape): () => Navigator.pop(ctx),
          },
          child: Focus(
            autofocus: true,
            child: Dialog(
              insetPadding: const EdgeInsets.symmetric(horizontal: 24, vertical: 32),
              child: SizedBox(
                width: 900,
                height: MediaQuery.of(ctx).size.height * 0.8,
                child: Padding(
                  padding: const EdgeInsets.fromLTRB(18, 16, 18, 12),
                  child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                    Row(children: [
                      const Text('编辑人设卡', style: TextStyle(fontSize: WhaleTokens.fsTitle, fontWeight: FontWeight.w600)),
                      const SizedBox(width: 10),
                      Text('Ctrl+S 保存 · Esc 取消', style: TextStyle(fontSize: WhaleTokens.fsSmall, color: Theme.of(ctx).colorScheme.onSurfaceVariant)),
                      const Spacer(),
                      Text(count, style: TextStyle(fontSize: WhaleTokens.fsSmall, color: Theme.of(ctx).colorScheme.onSurfaceVariant)),
                    ]),
                    if (err.isNotEmpty) Padding(padding: const EdgeInsets.only(top: 6), child: Text(err, style: TextStyle(fontSize: WhaleTokens.fsSmall, color: Theme.of(ctx).colorScheme.error))),
                    const SizedBox(height: 8),
                    Expanded(child: TextField(controller: ctl, maxLines: null, expands: true, onChanged: (_) => setD(() {}), style: const TextStyle(fontSize: WhaleTokens.fsLabel, height: 1.6), decoration: const InputDecoration(border: OutlineInputBorder(), isDense: true))),
                    const SizedBox(height: 8),
                    Row(children: [
                      Text(saving ? '保存中…' : '未保存的修改不会自动落盘', style: TextStyle(fontSize: WhaleTokens.fsSmall, color: Theme.of(ctx).colorScheme.onSurfaceVariant)),
                      const Spacer(),
                      TextButton(onPressed: saving ? null : () => Navigator.pop(ctx), child: const Text('取消')),
                      const SizedBox(width: 8),
                      FilledButton(onPressed: saving ? null : commit, child: const Text('保存')),
                    ]),
                  ]),
                ),
              ),
            ),
          ),
        );
      }),
    );
    ctl.dispose();
    if (saved != null && mounted) { setState(() => _persona = saved); _setAction('人设已保存（已备份，回读一致）'); await _loadPersona(_roleId); }
  }

  Future<void> _roleDialog() async {
    final ctl = TextEditingController();
    final name = await showDialog<String>(context: context, builder: (ctx) => AlertDialog(
      title: const Text('新建角色'),
      content: TextField(controller: ctl, autofocus: true, decoration: const InputDecoration(labelText: '角色名（≤16 字）')),
      actions: [TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('取消')), FilledButton(onPressed: () => Navigator.pop(ctx, ctl.text.trim()), child: const Text('创建'))],
    ));
    ctl.dispose();
    if (name != null && name.isNotEmpty) await _roles('create', name: name);
  }

  Future<void> _renameDialog(String id) async {
    final ctl = TextEditingController();
    final name = await showDialog<String>(context: context, builder: (ctx) => AlertDialog(
      title: const Text('重命名角色'),
      content: TextField(controller: ctl, autofocus: true, decoration: const InputDecoration(labelText: '新名字（≤16 字）')),
      actions: [TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('取消')), FilledButton(onPressed: () => Navigator.pop(ctx, ctl.text.trim()), child: const Text('改名'))],
    ));
    ctl.dispose();
    if (name != null && name.isNotEmpty) await _roles('rename', id: id, name: name);
  }

  Future<void> _deleteDialog(String id) async {
    final ok = await showDialog<bool>(context: context, builder: (ctx) => AlertDialog(
      title: const Text('删除角色'),
      content: const Text('删掉这张角色卡？不可撤销。', style: TextStyle(fontSize: WhaleTokens.fsLabel)),
      actions: [TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('取消')), FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('删除'))],
    ));
    if (ok == true) await _roles('remove', id: id);
  }
}
