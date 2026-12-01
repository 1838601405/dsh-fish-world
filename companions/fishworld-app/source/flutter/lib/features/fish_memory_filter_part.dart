part of 'fish_memory.dart';

// 从 fish_memory.dart 析出（第 6 段 #20②，2026-11-27）：
// 左栏筛选（类型/来源/状态）+ 中栏列表（按天分组 / 卡片网格）。
// 纯机械搬运 —— 只动位置，不改逻辑。

mixin FishMemoryFilterPart on State<FishMemoryPage> {
  // 依赖核心 State（抽象声明；编译器复核）
  String get _kind;
  set _kind(String v);
  String get _source;
  set _source(String v);
  String get _status;
  set _status(String v);
  String get _sort;
  String get _query;
  String get _highlightDay;
  bool get _byDay;
  Widget _sectionLabel(BuildContext context, String text);
  TextStyle _num(TextStyle style);
  Widget _cards(BuildContext context, List<FishMemoryEntry> items, FishMemoryEntry? selected);
  Map<String, GlobalKey> get _dayKeys;
  final Map<String, GlobalKey>? _dayKeysUnused = null;
  Set<String> get _expandedDays;
  List<FishMemoryEntry> get _lastAll;
  int get _tracesScanned;
  void _sortItems(List<FishMemoryEntry> items);
  int _dateValue(String raw);
  String _timeLabel(String raw);
  Widget _memoryCard(BuildContext context, FishMemoryEntry m, bool selected);
  Widget _detail(BuildContext context, FishMemoryEntry? m);

  Widget _filters(BuildContext context, List<FishMemoryEntry> all) {
    final scheme = Theme.of(context).colorScheme;
    const kinds = [
      ['all', '全部记忆'],
      ['profile', '核心'],
      ['fact', '事实'],
      ['promise', '约定'],
      ['preference', '偏好'],
      ['event', '经历'],
      ['insight', '洞察'],
    ];
    return _HoverScroll(
      builder: (controller) => Container(
        decoration: BoxDecoration(
          color: scheme.surface,
          borderRadius: BorderRadius.circular(WhaleTokens.rLg),
          border: Border.all(color: scheme.outlineVariant),
        ),
        padding: const EdgeInsets.fromLTRB(10, 14, 10, 10),
        child: SingleChildScrollView(
          controller: controller,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              _sectionLabel(context, 'FILTER'),
              for (final k in kinds) _filterRow(context, k[0], k[1], all),
              const SizedBox(height: 14),
              _sectionLabel(context, '来源'),
              _sideFilter(context, 'chat', '聊天', all),
              _sideFilter(context, 'note', '日记', all),
              _sideFilter(context, 'manual', '手动', all),
              const SizedBox(height: 14),
              _sectionLabel(context, '状态'),
              _sideFilter(context, 'pinned', '已钉住', all),
              _sideFilter(context, 'pending', '待确认', all),
              // ★ 2026-11-28 v4【二、6.a】：补「本周想起」筛选项。
              //   原来顶部那张「本周想起 N 条」卡有数字但**全站没有对应筛选项**（工单指出），
              //   点了无处可去。现在顶卡点了会切到这里。
              _sideFilter(context, 'thisweek', '本周想起', all),
              _sideFilter(context, 'never', '从未被想起', all),
              _sideFilter(context, 'faded', '很久没想起', all),
              if (_tracesScanned > 0)
                Padding(
                  padding: const EdgeInsets.only(top: 6, left: 2),
                  child: Text('基于最近 ' + _tracesScanned.toString() + ' 条检索记录',
                      style: TextStyle(fontSize: WhaleTokens.fsCaption, color: scheme.onSurfaceVariant.withValues(alpha: .7))),
                ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _filterRow(BuildContext context, String kind, String label,
      List<FishMemoryEntry> all) {
    final scheme = Theme.of(context).colorScheme;
    final on = _kind == kind;
    final count = kind == 'all'
        ? all.length
        : all
            .where((m) =>
                m.kind == kind ||
                (kind == 'profile' && m.category == 'stable_profile'))
            .length;
    void activate() => setState(() => _kind = kind);
    return Focus(
      onKeyEvent: (node, event) => _filterKey(event, activate),
      child: InkWell(
      focusColor: scheme.primary.withValues(alpha: .14),
      borderRadius: BorderRadius.circular(WhaleTokens.rSm),
      onTap: activate,
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 6),
        decoration: BoxDecoration(
            color: on
                ? scheme.primaryContainer.withValues(alpha: .45)
                : Colors.transparent,
            borderRadius: BorderRadius.circular(WhaleTokens.rSm)),
        child: Row(
          children: [
            Container(
                width: 7,
                height: 7,
                decoration: BoxDecoration(
                    color: scheme.onSurfaceVariant, shape: BoxShape.circle)),
            const SizedBox(width: 7),
            Expanded(
                child: Text(label,
                    style: TextStyle(
                        fontSize: WhaleTokens.fsSmall,
                        color: on ? scheme.primary : scheme.onSurface,
                        fontWeight: on ? FontWeight.w600 : FontWeight.w400))),
            Text('$count',
                style: _num(
                    TextStyle(fontSize: WhaleTokens.fsCaption, color: scheme.onSurfaceVariant))),
          ],
        ),
      ),
    ),
    );
  }

  Widget _sideFilter(BuildContext context, String key, String label, List<FishMemoryEntry> all) {
    final scheme = Theme.of(context).colorScheme;
    final on = (_source == key) || (_status == key);
    final count = all.where((m) {
      if (key == 'chat' || key == 'note' || key == 'manual') {
        return key == 'note' ? (m.sourceType == 'note' || m.sourceType == 'diary') : m.sourceType == key;
      }
      if (key == 'pinned') return m.pinned;
      if (key == 'pending') return m.status == 'pending';
      if (key == 'thisweek') return _isThisWeek(m);
      if (key == 'never') return m.neverRecalled;
      return _isFaded(m);
    }).length;
    void activate() {
      if (count == 0) return;
      setState(() {
        if (_source == key) { _source = ''; return; }
        if (_status == key) { _status = ''; return; }
        if (key == 'chat' || key == 'note' || key == 'manual') { _source = key; } else { _status = key; }
      });
    }
    return Focus(
      onKeyEvent: (node, event) => _filterKey(event, activate),
      child: InkWell(
      focusColor: scheme.primary.withValues(alpha: .14),
      borderRadius: BorderRadius.circular(WhaleTokens.rSm),
      onTap: activate,
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 6),
        decoration: BoxDecoration(
          color: on ? scheme.primaryContainer.withValues(alpha: .45) : Colors.transparent,
          borderRadius: BorderRadius.circular(WhaleTokens.rSm),
        ),
        child: Row(children: [
          // 与类型区同规格：7px 实心圆点；0 项只降透明度，保留本色相。
          Container(
              width: 7,
              height: 7,
              decoration: BoxDecoration(
                  color: scheme.onSurfaceVariant.withValues(alpha: count == 0 ? .35 : .9),
                  shape: BoxShape.circle)),
          const SizedBox(width: 7),
          Expanded(child: Text(label, style: TextStyle(fontSize: WhaleTokens.fsSmall, color: on ? scheme.primary : scheme.onSurface.withValues(alpha: count == 0 ? .55 : 1), fontWeight: on ? FontWeight.w600 : FontWeight.w400))),
          Text('$count', style: _num(TextStyle(fontSize: WhaleTokens.fsCaption, color: scheme.onSurfaceVariant.withValues(alpha: count == 0 ? .55 : 1)))),
        ]),
      ),
    ),
    );
  }

  KeyEventResult _filterKey(KeyEvent event, VoidCallback tap) {
    final k = event.logicalKey;
    if (k == LogicalKeyboardKey.arrowUp || k == LogicalKeyboardKey.arrowDown) {
      FocusScope.of(context).focusInDirection(k == LogicalKeyboardKey.arrowUp ? TraversalDirection.up : TraversalDirection.down);
      return KeyEventResult.handled;
    }
    if (k == LogicalKeyboardKey.enter || k == LogicalKeyboardKey.space) {
      tap();
      return KeyEventResult.handled;
    }
    return KeyEventResult.ignored;
  }

  bool _isFaded(FishMemoryEntry m) {
    if (m.neverRecalled) return false; // 「从未」单独一行，不和「很久没想起」重叠
    final t = DateTime.tryParse(m.lastUsedAt);
    return t == null || DateTime.now().difference(t).inDays > 90;
  }

  /// 「本周想起」：7 天内进过记忆册的。
  ///
  /// ★ 跟顶部那张卡的数字用**同一个判定**（fish_memory.dart 的 _weekCount），
  ///   否则会出现「卡上说 14 条、点进去筛出 13 条」那种打脸。
  bool _isThisWeek(FishMemoryEntry m) {
    final t = DateTime.tryParse(m.at);
    return t != null && DateTime.now().difference(t).inDays <= 7;
  }

  Widget _memoryBody(BuildContext context, List<FishMemoryEntry> items, FishMemoryEntry? selected) {
    final scheme = Theme.of(context).colorScheme;
    final list = !_byDay ? _cards(context, items, selected) : _dayGroups(context, items, selected);
    // ★ 2026-11-28 v4【二、6.b】：筛选激活时在**列表头**报「现在多少」。
    //   主人定：顶卡回答「一共多少」（数字不随筛选变，那是全局规模、变就失去参照），
    //   列表头回答「现在多少」。两边各司其职，不把筛出数挤进顶卡。
    final filtering = _kind != 'all' || _source.isNotEmpty || _status.isNotEmpty || _query.isNotEmpty;
    if (!filtering) return list;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Padding(
          padding: const EdgeInsets.only(bottom: 6, left: 2),
          child: Text('筛出 ${items.length} 条',
              style: TextStyle(
                  fontSize: WhaleTokens.fsSmall,
                  color: scheme.primary,
                  fontWeight: FontWeight.w600)),
        ),
        Expanded(child: list),
      ],
    );
  }

  Widget _dayGroups(BuildContext context, List<FishMemoryEntry> items, FishMemoryEntry? selected) {
    final scheme = Theme.of(context).colorScheme;
    if (items.isEmpty) {
      return Center(child: Text(items.isEmpty && _kind == 'all' && _query.isEmpty && _source.isEmpty && _status.isEmpty ? '我还没记住什么。' : '这个筛法下没有记忆。', style: TextStyle(fontSize: WhaleTokens.fsSmall, color: scheme.onSurfaceVariant)));
    }
    final groups = <String, List<FishMemoryEntry>>{};
    for (final m in items) {
      final day = m.at.length >= 10 ? m.at.substring(0, 10) : (m.at.isEmpty ? '未知日期' : m.at);
      groups.putIfAbsent(day, () => []).add(m);
    }
    final keys = groups.keys.toList()..sort((a, b) => _sort == 'oldest' ? a.compareTo(b) : b.compareTo(a));
    final latest = keys.first;
    final expanded = _expandedDays.isEmpty ? <String>{latest} : _expandedDays;
    return _HoverScroll(builder: (controller) => SingleChildScrollView(
      controller: controller,
      padding: const EdgeInsets.only(right: 2),
      child: Column(children: [
        for (final day in keys) ...[
          Container(
            key: _dayKeys.putIfAbsent(day, () => GlobalKey()),
            margin: const EdgeInsets.only(bottom: 9),
            decoration: BoxDecoration(
              color: _highlightDay == day ? scheme.primaryContainer.withValues(alpha: .30) : scheme.surface,
              borderRadius: BorderRadius.circular(WhaleTokens.rLg),
              border: Border.all(color: _highlightDay == day ? scheme.primary : scheme.outlineVariant, width: _highlightDay == day ? 1.5 : 1),
            ),
            child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              Focus(
                onKeyEvent: (node, event) {
                  if (event.logicalKey == LogicalKeyboardKey.enter || event.logicalKey == LogicalKeyboardKey.space) {
                    setState(() {
                      if (_expandedDays.isEmpty) _expandedDays.add(latest);
                      if (_expandedDays.contains(day)) { _expandedDays.remove(day); } else { _expandedDays.add(day); }
                    });
                    return KeyEventResult.handled;
                  }
                  return KeyEventResult.ignored;
                },
                child: InkWell(
                focusColor: scheme.primary.withValues(alpha: .12),
                borderRadius: BorderRadius.circular(WhaleTokens.rSm),
                onTap: () => setState(() {
                  if (_expandedDays.isEmpty) _expandedDays.add(latest);
                  if (_expandedDays.contains(day)) { _expandedDays.remove(day); } else { _expandedDays.add(day); }
                }),
                child: Padding(
                  padding: const EdgeInsets.fromLTRB(12, 10, 10, 9),
                  child: Row(children: [
                    Text(_dayLabel(day), style: TextStyle(fontSize: WhaleTokens.fsSub, fontWeight: FontWeight.w700, color: scheme.onSurface)),
                    const SizedBox(width: 8),
                    Text('${groups[day]!.length} 条', style: TextStyle(fontSize: WhaleTokens.fsCaption, color: scheme.onSurfaceVariant, fontFeatures: const [FontFeature.tabularFigures()])),
                    const Spacer(),
                    Icon(expanded.contains(day) ? Icons.expand_less : Icons.expand_more, size: WhaleTokens.iconMd, color: scheme.onSurfaceVariant),
                  ]),
                ),
              ),
              ),
              if (!expanded.contains(day))
                Padding(
                  padding: const EdgeInsets.fromLTRB(12, 0, 12, 11),
                  child: Text(groups[day]!.take(2).map((m) => m.text).join(' · '), maxLines: 2, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: WhaleTokens.fsSmall, height: 1.5, color: scheme.onSurfaceVariant)),
                )
              else
                AnimatedSize(
                  duration: const Duration(milliseconds: 180),
                  child: Padding(
                    padding: const EdgeInsets.fromLTRB(10, 0, 10, 8),
                    child: Column(children: [
                      for (final m in groups[day]!)
                        SizedBox(height: 154, child: Padding(padding: const EdgeInsets.only(bottom: 6), child: _memoryCard(context, m, selected?.id == m.id))),
                    ]),
                  ),
                ),
            ]),
          ),
        ],
      ]),
    ));
  }

  String _dayLabel(String day) {
    final t = DateTime.tryParse(day);
    if (t == null) return day;
    return '${t.month}月${t.day}日';
  }
}
