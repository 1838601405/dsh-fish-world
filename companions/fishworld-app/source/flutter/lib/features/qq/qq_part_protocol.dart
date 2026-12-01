part of 'fish_qq.dart';

// 从 fish_qq.dart 抽出（第 6 段 #20①，2026-11-27）：
// 协议端操作（测试连接 / 启动 / 停止 / 开关）+ 字段行渲染
// + 聊天配置（增删群友 / 模式 / 本地留存）+ 选目标 + 复制。
//
// 依赖用抽象声明表达 —— 编译器盯着 State 有没有这些成员，少一个就报错。

mixin QqProtocolPart on State<FishPlatformsPage> {
  // ── 依赖的 State 字段（抽象声明；实现在 _FishPlatformsPageState）──
  Map<String, dynamic>? get _live;
  Map<String, dynamic>? get _config;
  Map<String, Object?> get _draft;
  List<Map<String, dynamic>> get _localChats;
  set _localChats(List<Map<String, dynamic>> v);
  Map<String, bool> get _chatEnabledDraft;
  String get _ownerQQValue;
  set _ownerQQValue(String v);
  TextEditingController get _groupCtl;
  TextEditingController get _groupNameCtl;
  TextEditingController get _friendCtl;
  TextEditingController get _friendNameCtl;
  // 别的 part / 主文件里的方法
  void _setAction(String msg, {bool err, VoidCallback? retry});
  void _clearAction();
  void _snack(String text);
  Future<void> _loadLive({bool silent});
  Future<void> _loadConfig();
  void _rememberOwner(FishSnapshot data);
  Future<void> _loadQzone({bool silent});
  Widget _skeleton();
  Widget _empty(String text);
  Widget _body(BuildContext context, FishSnapshot data);
  String get _testMsg;
  set _testMsg(String v);
  bool get _testErr;
  set _testErr(bool v);
  bool get _needAuth;
  set _needAuth(bool v);
  String get _webui;
  set _webui(String v);
  bool get _protocolBusy;
  set _protocolBusy(bool v);
  bool get _protoRunning;
  set _protoRunning(bool v);
  bool get _protoKnown;
  set _protoKnown(bool v);
  // ★ 2026-11-29 平台页重排：B站 有了二级，切二级要写 State
  int get _biliTab;
  set _biliTab(int v);
  bool get _busy;
  set _busy(bool v);
  Map<String, dynamic>? get _undelivered;
  bool get _advOpen;
  set _advOpen(bool v);
  bool get _picking;
  set _picking(bool v);
  int get _platform;
  set _platform(int v);
  int get _qqTab;
  set _qqTab(int v);
  bool get _autoOpened;
  set _autoOpened(bool v);
  String? get _loginHintUrl;
  set _loginHintUrl(String? v);
  Future<FishSnapshot> get _future;
  set _future(Future<FishSnapshot> v);
  Map<String, dynamic>? get _qzStatus;
  bool get _qzLoading;
  set _qzLoading(bool v);

  Future<void> _testConnection() async {
    setState(() {
      _testMsg = '测试中…';
      _testErr = false;
    });
    // 唯一真相：与顶部状态栏同读 /qq/status 的 login，避免同页两个结论。
    final st = _live ?? await qqGateway.loginState();
    if (!mounted) return;
    if (st == null) {
      setState(() {
        _testMsg = '没连上主程序';
        _testErr = true;
      });
      return;
    }
    final login = (st['login'] as Map?) ?? const {};
    if (login['ok'] == true) {
      final n = (login['nickname'] ?? '').toString();
      setState(() {
        _testMsg = '已连上' + (n.isEmpty ? '' : ' · ' + n);
        _testErr = false;
        _needAuth = false;
      });
      return;
    }
    final err = (login['error'] ?? '').toString();
    final low = err.toLowerCase();
    final down = low.contains('fetch') ||
        low.contains('econn') ||
        low.contains('abort') ||
        err.contains('连接失败') ||
        low.contains('http 0');
    final auth = err.contains('401') ||
        low.contains('unauthorized') ||
        err.contains('密钥');
    setState(() {
      if (auth) {
        _testMsg = '接口密钥不对';
        _needAuth = true;
        _advOpen = true;
      } else if (down) {
        _testMsg = '协议端没启动，先点启动';
      } else {
        _testMsg = '连接失败：' + (err.isEmpty ? '未知错误' : err);
      }
      _testErr = true;
    });
  }

  Future<void> _startProtocol() async {
    if (_protocolBusy) return;
    setState(() => _protocolBusy = true);
    _setAction('启动中…');
    try {
      final r = await qqGateway.startProtocol();
      if (!mounted) return;
      final ok = r != null && r['ok'] == true;
      if (!ok) {
        final err =
            r == null ? '没连上主程序（本地预览没有桥）' : (r['error'] ?? '未知错误').toString();
        _setAction('启动失败：' + err, err: true, retry: _startProtocol);
        return;
      }
      final result = r['result'] as Map?;
      final resultOk = result != null && result['ok'] == true;
      if (!resultOk) {
        final why =
            (result == null ? '响应里没有 result' : (result['error'] ?? '协议端没起来'))
                .toString();
        _setAction('启动失败：' + why, err: true, retry: _startProtocol);
        return;
      }
      final already = result['alreadyRunning'] == true;
      final webui = (r['webui'] ?? 'http://127.0.0.1:5099').toString();
      setState(() {
        _webui = webui;
        _protoRunning = true;
      });
      _setAction(already ? '协议端已经在跑' : '启动中…');
      // 拉起后自动打开登录页（只在这个动作里开一次；手动按钮随时可点）。
      if (!already && !_autoOpened) {
        _autoOpened = true;
        if (mounted) setState(() => _loginHintUrl = webui);
        // 5099 刚拉起时要几百毫秒才监听，等一会再开，避免弹 chrome-error。
        await Future.delayed(const Duration(milliseconds: 1500));
        opener.openUrl(webui);
      } else {
        if (mounted) setState(() => _loginHintUrl = webui);
      }
      // 协议端起来后要登录，不会立刻可答；等几秒再刷状态。
      await Future.delayed(const Duration(seconds: 4));
      await _loadLive(silent: true);
      if (!mounted) return;
      _setAction(already ? '协议端已经在跑 · 未登录' : '协议端已拉起 · 未登录');
    } catch (e) {
      _setAction('启动失败：' + e.toString(), err: true, retry: _startProtocol);
    } finally {
      if (mounted) {
        setState(() {
          _protocolBusy = false;
        });
      }
    }
  }

  Future<void> _setEnabled(bool v) async {
    final r = await qqGateway.saveField('enabled', v);
    if (!mounted) return;
    if (r != null && r['ok'] == true) {
      await _loadLive(silent: true);
      if (!mounted) return;
      _snack(v ? 'QQ 能力已启用' : 'QQ 能力已停用');
    } else {
      _snack(
          '没存成：' + (r == null ? '没连上主程序' : (r['error'] ?? '未知错误').toString()));
    }
  }

  /// 乐观更新：先改本地草稿，再发；失败回滚并给页内状态（不弹提醒）。
  Future<void> _saveField(String key, Object? value,
      {bool bili = false}) async {
    final dk = (bili ? 'bili:' : 'qq:') + key;
    setState(() => _draft[dk] = value);
    final r = bili
        ? await bridgeBiliField(key, value)
        : await qqGateway.saveField(key, value);
    if (!mounted) return;
    if (r != null && r['ok'] == true) {
      _clearAction();
      await _loadLive(silent: true);
    } else {
      setState(() => _draft.remove(dk));
      final err =
          r == null ? '没连上主程序（本地预览没有桥）' : (r['error'] ?? '未知错误').toString();
      _setAction('保存失败：' + err,
          err: true, retry: () => _saveField(key, value, bili: bili));
    }
  }

  Widget _fieldRow(FishField field, {bool bili = false}) {
    final dk = (bili ? 'bili:' : 'qq:') + field.key;
    final value = _draft.containsKey(dk) ? _draft[dk] : field.value;
    if (field.isBool) {
      return _SwitchRow(
        title: field.label,
        hint: field.hint,
        value: value == true,
        danger: field.danger,
        onChanged: (!bili && field.key == 'enabled')
            ? _setEnabled
            : (v) => _saveField(field.key, v, bili: bili),
      );
    }
    if (field.key == 'dailyMessages') {
      final n = value is num ? value.toInt() : 0;
      return _DailyLimitRow(
          value: n, onSave: (v) => _saveField(field.key, v, bili: bili));
    }
    if (field.key == 'stickerSubType') {
      return _SelectField(
        title: field.label,
        hint: field.hint,
        value: (value is num ? value.toInt() : 0),
        options: const {0: '普通大图', 1: '小表情（可长按收藏）'},
        onChanged: (v) => _saveField(field.key, v, bili: bili),
      );
    }
    if (field.isNumber) {
      return _NumField(
        title: field.label,
        hint: field.hint,
        value: value is num ? value.toDouble() : (field.min ?? 0).toDouble(),
        min: (field.min ?? 0).toDouble(),
        max: (field.max ?? 999999).toDouble(),
        unit: field.unit,
        onSave: (v) => _saveField(field.key, v, bili: bili),
      );
    }
    return _PropertyRow(label: field.label, value: field.displayValue);
  }

  List<Map<String, Object?>> _chatMaps(FishSnapshot data) {
    final ownerQQ = data.qq.configText('私聊QQ');
    final out = <Map<String, Object?>>[];
    final seen = <String>{};
    if (!kIsWeb && _config != null && _config!['allowChats'] is List) {
      for (final raw in _localChats) {
        final key = (raw['chatKey'] ?? '').toString();
        if (key.isEmpty || !seen.add(key)) continue;
        out.add({
          'chatKey': key,
          'name': (raw['name'] ?? '').toString(),
          'sessionId': '',
          'enabled': raw['enabled'] != false,
          'mode': (raw['mode'] ?? '').toString(),
        });
      }
      return _sanitizeChats(out);
    }
    for (final chat in data.qq.chats) {
      final key = (chat.type == 'group' ? 'group:' : 'private:') + chat.id;
      if (ownerQQ.isNotEmpty && key == 'private:' + ownerQQ) continue;
      if (!seen.add(key)) continue;
      out.add({
        'chatKey': key,
        'name': chat.title,
        'sessionId': chat.session,
        'enabled': _chatEnabledDraft.containsKey(key)
            ? _chatEnabledDraft[key]!
            : chat.mode != 'off',
        'mode': chat.mode == 'off' ? '' : chat.mode,
      });
    }
    return _sanitizeChats(out);
  }

  List<Map<String, Object?>> _sanitizeChats(List<Map<String, Object?>> list) {
    final out = <Map<String, Object?>>[];
    final seen = <String>{};
    for (final e in list) {
      final key = (e['chatKey'] ?? '').toString();
      if (key.isEmpty ||
          key.startsWith('private:') &&
              _ownerQQValue.isNotEmpty &&
              key == 'private:' + _ownerQQValue) continue;
      if (!seen.add(key)) continue;
      out.add(e);
    }
    return out;
  }

  Future<void> _saveChats(
      FishSnapshot data, List<Map<String, Object?>> list) async {
    _rememberOwner(data);
    list = _sanitizeChats(list);
    _setAction('保存中…');
    try {
      final r = await qqGateway.saveField('allowChats', list);
      if (!mounted) return;
      if (r != null && r['ok'] == true) {
        setState(() => _future = FishWorld.reload());
        _setAction('允许名单已保存（回读校验）');
      } else {
        var err =
            r == null ? '没连上主程序（本地预览没有桥）' : (r['error'] ?? '未知错误').toString();
        // 后端拒绝时会说哪条；前端再补上第几条，避免只给笼统“保存失败”。
        for (var i = 0; i < list.length; i++) {
          final key = (list[i]['chatKey'] ?? '').toString();
          if (key.isNotEmpty && err.contains(key)) {
            err = '第 ' + (i + 1).toString() + ' 条（' + key + '）不能保存：' + err;
            break;
          }
        }
        _setAction('保存失败：' + err,
            err: true, retry: () => _saveChats(data, list));
      }
    } catch (e) {
      _setAction('保存失败：' + e.toString(),
          err: true, retry: () => _saveChats(data, list));
    }
  }

  static final RegExp _qqIdPattern = RegExp(r'^[0-9]{5,12}$');

  /// 群聊：群号 + 群名 → chatKey = group:<id>
  Future<void> _addGroupChat(FishSnapshot data) async {
    final id = _groupCtl.text.trim();
    if (!_qqIdPattern.hasMatch(id)) {
      _snack('群号要填 5–12 位数字');
      return;
    }
    final list = _chatMaps(data);
    if (list.any((e) => e['chatKey'] == 'group:' + id)) {
      _snack('这个群已经在名单里');
      return;
    }
    list.add({
      'chatKey': 'group:' + id,
      'name': _groupNameCtl.text.trim(),
      'sessionId': '',
      'enabled': true
    });
    await _saveChats(data, list);
    _groupCtl.clear();
    _groupNameCtl.clear();
  }

  /// 好友：QQ 号 + 备注（可选）→ chatKey = private:<id>
  ///
  /// 和群的关键差别：好友走的是 `private:` 前缀。校验分开做，
  /// 混用一个输入框就没法给出「群号要 5–12 位」「QQ 号要 5–12 位」这种准确提示。
  Future<void> _addFriendChat(FishSnapshot data) async {
    final id = _friendCtl.text.trim();
    if (!_qqIdPattern.hasMatch(id)) {
      _snack('QQ 号要填 5–12 位数字');
      return;
    }
    // 主人私聊由桥直连，不在白名单里；硬加会被 _sanitizeChats 剔除，不如当场说清。
    final owner = data.qq.configText('私聊QQ');
    if (owner.isNotEmpty && id == owner) {
      _snack('这是主人自己的号，不用加白名单');
      return;
    }
    final list = _chatMaps(data);
    if (list.any((e) => e['chatKey'] == 'private:' + id)) {
      _snack('这个好友已经在名单里');
      return;
    }
    list.add({
      'chatKey': 'private:' + id,
      'name': _friendNameCtl.text.trim(),
      'sessionId': '',
      'enabled': true
    });
    await _saveChats(data, list);
    _friendCtl.clear();
    _friendNameCtl.clear();
  }

  Future<void> _setMode(String mode) async {
    _setAction('保存中…');
    try {
      final r = await qqGateway.saveField('groupReplyMode', mode);
      if (!mounted) return;
      if (r != null && r['ok'] == true) {
        await _loadConfig();
        if (!mounted) return;
        _setAction('开口档位已保存');
      } else {
        final err =
            r == null ? '没连上主程序（本地预览没有桥）' : (r['error'] ?? '未知错误').toString();
        _setAction('保存失败：' + err, err: true, retry: () => _setMode(mode));
      }
    } catch (e) {
      _setAction('保存失败：' + e.toString(),
          err: true, retry: () => _setMode(mode));
    }
  }

  /// 一级：平台切换（QQ / B站）。只有它会换「数据源」。
  void _setPlatform(int p) {
    setState(() => _platform = p);
    UiStore.set('fw.platforms.platform', p.toString());
    // 进 QQ·空间那一级才拉空间状态（额度便宜，但也不白跑）。
    if (p == 0 && _qqTab == 2 && _qzStatus == null && !_qzLoading) _loadQzone();
  }

  /// 二级：当前平台内部的切分。
  /// QQ: 接入 / 名单 / 空间 / 规则（2026-11-29 从 3 个变 4 个）。
  void _setQqTab(int i) {
    setState(() => _qqTab = i);
    UiStore.set('fw.platforms.qqtab', i.toString());
    // ★ 编号版本位：旧存值是「0 接入 / 1 空间 / 2 规则」，新值是「1 名单 / 2 空间」——
    //   语义撞车。写上 v=2 之后，迁移逻辑不再按旧编号换算。
    UiStore.set('fw.platforms.qqtab.v', '2');
    // 空间第一次进才拉状态（状态接口便宜，但也不白跑）。
    if (i == 2 && _qzStatus == null && !_qzLoading) _loadQzone();
  }

  /// B站 的二级：账号 / 状态 / 能力开关（2026-11-29 新增，原来没有二级）。
  void _setBiliTab(int i) {
    setState(() => _biliTab = i);
    UiStore.set('fw.platforms.bilitab', i.toString());
  }

  Future<void> _pickTargets(FishSnapshot data) async {
    if (_picking) return;
    setState(() => _picking = true);
    try {
      final existing = <String, Map<String, Object?>>{
        for (final m in _chatMaps(data)) m['chatKey'].toString(): m,
      };
      final picked = await showDialog<List<Map<String, Object?>>>(
        context: context,
        useRootNavigator: true,
        barrierColor: WhaleTokens.scrimFor(Theme.of(context).brightness),
        // 背景糊掉但不提亮：BackdropFilter 只模糊，「压暗」交给 barrierColor（深 55% / 浅 28%）。
        builder: (ctx) => AppScrim(
          blurSigma: 6,
          opacity: 0,
          borderRadius: BorderRadius.zero,
          child: QqPickTargetsDialog(existing: existing),
        ),
      );
      if (picked == null || !mounted) return;
      await _saveChats(data, picked);
    } finally {
      if (mounted) setState(() => _picking = false);
    }
  }

  void _copy(String text) {
    if (text.isEmpty) return;
    Clipboard.setData(ClipboardData(text: text));
    _snack('已复制');
  }

}
