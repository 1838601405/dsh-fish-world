part of 'fish_growth.dart';

// 从 fish_growth.dart 析出（第 6 段 #20②，2026-11-27）：
// 时间线一行（_TimelineRow）与「一起走过」（_TogetherCard）。
// 纯机械搬运 —— 只动位置，不改逻辑。

class _TimelineRow extends StatelessWidget {
  final FishGrowthEntry entry;
  final bool last;
  final bool highlight;
  final VoidCallback onChanged;
  const _TimelineRow(
      {required this.entry,
      required this.last,
      this.highlight = false,
      required this.onChanged});

  /// 来源标签：纠正 / 日记 / 自省
  ///
  /// 主人要求 ③ 区右侧显示来源 + 「有关联纠正才显示箭头」。
  /// 数据来自 growth.source：{ type: 'correction'|'diary'|..., id }。
  String get _sourceLabel {
    switch (entry.sourceType) {
      case 'correction':
        return '纠正';
      case 'diary':
        return '日记';
      case 'wish':
        return '请求';
      case 'comment':
        return '批语';
      default:
        return entry.kind == 'insight' ? '自省' : entry.kindLabel;
    }
  }

  /// 关联箭头：只有 source 是纠正时才显示（主人要求的「有关联纠正才显示」）
  bool get _hasCorrectionLink => entry.sourceType == 'correction';

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final muted = scheme.onSurfaceVariant;
    final hasBefore = entry.before.trim().isNotEmpty;

    return Container(
      // hover/聚焦只加阴影 + ≤2px 位移（主人要求，不做大动效）
      decoration: highlight
          ? BoxDecoration(
              border: Border(
                  left: BorderSide(color: scheme.primary, width: 2)),
              color: scheme.primary.withValues(alpha: 0.04))
          : null,
      padding: const EdgeInsets.only(left: 6),
      child: IntrinsicHeight(
        child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          // 左：日期 + 类型
          SizedBox(
              width: 82,
              child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(entry.day,
                        style: TextStyle(
                            fontSize: WhaleTokens.fsSmall,
                            color: scheme.onSurface,
                            fontWeight: FontWeight.w600)),
                    const SizedBox(height: 4),
                    Text(entry.kindLabel,
                        style: TextStyle(
                            fontSize: WhaleTokens.fsCaption, color: muted)),
                  ])),
          // 中：竖线 + 圆点
          SizedBox(
              width: 18,
              child: Column(children: [
                Container(
                    width: 8,
                    height: 8,
                    decoration: BoxDecoration(
                        color: muted, shape: BoxShape.circle)),
                if (!last)
                  Expanded(
                      child: Container(
                          width: 1,
                          color: scheme.outlineVariant.withValues(alpha: 0.5))),
              ])),
          const SizedBox(width: 10),
          // 右：正文
          Expanded(
              child: Padding(
            padding: const EdgeInsets.only(bottom: 18),
            child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  // ── 第一行：原来 → 现在（主人要求：14，主色）──
                  //   没有 before 的老数据就只显示现在（不硬造一个「原来」）
                  if (hasBefore)
                    Wrap(
                      crossAxisAlignment: WrapCrossAlignment.center,
                      children: [
                        Text(entry.before,
                            style: TextStyle(
                                fontSize: WhaleTokens.fsSub,
                                height: 1.5,
                                color: muted,
                                decoration: TextDecoration.lineThrough,
                                decorationColor:
                                    muted.withValues(alpha: 0.5))),
                        Padding(
                          padding: const EdgeInsets.symmetric(horizontal: 6),
                          child: Icon(Icons.arrow_right_alt,
                              size: 16, color: muted),
                        ),
                        Text(entry.text,
                            style: TextStyle(
                                fontSize: WhaleTokens.fsSub,
                                height: 1.5,
                                fontWeight: FontWeight.w500,
                                color: scheme.onSurface)),
                      ],
                    )
                  else
                    Text(entry.text,
                        style: TextStyle(
                            fontSize: WhaleTokens.fsSub,
                            height: 1.6,
                            color: scheme.onSurface)),
                  // ── 第二行：原句引用（13，次要色）──
                  if (entry.quote.isNotEmpty) ...[
                    const SizedBox(height: 6),
                    Container(
                      padding: const EdgeInsets.only(left: 8),
                      decoration: BoxDecoration(
                          border: Border(
                              left: BorderSide(
                                  color:
                                      scheme.outlineVariant.withValues(alpha: 0.7),
                                  width: 2))),
                      child: Text(entry.quote,
                          style: TextStyle(
                              fontSize: WhaleTokens.fsSmall,
                              height: 1.5,
                              color: muted)),
                    ),
                  ],
                  const SizedBox(height: 6),
                  Wrap(spacing: 10, runSpacing: 6, children: [
                    // 来源标签
                    Container(
                      padding:
                          const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                      decoration: BoxDecoration(
                          color: muted.withValues(alpha: 0.10),
                          borderRadius: BorderRadius.circular(WhaleTokens.rSm)),
                      child: Text(_sourceLabel,
                          style: TextStyle(
                              fontSize: WhaleTokens.fsCaption, color: muted)),
                    ),
                    // 关联箭头：只有关联了纠正才显示
                    if (_hasCorrectionLink)
                      Row(mainAxisSize: MainAxisSize.min, children: [
                        Icon(Icons.link, size: WhaleTokens.iconSm, color: muted),
                        const SizedBox(width: 3),
                        Text('来自一次纠正',
                            style: TextStyle(
                                fontSize: WhaleTokens.fsCaption, color: muted)),
                      ]),
                  ]),
                ]),
          )),
        ]),
      ),
    );
  }
}

