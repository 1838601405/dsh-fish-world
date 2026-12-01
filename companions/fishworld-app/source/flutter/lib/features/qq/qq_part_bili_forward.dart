part of 'fish_qq.dart';

// B站 的三个二级页（2026-11-29 平台页重排）。
//
// 原来 B站 一页到底：账号信息 + 状态 + 能力开关挤在一张卡里，且**没有二级**
// （主人拍板：既然用了二级就好好用）。现在拆成：
//   账号 = KPI 行 + 账号卡 + 刷新/说明 + 最近同步
//   状态 = KPI 行 + 状态明细行卡
//   能力开关 = 筛选行（搜索 + 只看已开）+ 行卡列表 + 「显示其余 N 个」
//
// ★ 诚实边界：B站 没有独立的「登录动作」（登录态由插件的 cookie 维护），
//   所以账号页的组操作是「刷新快照」，**没有编一个假的登录按钮**。
// ★ 诚实边界：模型里没有「缺依赖」这个字段（FishBili 只有 installed/enabled/enabledCount/fieldsTotal），
//   所以状态页第 4 张 KPI 用「已开占比」而不是编一个依赖数。

mixin QqBiliForwardPart on State<FishPlatformsPage> {
  // 主文件里的依赖（抽象声明，编译器盯着 State 有没有）
  Widget _fieldRow(FishField field, {bool bili});
  Future<void> _saveField(String key, Object? value, {bool bili});
  // 主文件字段（_skeleton/_empty 用它做 loading 判定等）
  Future<FishSnapshot> get _future;
  set _future(Future<FishSnapshot> v);
  // 能力开关页的筛选状态
  String get _biliQuery;
  set _biliQuery(String v);
  bool get _biliOnlyOn;
  set _biliOnlyOn(bool v);
  bool get _biliShowAll;
  set _biliShowAll(bool v);

  /// 「显示其余 N 个」的 N（工单要求具名常量）。★ 2026-11-29 增补口径：N=6。
  static const int biliCapsPageSize = 6;

  /// 展开/收起的固定文案（不在页面里拼别的说法）。
  static const String biliShowAllLabel = '显示其余 %N 个';
  static const String biliCollapseLabel = '收起';

  static const double _singleColMax = 760;
  static const double _switchRowMax = 560;

  // ══════════════════════════════════════════════════════════════
  // B站 · 账号
  // ══════════════════════════════════════════════════════════════
  Widget _biliAccountPage(BuildContext context, FishSnapshot data) {
    final bili = data.bili;
    final scheme = Theme.of(context).colorScheme;
    final warn = WhaleTokens.warningFor(scheme.brightness);
    final logged = bili.accountMid.isNotEmpty;
    final at = FishWorld.refreshedAt;
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      FishKpiRow(cards: [
        FishKpiCard(
          label: '登录',
          value: logged ? '已登录' : '未登录',
          sub: bili.accountName.isEmpty ? '没有账号信息' : bili.accountName,
          tone: logged ? null : warn,
        ),
        FishKpiCard(
          label: '账号 mid',
          value: bili.accountMid.isEmpty ? '—' : bili.accountMid,
          sub: '哔哩哔哩 UID',
        ),
        FishKpiCard(
          label: '主人绑定',
          value: bili.ownerName.isEmpty ? '未绑' : '已绑',
          sub: bili.ownerName.isEmpty ? '插件侧未填' : bili.ownerName,
        ),
        FishKpiCard(
          label: '最近同步',
          value: at == null ? '还没' : _ago(at).replaceAll('前', ''),
          sub: at == null ? '还没同步过' : '快照时间',
        ),
      ]),
      const SizedBox(height: 18),
      FishSection(
        title: '账号',
        note: '登录态由 B站 插件维护，这里只读',
        actions: [
          _GhostButton(
              label: '刷新快照',
              onTap: () => setState(() => _future = FishWorld.reload())),
        ],
        child: Align(
          alignment: Alignment.centerLeft,
          child: SizedBox(
            width: _singleColMax,
            child: _BiliAccount(
              name: bili.accountName,
              mid: bili.accountMid,
              ownerName: bili.ownerName,
              ownerMid: bili.ownerMid,
            ),
          ),
        ),
      ),
      const SizedBox(height: 18),
      FishSection(
        title: '登录动作',
        note: '没有独立登录按钮：登录在插件里做（扫码/cookie），面板只反映结果',
        child: Align(
          alignment: Alignment.centerLeft,
          child: SizedBox(
            width: _singleColMax,
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text('要点：这里的「已登录」读的是插件快照里的账号 mid，不是面板自己探的。',
                  style: TextStyle(fontSize: WhaleTokens.fsBody, height: 1.5, color: _muted)),
              const SizedBox(height: 4),
              Text('插件那边重新登录之后，点右上「刷新快照」就能看到新的账号。',
                  style: TextStyle(fontSize: WhaleTokens.fsSmall, height: 1.5, color: _muted)),
            ]),
          ),
        ),
      ),
    ]);
  }

  // ══════════════════════════════════════════════════════════════
  // B站 · 状态
  // ══════════════════════════════════════════════════════════════
  Widget _biliStatusPage(BuildContext context, FishSnapshot data) {
    final bili = data.bili;
    final scheme = Theme.of(context).colorScheme;
    final warn = WhaleTokens.warningFor(scheme.brightness);
    final ratio = bili.fieldsTotal == 0 ? 0 : (bili.enabledCount * 100 / bili.fieldsTotal).round();
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      FishKpiRow(cards: [
        FishKpiCard(
          label: '平台插件',
          value: bili.installed ? '已安装' : '未安装',
          sub: bili.installed ? '鱼与 B站 插件' : '去 DSH 里装 B站 插件',
          tone: bili.installed ? null : warn,
        ),
        FishKpiCard(
          label: '启用',
          value: bili.enabled ? '已启用' : '未启用',
          sub: bili.statusLabel,
          tone: bili.enabled ? null : warn,
        ),
        FishKpiCard(
          label: '已开能力',
          value: bili.enabledCount.toString() + ' / ' + bili.fieldsTotal.toString(),
          sub: '能力开关里点一下即时保存',
        ),
        FishKpiCard(
          label: '已开占比',
          value: ratio.toString() + '%',
          // ★ 模型里没有「缺依赖」字段 ⇒ 不编一个数出来（诚实原则）
          sub: bili.fieldsTotal == 0 ? '没有能力项' : '已开 / 总数',
        ),
      ]),
      const SizedBox(height: 18),
      FishSection(
        title: '状态明细',
        actions: [
          _GhostButton(label: '刷新快照', onTap: () => setState(() => _future = FishWorld.reload())),
        ],
        child: Align(
          alignment: Alignment.centerLeft,
          child: SizedBox(
            width: _switchRowMax,
            child: Column(children: [
              FishRowCard(
                icon: Icons.extension_outlined,
                title: '平台插件',
                desc: bili.installed ? '已安装' : '未安装',
                trailing: Icon(bili.installed ? Icons.check : Icons.close,
                    size: WhaleTokens.iconMd,
                    color: bili.installed ? scheme.primary : scheme.error),
              ),
              FishRowCard(
                icon: Icons.power_settings_new,
                title: '能力开关总闸',
                desc: bili.enabled ? '已启用' : '未启用',
                trailing: Icon(bili.enabled ? Icons.check : Icons.close,
                    size: WhaleTokens.iconMd,
                    color: bili.enabled ? scheme.primary : scheme.onSurfaceVariant),
              ),
              FishRowCard(
                icon: Icons.tune,
                title: '已开 / 总数',
                desc: '已开 ' + bili.enabledCount.toString() + ' 项，共 ' + bili.fieldsTotal.toString() + ' 项',
              ),
              FishRowCard(
                icon: Icons.sync,
                title: '最近同步',
                desc: FishWorld.refreshedAt == null ? '还没同步过' : _ago(FishWorld.refreshedAt!),
              ),
            ]),
          ),
        ),
      ),
    ]);
  }

  // ══════════════════════════════════════════════════════════════
  // B站 · 能力开关（筛选行 + 行卡 + 显示其余 N 个）
  // ══════════════════════════════════════════════════════════════
  Widget _biliCapsPage(BuildContext context, FishSnapshot data) {
    final bili = data.bili;
    final q = _biliQuery.trim();
    bool hit(FishField f) {
      final on = f.value == true;
      if (_biliOnlyOn && !on) return false;
      if (q.isEmpty) return true;
      return f.label.contains(q) || f.key.contains(q) || f.hint.contains(q);
    }

    final all = bili.fields.where(hit).toList();
    final shown = _biliShowAll ? all : all.take(biliCapsPageSize).toList();
    final rest = all.length - shown.length;

    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      // KPI 行：每个二级首屏都要有（工单判据 3）
      FishKpiRow(cards: [
        FishKpiCard(
          label: '能力项',
          value: all.length.toString(),
          sub: q.isEmpty ? '全部' : '搜索「' + q + '」后',
        ),
        FishKpiCard(
          label: '已开',
          value: all.where((f) => f.value == true).length.toString(),
          sub: _biliOnlyOn ? '只看已开' : '当前筛选下',
        ),
        FishKpiCard(
          label: '当前显示',
          value: shown.length.toString(),
          sub: rest > 0 ? '还有 ' + rest.toString() + ' 个未显示' : '已全部显示',
        ),
        FishKpiCard(
          label: '总数',
          value: bili.fieldsTotal.toString(),
          sub: '插件上报的能力项',
        ),
      ]),
      const SizedBox(height: 18),
      // 筛选行：搜索 + 只看已开
      Row(children: [
        SizedBox(
          width: 320,
          child: TextField(
            onChanged: (v) => setState(() => _biliQuery = v),
            style: TextStyle(fontSize: WhaleTokens.fsBody, color: _text),
            decoration: InputDecoration(
              isDense: true,
              hintText: '搜能力名 / 键名 / 说明',
              hintStyle: TextStyle(fontSize: WhaleTokens.fsBody, color: _muted),
              prefixIcon: Icon(Icons.search, size: WhaleTokens.iconMd, color: _muted),
              border: const OutlineInputBorder(),
              contentPadding: const EdgeInsets.symmetric(horizontal: 8, vertical: 10),
            ),
          ),
        ),
        const SizedBox(width: 16),
        Text('只看已开', style: TextStyle(fontSize: WhaleTokens.fsBody, color: _muted)),
        const SizedBox(width: 8),
        FishSwitch(value: _biliOnlyOn, onChanged: (v) => setState(() => _biliOnlyOn = v)),
      ]),
      const SizedBox(height: 16),
      FishSection(
        title: '能力开关',
        note: shown.length.toString() + ' / ' + all.length.toString() + ' 项',
        actions: [
          if (rest > 0 || _biliShowAll)
            _GhostButton(
                label: _biliShowAll
                    ? biliCollapseLabel
                    : biliShowAllLabel.replaceAll('%N', rest.toString()),
                onTap: () => setState(() => _biliShowAll = !_biliShowAll)),
        ],
        child: all.isEmpty
            ? Padding(
                padding: const EdgeInsets.symmetric(vertical: 12),
                child: Text(q.isEmpty && _biliOnlyOn ? '没有已开的能力项。' : '没有匹配的能力项。',
                    style: TextStyle(fontSize: WhaleTokens.fsBody, color: _muted)),
              )
            : Align(
                alignment: Alignment.centerLeft,
                child: SizedBox(
                  // ★ 2026-11-29 宽度规则：开关行宽 ≤560 —— 开关不许贴到卡片右边缘
                  //   （原来这列是 760，开关落在 704px 处，判据 5 当场红）。
                  width: _switchRowMax,
                  child: Column(children: [
                    for (var i = 0; i < shown.length; i++) ...[
                      if (i > 0) const FishRowDivider(),
                      if (shown[i].isBool)
                        FishRowCard(
                          // ★ 判据用的把手：能力行的数量要能精确数（布尔/非布尔混排时按类型数会算错）
                          key: ValueKey('bili-cap-' + shown[i].key),
                          icon: shown[i].danger ? Icons.warning_amber_outlined : Icons.toggle_on_outlined,
                          title: shown[i].label,
                          desc: shown[i].hint,
                          trailing: FishSwitch(
                            value: shown[i].value == true,
                            danger: shown[i].danger,
                            onChanged: (v) => _saveField(shown[i].key, v, bili: true),
                          ),
                        )
                      else
                        // 非布尔项（数值 / 选择）沿用原来的控件，只把宽度收紧
                        KeyedSubtree(
                          key: ValueKey('bili-cap-' + shown[i].key),
                          child: Padding(
                            padding: const EdgeInsets.symmetric(vertical: 2),
                            child: _fieldRow(shown[i], bili: true),
                          ),
                        ),
                    ],
                  ]),
                ),
              ),
      ),
    ]);
  }

  /// 「N 分钟前 / N 小时前 / N 天前」
  static String _ago(DateTime t) {
    final d = DateTime.now().difference(t);
    if (d.inMinutes < 1) return '刚刚';
    if (d.inMinutes < 60) return d.inMinutes.toString() + ' 分钟前';
    if (d.inHours < 24) return d.inHours.toString() + ' 小时前';
    return d.inDays.toString() + ' 天前';
  }

  // ── 转发与收件箱（接入页用）─────────────────────────────────────
  Widget _forwardSection(BuildContext context) {
    return FutureBuilder<Map<String, dynamic>?>(
      future: bridgeQqInbox(),
      builder: (ctx, snap) {
        final r = snap.data;
        final list = (r == null ? const [] : ((r['messages'] as List?) ?? const []));
        final items = [
          for (final e in list)
            if (e is Map) Map<String, dynamic>.from(e)
        ];
        if (items.isEmpty) return const SizedBox.shrink();
        return FishSection(
          title: '最近消息',
          note: items.length.toString() + ' 条',
          child: Align(
            alignment: Alignment.centerLeft,
            child: SizedBox(
              width: _singleColMax,
              child: Column(children: [for (final m in items) _inboxRow(context, m)]),
            ),
          ),
        );
      },
    );
  }

  Widget _inboxRow(BuildContext context, Map<String, dynamic> m) {
    final text = (m['text'] ?? m['title'] ?? m['summary'] ?? '').toString();
    final fid = (m['forwardId'] ??
            (m['type'] == 'forward' || m['kind'] == 'forward' ? (m['id'] ?? '') : ''))
        .toString();
    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: Row(children: [
        Icon(fid.isNotEmpty ? Icons.forum_outlined : Icons.chat_bubble_outline,
            size: 15, color: _muted),
        const SizedBox(width: 8),
        Expanded(
            child: Text(text.isEmpty ? '聊天记录' : text,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(fontSize: WhaleTokens.fsLabel, color: _text))),
        if (fid.isNotEmpty)
          TextButton(onPressed: () => _showForward(fid), child: const Text('展开')),
      ]),
    );
  }

  String _forwardLine(Object? e) {
    if (e is Map) {
      final sender = (e['sender'] ?? e['name'] ?? '').toString();
      final text = (e['text'] ?? e['content'] ?? '').toString();
      return sender.isEmpty ? text : sender + '：' + text;
    }
    return e.toString();
  }

  Future<void> _showForward(String id) async {
    final r = await bridgeQqForward(id);
    if (!mounted) return;
    final ok = r != null && r['ok'] == true;
    final rows = ok ? ((r['messages'] as List?) ?? (r['items'] as List?) ?? const []) : const [];
    await showDialog<void>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('聊天记录'),
        content: SizedBox(
          width: 520,
          height: 360,
          child: ok
              ? (rows.isEmpty
                  ? FishEmpty(text: '这条转发里没有可显示的消息')
                  : ListView(children: [
                      for (final e in rows)
                        Padding(
                          padding: const EdgeInsets.only(bottom: 10),
                          child: Text(
                            _forwardLine(e),
                            style: const TextStyle(fontSize: WhaleTokens.fsLabel, height: 1.6),
                          ),
                        ),
                    ]))
              : FishStatusAction(
                  status: FishStatusKind.error,
                  message: '展开失败：' + (r == null ? '没连上主程序' : (r['error'] ?? '未知错误').toString()),
                  action: FishAction(
                      label: '重试',
                      kind: FishActionKind.retry,
                      handler: () {
                        Navigator.pop(ctx);
                        _showForward(id);
                      }),
                ),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('关闭'))
        ],
      ),
    );
  }

  Widget _skeleton() => ColoredBox(
        key: const ValueKey('page-skeleton'),
        color: _canvas,
        child: Center(
            child: SizedBox(
                width: 22, height: 22, child: CircularProgressIndicator(strokeWidth: 2))),
      );

  Widget _empty(String text) => ColoredBox(
        color: _canvas,
        child: Center(
            child: Text(text, style: TextStyle(fontSize: WhaleTokens.fsLabel, color: _muted))),
      );
}
