part of 'fish_qq.dart';

// QQ 的二级页（2026-11-29 平台页重排）：接入 / 名单 两段。组件全部走 ui_kit / layout_kit。

mixin QqCardPart on State<FishPlatformsPage> {
  // ── 依赖的 State 字段 ──
  TextEditingController get _baseCtl;
  TextEditingController get _tokenCtl;
  TextEditingController get _groupCtl;
  TextEditingController get _groupNameCtl;
  TextEditingController get _friendCtl;
  TextEditingController get _friendNameCtl;
  FocusNode get _groupFocus;
  int get _pending;
  Future<void> _redeliverAll();
  AsrProbe get _asr;
  Map<String, dynamic>? get _config;
  Map<String, dynamic>? get _live;
  bool get _busy;
  set _busy(bool v);
  bool get _protocolBusy;
  set _protocolBusy(bool v);
  bool get _protoRunning;
  set _protoRunning(bool v);
  bool get _protoKnown;
  set _protoKnown(bool v);
  bool get _advOpen;
  set _advOpen(bool v);
  bool get _needAuth;
  set _needAuth(bool v);
  bool get _picking;
  String get _testMsg;
  set _testMsg(String v);
  bool get _testErr;
  set _testErr(bool v);
  String get _webui;
  String get _chatQuery;
  set _chatQuery(String v);

  // ── 依赖的 State 方法（其它 part / 主文件）──
  Future<void> _loadLive({bool silent});
  Future<void> _saveConfig();
  Future<void> _saveQzone(String key, num value);
  Future<void> _toggleLive();
  Future<void> _openLogin();
  Future<void> _testConnection();
  Future<void> _startProtocol();
  Future<void> _stopProtocol({bool restart});
  Future<void> _confirmStopProtocol();
  Future<void> _setEnabled(bool v);
  Widget _fieldRow(FishField field, {bool bili});
  Future<void> _saveField(String key, Object? value, {bool bili});
  List<Map<String, Object?>> _chatMaps(FishSnapshot data);
  Future<void> _addGroupChat(FishSnapshot data);
  Future<void> _addFriendChat(FishSnapshot data);
  Future<void> _setMode(String mode);
  Future<void> _pickTargets(FishSnapshot data);
  void _copy(String text);
  String _nicknameOf();
  String _heartbeatSource();
  String _heartbeatState();
  String _heartbeatText();
  String _sessionTitle(FishSnapshot data, String sid);
  Widget _addRow(BuildContext context, {required FocusNode? focusNode, required TextEditingController idCtl, required String idHint, required String label, required TextEditingController nameCtl, required String nameHint, required void Function() onAdd});
  Widget _groupHeader(String label, int count);
  Widget _localChatRow(BuildContext context, FishSnapshot data, Map<String, Object?> m, String globalMode);
  Widget _forwardSection(BuildContext context);

  /// 单列文字/属性的最大宽度（工单宽度规则）。
  static const double _singleColMax = 760;

  /// 表单字段最大宽度（不随卡片拉伸）。
  static const double _fieldMax = 320;

  /// 开关行的最大宽度（开关距标签 ≤560）。
  static const double _switchRowMax = 560;

  // ══════════════════════════════════════════════════════════════
  // QQ · 接入
  // ══════════════════════════════════════════════════════════════
  Widget _qqAccessPage(BuildContext context, FishSnapshot data) {
    final qq = data.qq;
    final hours = data.activity.todayHours;
    final todayTotal = hours.fold<int>(0, (a, b) => a + b);
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      _qqKpiRow(context, data),
      const SizedBox(height: 18),
      _connectionSection(context, data),
      const SizedBox(height: 18),
      _configSection(context, data),
      const SizedBox(height: 18),
      FishSection(
        title: '今日动态',
        note: '共 ' + todayTotal.toString() + ' 小时有动静',
        child: _TodaySpark(hours: hours, total: todayTotal),
      ),
      const SizedBox(height: 18),
      _forwardSection(context),
      const SizedBox(height: 8),
      // 能力开关：默认收起（二级页已经把「接入」拆薄了，这里不该再撑一屏）
      _Section(
          title: '能力开关',
          storageKey: 'qq.caps',
          initiallyExpanded: false,
          children: [
            LayoutBuilder(builder: (_, box) {
              final w = box.maxWidth > 2 * _switchRowMax + 12 ? _switchRowMax : (box.maxWidth - 12) / 2;
              return Wrap(spacing: 12, runSpacing: 12, children: [
                for (final g in kQqCapGroups)
                  SizedBox(
                      width: w <= 0 ? _switchRowMax : w,
                      child: _CapGroup(
                        title: g[0],
                        fields: [
                          for (final f in qq.fields)
                            if (g[1].split(',').contains(f.key)) f
                        ],
                        buildRow: _fieldRow,
                        extra: g[0] == '空间与外发' && _config != null
                            ? [
                                for (final e in const [
                                  ['postsPerDay', '发动态 / 日记', '次'],
                                  ['likesPerDay', '点赞', '次'],
                                  ['commentsPerDay', '评论', '次'],
                                  ['repliesPerDay', '回复', '次']
                                ])
                                  _NumField(
                                      title: e[1],
                                      hint: '',
                                      value: ((_config!['qzone'] as Map?)?[e[0]] as num?)?.toDouble() ?? 0,
                                      min: 0,
                                      max: 100,
                                      unit: e[2],
                                      onSave: (v) => _saveQzone(e[0], v)),
                              ]
                            : const [],
                      )),
              ]);
            }),
          ]),
    ]);
  }

  /// 接入页首屏的四张 KPI：协议端 / 登录 / 今日收发 / 心跳。
  Widget _qqKpiRow(BuildContext context, FishSnapshot data) {
    final qq = data.qq;
    final scheme = Theme.of(context).colorScheme;
    final warn = WhaleTokens.warningFor(scheme.brightness);
    final rawLogin = _live?['login'];
    final loginOk = rawLogin is Map && rawLogin['ok'] == true;
    final hb = _heartbeatState();
    final proto = !_protoKnown ? '—' : (_protoRunning ? '运行中' : '未运行');
    return FishKpiRow(cards: [
      FishKpiCard(
        label: '协议端',
        value: proto,
        sub: 'OneBot · ' + _webui,
        tone: (!_protoKnown || _protoRunning) ? null : warn,
      ),
      FishKpiCard(
        label: '登录',
        value: loginOk ? '已登录' : '未登录',
        sub: loginOk ? _nicknameOf() : '还没扫码',
        tone: loginOk ? null : warn,
      ),
      FishKpiCard(
        label: '今日收发',
        value: qq.todayReceive.toString() + ' / ' + qq.todaySend.toString(),
        sub: '收 / 发 · ' + qq.todayGroups.toString() + ' 个群有动静',
      ),
      FishKpiCard(
        label: '心跳',
        value: hb == 'ok' ? '正常' : (hb == 'stale' ? '停了' : '无记录'),
        sub: _heartbeatText(),
        tone: hb == 'ok' ? null : (hb == 'none' ? scheme.error : warn),
      ),
    ]);
  }

  /// 连接：现场属性 + 操作（开始/停止接收、打开登录页、启停协议端）。
  Widget _connectionSection(BuildContext context, FishSnapshot data) {
    final qq = data.qq;
    final running = _live?['running'] == true;
    final log = (_live?['log'] as List?) ?? const [];
    final config = qq.config;
    return FishSection(
      title: '连接',
      note: '协议端 / 登录 / 心跳 的现场',
      actions: [
        if (_pending > 0)
          _GhostButton(label: '补投 $_pending 条', onTap: _busy ? null : _redeliverAll),
        _GhostButton(label: running ? '停止接收' : '开始接收', onTap: _busy ? null : _toggleLive),
        _GhostButton(label: '打开登录页', onTap: _openLogin),
        _GhostButton(
            label: _protocolBusy ? '处理中…' : (_protoRunning ? '重启协议端' : '启动协议端'),
            onTap: _protocolBusy ? null : (_protoRunning ? () => _stopProtocol(restart: true) : _startProtocol)),
      ],
      child: Align(
        alignment: Alignment.centerLeft,
        child: SizedBox(
          width: _singleColMax,
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            _PropertyRow(label: '总开关', value: qq.configText('总开关')),
            _PropertyRow(label: '试运行', value: qq.configText('试运行')),
            _PropertyRow(label: '主人 QQ', value: qq.configText('私聊QQ')),
            _PropertyRow(label: '群号', value: qq.configText('群号')),
            // ★ 2026-11-26 出站身份闸：发送前核对登录号，不符拒发。
            //   面板必须看得见期望/实际 —— 红条是判断「要不要摘闸」的现场信号。
            Builder(builder: (ctx) {
              final id = (_live?['outboundIdentity'] as Map?) ?? const {};
              if (id.isEmpty) return const SizedBox.shrink();
              final ok = id['ok'] == true;
              final color = ok
                  ? Theme.of(ctx).colorScheme.onSurfaceVariant
                  : WhaleTokens.warningFor(Theme.of(ctx).colorScheme.brightness);
              final text = '期望 ${id['expected']} · ' + (ok ? '一致' : '实际 ${id['actual']} · ${id['reason']}');
              return Padding(
                  padding: const EdgeInsets.symmetric(vertical: 4),
                  child: Row(children: [
                    Expanded(
                        child: Text('出站身份：$text',
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: TextStyle(fontSize: WhaleTokens.fsBody, color: color))),
                  ]));
            }),
            _PropertyRow(label: '世界目录', value: data.roots.isEmpty ? '—' : data.roots.first),
            if (!qqGateway.isDesktop)
              _TargetSessionRow(
                  value: _sessionTitle(data, qq.configText('目标会话')),
                  uuid: qq.configText('目标会话'),
                  onCopy: _copy),
            // 心跳停了要用警示色写出来：这是「服务没在跑」最快的现场信号。
            Builder(builder: (ctx) {
              final state = _heartbeatState();
              final warn = WhaleTokens.warningFor(Theme.of(ctx).colorScheme.brightness);
              final text = _heartbeatText();
              final src = _heartbeatSource();
              final value = state == 'ok' && src.isNotEmpty ? text + ' · ' + src : text;
              return state == 'ok'
                  ? _PropertyRow(label: '最后心跳', value: value)
                  : _PropertyRow(
                      label: '最后心跳',
                      value: value,
                      valueColor: state == 'none' ? Theme.of(ctx).colorScheme.error : warn,
                    );
            }),
            _PropertyRow(label: '待投队列', value: '$_pending 条'),
            // L22/T3：语音转写状态（就绪才显示模型大小；模型目录指空/缺文件 → 未就绪）
            _PropertyRow(label: '语音转写', value: asrStatusLabel(_asr)),
            if (_pending > 0)
              Padding(
                padding: const EdgeInsets.only(top: 6),
                child: _GhostButton(label: '一键补投 $_pending 条', onTap: _busy ? null : _redeliverAll),
              ),
            if (log.isNotEmpty) ...[
              const SizedBox(height: 10),
              for (final raw in log.reversed.take(5)) _LogLine(raw: raw as Map),
            ],
            if (config['groupReplyMode'] == null) const SizedBox.shrink(),
          ]),
        ),
      ),
    );
  }

  /// 协议端配置：两个字段都限宽 320，不跟着卡片拉满。
  Widget _configSection(BuildContext context, FishSnapshot data) {
    final config = data.qq.config;
    return FishSection(
      title: '协议端配置',
      note: 'SnowLuma 的 OneBot 接口',
      actions: [
        _GhostButton(label: '测试连接', onTap: _testConnection),
        _PrimaryButton(label: '保存接入配置', onTap: _saveConfig),
      ],
      child: Align(
        alignment: Alignment.centerLeft,
        child: SizedBox(
          width: _fieldMax,
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            _LabeledField(
                label: '协议端地址',
                controller: _baseCtl,
                hint: config['baseUrl'] == null
                    ? 'http://127.0.0.1:3000'
                    : '当前 ' + config['baseUrl'].toString() + '（留空=不改）'),
            if (_needAuth) ...[
              const SizedBox(height: 8),
              Row(children: [
                Icon(Icons.key_outlined, size: WhaleTokens.iconSm, color: _error),
                const SizedBox(width: 6),
                Expanded(
                    child: Text('协议端要求鉴权，请填它的接口密钥',
                        style: TextStyle(fontSize: WhaleTokens.fsBody, color: _error))),
              ]),
            ],
            const SizedBox(height: 8),
            TextButton.icon(
              style: TextButton.styleFrom(
                  padding: EdgeInsets.zero, minimumSize: Size.zero, tapTargetSize: MaterialTapTargetSize.shrinkWrap),
              onPressed: () => setState(() => _advOpen = !_advOpen),
              icon: Icon(_advOpen ? Icons.expand_less : Icons.expand_more, size: 16, color: _muted),
              label: Text('高级设置', style: TextStyle(fontSize: WhaleTokens.fsBody, color: _muted)),
            ),
            if (_advOpen) ...[
              const SizedBox(height: 8),
              _LabeledField(
                  label: '协议端接口密钥',
                  controller: _tokenCtl,
                  hint: '填 SnowLuma 的 access_token；留空 = 保持原值（不回显）',
                  obscure: true),
            ],
            if (_testMsg.isNotEmpty) ...[
              const SizedBox(height: 8),
              Text(_testMsg,
                  style: TextStyle(fontSize: WhaleTokens.fsBody, color: _testErr ? _error : _success)),
            ],
          ]),
        ),
      ),
    );
  }

  // ══════════════════════════════════════════════════════════════
  // QQ · 名单
  // ══════════════════════════════════════════════════════════════
  Widget _qqListPage(BuildContext context, FishSnapshot data) {
    final config = data.qq.config;
    final mode = (config['groupReplyMode'] ?? 'active').toString();
    final all = _chatMaps(data);
    final groups = all.where(isQqGroupKey).toList();
    final friends = all.where((e) => !isQqGroupKey(e)).toList();
    final q = _chatQuery.trim();
    bool hit(Map<String, Object?> m) =>
        q.isEmpty ||
        (m['name'] ?? '').toString().contains(q) ||
        (m['chatKey'] ?? '').toString().contains(q);
    final gHit = groups.where(hit).toList();
    final fHit = friends.where(hit).toList();
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      _qqKpiRow(context, data),
      const SizedBox(height: 18),
      FishSection(
        title: '允许名单',
        note: groups.length.toString() + ' 个群 / ' + friends.length.toString() + ' 个好友',
        actions: [
          _GhostButton(
              label: _picking ? '读取中…' : '从 QQ 选择',
              onTap: _picking ? null : () => _pickTargets(data)),
        ],
        child: Align(
          alignment: Alignment.centerLeft,
          child: SizedBox(
            width: _singleColMax,
            child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              // 搜索行：只筛列表，不改数据（名单多的时候找不到人是常态）
              TextField(
                onChanged: (v) => setState(() => _chatQuery = v),
                style: TextStyle(fontSize: WhaleTokens.fsBody, color: _text),
                decoration: InputDecoration(
                  isDense: true,
                  hintText: '搜群名 / 群号 / 好友备注',
                  hintStyle: TextStyle(fontSize: WhaleTokens.fsBody, color: _muted),
                  prefixIcon: Icon(Icons.search, size: WhaleTokens.iconMd, color: _muted),
                  border: const OutlineInputBorder(),
                  contentPadding: const EdgeInsets.symmetric(horizontal: 8, vertical: 10),
                ),
              ),
              const SizedBox(height: 10),
              // 添加区：群 / 好友分开（两边校验规则与 chatKey 前缀都不同）
              _addRow(context,
                  label: '群聊',
                  idCtl: _groupCtl,
                  idHint: '群号（5–12 位数字）',
                  nameCtl: _groupNameCtl,
                  nameHint: '群名（可选）',
                  focusNode: _groupFocus,
                  onAdd: () => _addGroupChat(data)),
              const SizedBox(height: 8),
              _addRow(context,
                  label: '好友',
                  idCtl: _friendCtl,
                  idHint: 'QQ 号（5–12 位数字）',
                  nameCtl: _friendNameCtl,
                  nameHint: '备注（可选）',
                  focusNode: null,
                  onAdd: () => _addFriendChat(data)),
              const SizedBox(height: 12),
              if (all.isEmpty)
                Text('还没有授权任何群或好友。', style: TextStyle(fontSize: WhaleTokens.fsBody, color: _muted))
              else if (gHit.isEmpty && fHit.isEmpty)
                Text('没有匹配「' + q + '」的群或好友。',
                    style: TextStyle(fontSize: WhaleTokens.fsBody, color: _muted))
              else ...[
                if (gHit.isNotEmpty) ...[
                  _groupHeader('群聊', gHit.length),
                  for (final m in gHit) _localChatRow(context, data, m, mode),
                ],
                if (fHit.isNotEmpty) ...[
                  if (gHit.isNotEmpty) const SizedBox(height: 6),
                  _groupHeader('好友', fHit.length),
                  for (final m in fHit) _localChatRow(context, data, m, mode),
                ],
              ],
            ]),
          ),
        ),
      ),
      const SizedBox(height: 18),
      FishSection(
        title: '全局开口档位',
        note: '没单独设过的群按这个档位说话',
        child: Align(
          alignment: Alignment.centerLeft,
          child: SizedBox(
            width: _switchRowMax,
            child: FishRowCard(
              icon: Icons.record_voice_over_outlined,
              title: '档位',
              desc: '社恐 / 安静 / 正常 / 活跃 / 狂热',
              trailing: _GlassDropdown(
                value: mode,
                items: const [
                  ['shy', '社恐'],
                  ['quiet', '安静'],
                  ['normal', '正常'],
                  ['active', '活跃'],
                  ['frenzy', '狂热']
                ],
                onChanged: _setMode,
              ),
            ),
          ),
        ),
      ),
      const SizedBox(height: 12),
      Padding(
        padding: const EdgeInsets.only(bottom: 8),
        child: Row(children: [
          Icon(Icons.lock_outline, size: WhaleTokens.iconSm, color: _muted),
          const SizedBox(width: 6),
          Expanded(
              child: Text(
                  kIsWeb ? '主人私聊由 QQ 桥直连，不用加白名单' : '主人私聊不用加白名单；白名单写在本机配置',
                  style: TextStyle(fontSize: WhaleTokens.fsSmall, color: _muted))),
          if (kIsWeb) _goBindOwnerButton(),
        ]),
      ),
    ]);
  }
}