class _TogetherCard extends StatefulWidget {
  final FishSnapshot data;
  const _TogetherCard({required this.data});

  @override
  State<_TogetherCard> createState() => _TogetherCardState();
}

class _TogetherCardState extends State<_TogetherCard> {
  String _day = '';

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final a = widget.data.activity;
    final days = a.perDay.length > 14
        ? a.perDay.sublist(a.perDay.length - 14)
        : a.perDay;
    final maxOwner = days.fold<int>(1, (m, d) => d.owner > m ? d.owner : m);
    final maxFish = days.fold<int>(1, (m, d) => d.fish > m ? d.fish : m);
    final selected = _day.isEmpty ? (days.isEmpty ? '' : days.last.day) : _day;
    final records = a.recent.where((r) => r.day == selected).take(8).toList();
    final diary =
        widget.data.diary.items.where((d) => d.date == selected).toList();
    final memory = widget.data.memory.memories
        .where((m) => m.at.startsWith(selected))
        .toList();
    final wishes =
        widget.data.wishes.items.where((w) => w.day == selected).toList();
    final cross = diary.isNotEmpty
        ? diary.first.text
        : (memory.isNotEmpty
            ? memory.first.text
            : (wishes.isNotEmpty ? wishes.first.text : ''));
    return _Panel(
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        _PanelHead(title: '我们的往来', note: a.days.toString() + ' 天'),
        const SizedBox(height: 6),
        Text(
            a.total.toString() +
                ' 次往来 · 从 ' +
                (a.firstDay.isEmpty ? '—' : a.firstDay) +
                ' 开始',
            style: TextStyle(
                fontSize: WhaleTokens.fsSmall,
                color: scheme.onSurfaceVariant,
                fontFeatures: const [FontFeature.tabularFigures()])),
        const SizedBox(height: 14),
        SizedBox(
          height: 96,
          child: Row(crossAxisAlignment: CrossAxisAlignment.end, children: [
            for (final d in days) ...[
              Expanded(
                child: Focus(
                  onKeyEvent: (node, e) {
                    if (e is KeyDownEvent &&
                        (e.logicalKey == LogicalKeyboardKey.enter ||
                            e.logicalKey == LogicalKeyboardKey.space)) {
                      setState(() => _day = d.day);
                      return KeyEventResult.handled;
                    }
                    return KeyEventResult.ignored;
                  },
                  child: GestureDetector(
                    onTap: () => setState(() => _day = d.day),
                    child: Column(
                        mainAxisAlignment: MainAxisAlignment.end,
                        children: [
                          Expanded(
                            child: Row(
                                crossAxisAlignment: CrossAxisAlignment.end,
                                children: [
                                  Expanded(
                                      child: Container(
                                          height: (d.owner / maxOwner * 54)
                                              .clamp(1, 54),
                                          color: scheme.primary
                                              .withValues(alpha: .75))),
                                  const SizedBox(width: 2),
                                  Expanded(
                                      child: Container(
                                          height: (d.fish / maxFish * 54)
                                              .clamp(1, 54),
                                          color: scheme.tertiary
                                              .withValues(alpha: .55))),
                                ]),
                          ),
                          const SizedBox(height: 4),
                          Text(d.day.length >= 10 ? d.day.substring(5) : d.day,
                              style: TextStyle(
                                  fontSize: WhaleTokens.fsCaption,
                                  color: selected == d.day
                                      ? scheme.primary
                                      : scheme.onSurfaceVariant)),
                        ]),
                  ),
                ),
              ),
              if (d != days.last) const SizedBox(width: 4),
            ],
          ]),
        ),
        const SizedBox(height: 10),
        Text('谁：主人（蓝）· 鱼（青）',
            style: TextStyle(fontSize: WhaleTokens.fsCaption, color: scheme.onSurfaceVariant)),
        const SizedBox(height: 8),
        Text('第一次戳头像：' + _firstPoke(a),
            style: TextStyle(fontSize: WhaleTokens.fsCaption, color: scheme.onSurfaceVariant)),
        Text('最近一次：' + _daysAgo(selected),
            style: TextStyle(fontSize: WhaleTokens.fsCaption, color: scheme.onSurfaceVariant)),
        Text('戳最多的一天：' + _topDay(a, (r) => r.kind == 'poke'),
            style: TextStyle(fontSize: WhaleTokens.fsCaption, color: scheme.onSurfaceVariant)),
        Text(
            '聊最多的一天：' +
                _topDay(a, (r) => r.kind == 'receive' || r.kind == 'send'),
            style: TextStyle(fontSize: WhaleTokens.fsCaption, color: scheme.onSurfaceVariant)),
        Text('互动最多的一天：' + _busiestDay(a),
            style: TextStyle(fontSize: WhaleTokens.fsCaption, color: scheme.onSurfaceVariant)),
        Text('最长连续互动：' + _longestStreak(a).toString() + ' 天',
            style: TextStyle(fontSize: WhaleTokens.fsCaption, color: scheme.onSurfaceVariant)),
        if (records.isNotEmpty) ...[
          const SizedBox(height: 10),
          for (final r in records)
            Padding(
              padding: const EdgeInsets.only(bottom: 4),
              child: Row(children: [
                SizedBox(
                    width: 42,
                    child: Text(r.at.length >= 16 ? r.at.substring(11, 16) : '',
                        style: TextStyle(
                            fontSize: WhaleTokens.fsCaption,
                            color: scheme.onSurfaceVariant,
                            fontFeatures: const [
                              FontFeature.tabularFigures()
                            ]))),
                SizedBox(
                    width: 34,
                    child: Text(
                        r.actor == 'owner'
                            ? '主人'
                            : (r.actor == 'fish' ? '鱼' : '系统'),
                        style: TextStyle(
                            fontSize: WhaleTokens.fsCaption, color: scheme.onSurfaceVariant))),
                Expanded(
                    child: Text(r.text,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style:
                            TextStyle(fontSize: WhaleTokens.fsCaption, color: scheme.onSurface))),
              ]),
            ),
        ] else
          Text('这天没有明细。',
              style: TextStyle(fontSize: WhaleTokens.fsCaption, color: scheme.onSurfaceVariant)),
        if (cross.isNotEmpty) ...[
          const SizedBox(height: 8),
          Container(
            padding: const EdgeInsets.fromLTRB(8, 6, 8, 6),
            decoration: BoxDecoration(
                color: scheme.primaryContainer.withValues(alpha: .25),
                borderRadius: BorderRadius.circular(WhaleTokens.rSm)),
            child: Text('那天她还记了：' + cross,
                maxLines: 2,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(
                    fontSize: WhaleTokens.fsCaption, height: 1.5, color: scheme.onSurfaceVariant)),
          ),
        ],
      ]),
    );
  }

  String _topDay(FishWorldActivity a, bool Function(FishActivityRecord) hit) {
    final counts = <String, int>{};
    for (final r in a.recent) {
      if (hit(r)) counts[r.day] = (counts[r.day] ?? 0) + 1;
    }
    if (counts.isEmpty) return '—';
    final top = counts.entries.reduce((x, y) => x.value >= y.value ? x : y);
    return top.key + '（' + top.value.toString() + '）';
  }

  String _busiestDay(FishWorldActivity a) {
    if (a.perDay.isEmpty) return '—';
    final top = a.perDay.reduce((x, y) => x.total >= y.total ? x : y);
    return top.day + '（' + top.total.toString() + '）';
  }

  int _longestStreak(FishWorldActivity a) {
    var best = 0, cur = 0;
    DateTime? prev;
    for (final d in a.perDay) {
      final t = DateTime.tryParse(d.day);
      if (t == null) continue;
      if (prev != null && t.difference(prev).inDays == 1) {
        cur++;
      } else {
        cur = 1;
      }
      if (cur > best) best = cur;
      prev = t;
    }
    return best;
  }

  String _firstPoke(FishWorldActivity a) {
    final pokes = a.recent.where((r) => r.kind == 'poke').toList();
    if (pokes.isEmpty) return '还没有';
    final p = pokes.last;
    return p.day + (p.at.length >= 16 ? ' ' + p.at.substring(11, 16) : '');
  }

  String _daysAgo(String day) {
    final t = DateTime.tryParse(day);
    if (t == null) return '—';
    final d = DateTime.now().difference(t).inDays;
    return d <= 0 ? '今天' : d.toString() + ' 天前';
  }
}

/// 纠正记录检查器（2026-11-21 主人要求）。
///
/// 主人要求内容：全文、来源（哪次纠正/哪篇日记）、时间、操作（标已修正 / 废弃）。
/// 右栏展开在页面内，不弹窗 —— 弹窗会挡住 ③④ 的对照关系。

/// 纠正记录检查器（2026-11-21 主人要求）。
///
/// 主人要求内容：全文、来源（哪次纠正/哪篇日记）、时间、操作（标已修正 / 废弃）。
/// 右栏展开在页面内，不弹窗 —— 弹窗会挡住 ③④ 的对照关系。
class _CorrectionInspector extends StatelessWidget {
  final FishCorrection item;
  final VoidCallback onClose;
  final VoidCallback onChanged;

  const _CorrectionInspector({
    required this.item,
    required this.onClose,
    required this.onChanged,
  });

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final muted = scheme.onSurfaceVariant;
    final promoted = item.promoted || item.count >= 3;

    Widget kv(String k, String v) => Padding(
          padding: const EdgeInsets.only(bottom: 6),
          child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            SizedBox(
                width: 76,
                child: Text(k, style: TextStyle(fontSize: WhaleTokens.fsSmall, color: muted))),
            Expanded(
                child: SelectableText(v,
                    style: TextStyle(
                        fontSize: WhaleTokens.fsBody, height: 1.5, color: scheme.onSurface))),
          ]),
        );

    return _Panel(
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          Expanded(
            child: Text('改口详情',
                style: TextStyle(
                    fontSize: WhaleTokens.fsLabel,
                    fontWeight: FontWeight.w600,
                    color: scheme.onSurface)),
          ),
          if (promoted)
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 2),
              decoration: BoxDecoration(
                color: WhaleTokens.amber.withValues(alpha: 0.14),
                borderRadius: BorderRadius.circular(WhaleTokens.rSm),
              ),
              child: const Text('已进检查',
                  style: TextStyle(fontSize: WhaleTokens.fsCaption, color: WhaleTokens.amber)),
            ),
          const SizedBox(width: 8),
          TextButton(onPressed: onClose, child: const Text('关闭')),
        ]),
        const SizedBox(height: 8),
        kv('场景', item.scene.isEmpty ? '（没记）' : item.scene),
        kv('该怎么说', item.sayInstead.isEmpty ? '（没记）' : item.sayInstead),
        if (item.saidWrong.isNotEmpty) kv('当时说的', item.saidWrong),
        if (item.sourceQuote.isNotEmpty) kv('原句', item.sourceQuote),
        kv('第几次', item.countLabel),
        kv('时间', item.lastAt.isNotEmpty ? item.lastAt : item.at),
        // ★ 第 4 段 #15 审计（2026-11-27）：这里原有「标已修正 / 废弃这条」两个按钮，
        //   onPressed 都是空体 —— 点了没反应。按第 0 段红线 2「没实现的功能宁可不显示」
        //   撤掉；等改口记录的写操作真连上后端再放回来（那时要带三态 + 回读校验）。
      ]),
    );
  }
}
