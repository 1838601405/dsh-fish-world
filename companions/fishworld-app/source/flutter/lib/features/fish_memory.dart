import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../ui/card_kit.dart';
import '../data/bridge.dart';
import '../data/fish_data.dart';
import '../data/local_store.dart';
import '../theme/whale_tokens.dart';
import 'fish_common.dart';
import 'qq/fish_qq.dart' show FishPersonRecords;

part 'fish_memory_parts.dart';
part 'fish_memory_kb_part.dart';
part 'fish_memory_filter_part.dart';
// ignore_for_file: prefer_interpolation_to_compose_strings

/// 鱼的记忆 · P1 记忆册骨架。
///
/// 这一版只读：记忆卡片 / 筛选 / 详情是自己的；知识库沿用旧检索卡。
/// 写入、待确认、忘记、关系图都留给 P2/P3，不在本页偷偷改数据。
class FishMemoryPage extends StatefulWidget {
  const FishMemoryPage({super.key});

  @override
  State<FishMemoryPage> createState() => _FishMemoryPageState();
}

class _FishMemoryPageState extends State<FishMemoryPage> with FishMemoryFilterPart {
  late Future<FishSnapshot> _future = FishWorld.load();
  final TextEditingController _search = TextEditingController();
  String _query = '';
  String _kind = 'all';
  String _source = '';
  String _status = '';
  String _sort = 'recent';
  int _tracesScanned = 0;
  bool _byDay = true;
  final Set<String> _expandedDays = {};
  final Map<String, GlobalKey> _dayKeys = {};
  String _highlightDay = '';
  int _tab = 0;
  String? _selectedId;
  String? _busyId;
  final Map<String, double> _cardHeights = {};
  final Map<String, int> _cardSpans = {};
  bool _resizing = false;

  @override
  void initState() {
    super.initState();
    _byDay = readLocal('fish.memory.byDay') != 'all';
    try {
      final tab = Uri.base.queryParameters['tab'];
      if (tab == 'ledger') _tab = 2;
      if (tab == 'kb' || tab == 'knowledge') _tab = 1;
      if (tab == 'person' || tab == 'records') _tab = 3;
    } catch (_) {}
  }

  void _setByDay(bool v) {
    setState(() => _byDay = v);
    writeLocal('fish.memory.byDay', v ? 'day' : 'all');
  }

  void _reload() {
    setState(() => _future = FishWorld.reload());
  }

  Future<void> _markPending(FishMemoryEntry m) async {
    if (_busyId != null) return;
    setState(() => _busyId = m.id);
    final r = await bridgeFishMemoryAction(m.id, 'pending');
    if (!mounted) return;
    setState(() => _busyId = null);
    final ok = r != null && r['ok'] == true;
    final said = ok ? '已标记待确认；下次整理时她会看到' : '没标成：${r?['error'] ?? '没连上主程序'}';
    if (ok) {
      AppToast.show(context, said);
    } else {
      AppToast.error(context, said);
    }
    if (ok) _reload();
  }

  Future<void> _forget(FishMemoryEntry m) async {
    if (_busyId != null) return;
    final sure = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('忘记这条记忆？'),
        content: const Text('记忆册里会隐藏它；原始条目仍保留在备份里，不会直接删掉。'),
        actions: [
          TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              child: const Text('算了')),
          FilledButton(
              onPressed: () => Navigator.pop(ctx, true),
              child: const Text('忘记')),
        ],
      ),
    );
    if (sure != true || !mounted) return;
    setState(() => _busyId = m.id);
    final r = await bridgeFishMemoryAction(m.id, 'forget');
    if (!mounted) return;
    setState(() => _busyId = null);
    final ok = r != null && r['ok'] == true;
    final said = ok ? '已从记忆册忘记' : '没忘成：${r?['error'] ?? '没连上主程序'}';
    if (ok) {
      AppToast.show(context, said);
    } else {
      AppToast.error(context, said);
    }
    if (ok) _reload();
  }

  @override
  Widget build(BuildContext context) {
    return FutureBuilder<FishSnapshot>(
      future: _future,
      builder: (ctx, snap) {
        // ★ 阶段一（2026-11-29 切页不闪）：缓存命中 → 首帧直接出内容，别先画骨架。
        if (snap.connectionState != ConnectionState.done) {
          final seed = FishWorld.firstFrame;
          if (seed != null) return _content(context, seed);
          return _memorySkeleton(context);
        }
        final data = snap.data ?? FishSnapshot.empty();
        if (snap.hasError || !data.ok) {
          return _emptyPage(context, snap.error?.toString() ?? '还没读到鱼的记忆。');
        }
        return _content(context, data);
      },
    );
  }

  Widget _content(BuildContext context, FishSnapshot data) {
    return Padding(
      padding: const EdgeInsets.fromLTRB(18, 16, 18, 16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          _header(context, data),
          const SizedBox(height: 12),
          Expanded(
              child: _tab == 0
                  ? _memoryTab(context, data)
                  : (_tab == 1
                      ? _knowledgeTab(context, data)
                      : (_tab == 2
                          ? _ledgerTab(context, data)
                          : const FishPersonRecords()))),
        ],
      ),
    );
  }

  Widget _header(BuildContext context, FishSnapshot data) {
    final scheme = Theme.of(context).colorScheme;
    final memories = data.memory.memories.where((m) => m.domain != 'ledger').toList();
    final core = memories.where((m) => m.kind == 'profile' || m.category == 'stable_profile').length;
    final week = _weekCount(memories);
    final pending = memories.where((m) => m.status == 'pending').length;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        // ★ 2026-11-28：页头已渲染「鱼的记忆」（RoutePage → FishPageHeader），
        //   这里原来又画一个同字号大标题 = 同屏两个「鱼的记忆」。删掉自绘大标题；
        //   面包屑也只留「鱼的世界」，别让页面名再出现一次。
        Text('鱼的世界',
            style: TextStyle(fontSize: WhaleTokens.fsCaption, color: scheme.onSurfaceVariant)),
        const SizedBox(height: 8),
        Row(children: [
          _dateButton(context),
          const SizedBox(width: 5),
          _pill(context, '记忆册'),
          const SizedBox(width: 10),
          Text('她记得的事，不是笔记',
              style: TextStyle(fontSize: WhaleTokens.fsSmall, color: scheme.onSurfaceVariant)),
          const Spacer(),
          _tabButton(context, '记忆册', 0),
          const SizedBox(width: 4),
          _tabButton(context, '知识库', 1),
          const SizedBox(width: 4),
          _tabButton(context, '工作账', 2),
          const SizedBox(width: 4),
          _tabButton(context, '对人的记录', 3),
          const SizedBox(width: 8),
          _dayToggle(context),
          const SizedBox(width: 8),
          _sortMenu(context),
          const SizedBox(width: 6),
          _dateButton(context),
          const SizedBox(width: 10),
          SizedBox(
            width: 210,
            height: 32,
            child: TextField(
              controller: _search,
              onChanged: (v) => setState(() => _query = v.trim()),
              style: const TextStyle(fontSize: WhaleTokens.fsSmall),
              decoration: InputDecoration(
                isDense: true,
                hintText: '搜记忆、标签…',
                hintStyle: TextStyle(fontSize: WhaleTokens.fsSmall, color: scheme.onSurfaceVariant),
                prefixIcon: Icon(Icons.search, size: WhaleTokens.iconMd, color: scheme.onSurfaceVariant),
                contentPadding: const EdgeInsets.symmetric(horizontal: 8, vertical: 8),
                border: OutlineInputBorder(borderRadius: BorderRadius.circular(WhaleTokens.rSm), borderSide: BorderSide(color: scheme.outlineVariant)),
                enabledBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(WhaleTokens.rSm), borderSide: BorderSide(color: scheme.outlineVariant)),
              ),
            ),
          ),
        ]),
        const SizedBox(height: 12),
        LayoutBuilder(builder: (_, box) {
          final columns = box.maxWidth >= 760 ? 4 : 2;
          const gap = 12.0;
          final w = (box.maxWidth - gap * (columns - 1)) / columns;
          return Wrap(spacing: gap, runSpacing: gap, children: [
            SizedBox(width: w, child: _overviewStat(context, Icons.psychology_outlined, '总记忆', memories.length.toString(), pending > 0 ? '待确认 $pending' : '条',
                // 总记忆 → 左栏切「全部记忆」+ 回记忆册 tab
                selected: _tab == 0 && _kind == 'all' && _source.isEmpty && _status.isEmpty && _query.isEmpty,
                onTap: () => setState(() { _kind = 'all'; _source = ''; _status = ''; _tab = 0; }))),
            SizedBox(width: w, child: _overviewStat(context, Icons.push_pin_outlined, '核心', core.toString(), '条',
                // 核心 → 左栏切「核心」
                selected: _tab == 0 && _kind == 'profile',
                onTap: () => setState(() { _kind = 'profile'; _source = ''; _status = ''; _tab = 0; }))),
            SizedBox(width: w, child: _overviewStat(context, Icons.history, '本周想起', week.toString(), '条',
                // 本周想起 → 左栏**新加的** thisweek 筛选（原来全站没有这个筛选项）
                selected: _tab == 0 && _status == 'thisweek',
                onTap: () => setState(() { _kind = 'all'; _source = ''; _status = 'thisweek'; _tab = 0; }))),
            SizedBox(width: w, child: _overviewStat(context, Icons.storage_outlined, '知识库', data.memory.knowledgeEntries.toString(), '条',
                // 知识库 → 切右上 tab（那是另一套内容，不在记忆筛选里）
                selected: _tab == 1,
                onTap: () => setState(() => _tab = 1))),
          ]);
        }),
      ],
    );
  }

  /// 顶部统计卡。★ 2026-11-28 v4【二、6.a】：四张都能点，点了带着条件进下一层
  /// （工单原则①：有下一层的必须能进）。卡右上给个 › 指示，别让人猜。
  ///
  /// ★ v4【二、6.b】补 [selected] 高亮：主人 2026-11-28 定
  ///   「高亮做，数字不变」—— 顶卡的价值是**全局规模**，一变就失去参照。
  ///   筛选结果数归列表头（见 _memoryBody 的「筛出 N 条」），两边各司其职：
  ///   顶卡回答「一共多少」，列表头回答「现在多少」。
  Widget _overviewStat(BuildContext context, IconData icon, String label, String value, String sub,
      {VoidCallback? onTap, bool selected = false}) {
    final scheme = Theme.of(context).colorScheme;
    final body = Container(
      constraints: const BoxConstraints(minHeight: 76),
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        // 选中＝主色淡底 + 主色描边，只表示「现在在看这个筛选」，数字仍是总数
        color: selected
            ? scheme.primaryContainer.withValues(alpha: 0.55)
            : scheme.surfaceContainerHighest.withValues(alpha: 0.55),
        borderRadius: BorderRadius.circular(WhaleTokens.rXl),
        border: selected
            ? Border.all(color: scheme.primary.withValues(alpha: 0.6), width: 1.5)
            : null,
      ),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          Icon(icon, size: WhaleTokens.iconMd, color: selected ? scheme.primary : scheme.onSurfaceVariant),
          const SizedBox(width: 6),
          Text(label,
              style: TextStyle(
                  fontSize: WhaleTokens.fsCaption,
                  color: selected ? scheme.primary : scheme.onSurfaceVariant,
                  fontWeight: selected ? FontWeight.w600 : null)),
          if (onTap != null) ...[
            const Spacer(),
            Icon(Icons.chevron_right, size: WhaleTokens.iconSm, color: scheme.onSurfaceVariant),
          ],
        ]),
        const SizedBox(height: 4),
        Text(value, style: TextStyle(fontSize: WhaleTokens.fsPage, fontWeight: FontWeight.w600, color: scheme.onSurface, fontFeatures: const [FontFeature.tabularFigures()])),
        Text(sub, style: TextStyle(fontSize: WhaleTokens.fsCaption, color: scheme.onSurfaceVariant)),
      ]),
    );
    if (onTap == null) return body;
    // 可点的包一层 AppCard（只借它的 hover 浮起，不加装饰）
    return AppCard(bare: true, padding: EdgeInsets.zero, margin: EdgeInsets.zero, onTap: onTap, child: body);
  }

  void _sortItems(List<FishMemoryEntry> items) {
    switch (_sort) {
      case 'oldest':
        items.sort((a, b) => _dateValue(a.at).compareTo(_dateValue(b.at)));
        break;
      case 'importance':
        items.sort((a, b) {
          final byImp = b.importance.compareTo(a.importance);
          if (byImp != 0) return byImp;
          return _dateValue(b.at).compareTo(_dateValue(a.at));
        });
        break;
      case 'recall':
        items.sort((a, b) {
          final byHits = b.hits.compareTo(a.hits);
          if (byHits != 0) return byHits;
          return _dateValue(b.lastUsedAt).compareTo(_dateValue(a.lastUsedAt));
        });
        break;
      case 'recent':
      default:
        items.sort((a, b) => _dateValue(b.at).compareTo(_dateValue(a.at)));
        break;
    }
  }

  int _dateValue(String raw) =>
      DateTime.tryParse(raw)?.millisecondsSinceEpoch ?? 0;

  String _timeLabel(String raw) {
    final t = DateTime.tryParse(raw)?.toLocal();
    if (t == null) return '';
    final now = DateTime.now();
    final diff = now.difference(t);
    String two(int n) => n.toString().padLeft(2, '0');
    if (diff.inMinutes < 1) return '刚刚';
    final sameDay =
        t.year == now.year && t.month == now.month && t.day == now.day;
    if (sameDay) return '今天 ${two(t.hour)}:${two(t.minute)}';
    final yesterday = now.subtract(const Duration(days: 1));
    if (t.year == yesterday.year &&
        t.month == yesterday.month &&
        t.day == yesterday.day) {
      return '昨天 ${two(t.hour)}:${two(t.minute)}';
    }
    if (t.year == now.year) {
      return '${t.month}月${t.day}日';
    }
    return '${t.year}年${t.month}月${t.day}日';
  }

  Widget _dayToggle(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    Widget one(String label, bool on, VoidCallback tap) => InkWell(
          onTap: tap,
          borderRadius: BorderRadius.circular(WhaleTokens.rSm),
          child: Container(
            padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 6),
            decoration: BoxDecoration(color: on ? scheme.primaryContainer.withValues(alpha: .45) : Colors.transparent, borderRadius: BorderRadius.circular(WhaleTokens.rSm)),
            child: Text(label, style: TextStyle(fontSize: WhaleTokens.fsCaption, color: on ? scheme.primary : scheme.onSurfaceVariant, fontWeight: on ? FontWeight.w600 : FontWeight.w400)),
          ),
        );
    return Container(
      decoration: BoxDecoration(border: Border.all(color: scheme.outlineVariant), borderRadius: BorderRadius.circular(WhaleTokens.rSm)),
      child: Row(mainAxisSize: MainAxisSize.min, children: [one('按天', _byDay, () => _setByDay(true)), one('全部', !_byDay, () => _setByDay(false))]),
    );
  }

  Widget _dateButton(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return IconButton(
      tooltip: '按日期查',
      visualDensity: VisualDensity.compact,
      icon: Icon(Icons.calendar_month_outlined, size: WhaleTokens.iconMd, color: scheme.onSurfaceVariant),
      onPressed: () => _pickDay(context),
    );
  }

  Widget _sortMenu(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return PopupMenuButton<String>(
      tooltip: '排序方式',
      initialValue: _sort,
      onSelected: (v) => setState(() => _sort = v),
      itemBuilder: (_) => const [
        PopupMenuItem(value: 'recent', child: Text('最近发生')),
        PopupMenuItem(value: 'importance', child: Text('最重要')),
        PopupMenuItem(value: 'recall', child: Text('最近想起')),
      ],
      child: Container(
        height: 32,
        padding: const EdgeInsets.symmetric(horizontal: 9),
        decoration: BoxDecoration(
          color: scheme.surface,
          borderRadius: BorderRadius.circular(WhaleTokens.rSm),
          border: Border.all(color: scheme.outlineVariant),
        ),
        child: Row(children: [
          Icon(Icons.sort, size: WhaleTokens.iconSm, color: scheme.onSurfaceVariant),
          const SizedBox(width: 5),
          Text(_sortLabel(),
              style: TextStyle(fontSize: WhaleTokens.fsCaption, color: scheme.onSurfaceVariant)),
          const SizedBox(width: 2),
          Icon(Icons.keyboard_arrow_down,
              size: 14, color: scheme.onSurfaceVariant),
        ]),
      ),
    );
  }

  String _sortLabel() {
    switch (_sort) {
      case 'importance':
        return '最重要';
      case 'recall':
        return '最近想起';
      case 'oldest':
        return '最早发生';
      default:
        return '最近发生';
    }
  }

  Widget _ledgerTab(BuildContext context, FishSnapshot data) {
    final scheme = Theme.of(context).colorScheme;
    final rows = data.memory.memories.where((m) => m.domain == 'ledger').toList();
    if (rows.isEmpty) {
      return Center(
        child: Text('工作账还没有归属数据。\n分堆确认后，把公务条目迁进来。', textAlign: TextAlign.center, style: TextStyle(fontSize: WhaleTokens.fsSmall, height: 1.6, color: scheme.onSurfaceVariant)),
      );
    }
    return _cards(context, rows, _selected(rows));
  }

  Widget _memoryTab(BuildContext context, FishSnapshot data) {
    _tracesScanned = data.memory.tracesScanned;
    final all = data.memory.memories.where((m) => m.domain != 'ledger').toList();
    final items = all.where((m) {
      if (_kind != 'all') {
        if (_kind == 'profile') {
          if (!(m.kind == 'profile' || m.category == 'stable_profile')) {
            return false;
          }
        } else if (m.kind != _kind && m.category != _kind) {
          return false;
        }
      }
      if (_source.isNotEmpty) {
        final src = _source == 'note' ? (m.sourceType == 'note' || m.sourceType == 'diary') : m.sourceType == _source;
        if (!src) return false;
      }
      if (_status == 'pinned' && !m.pinned) return false;
      if (_status == 'pending' && m.status != 'pending') return false;
      if (_status == 'never' && !m.neverRecalled) return false;
      if (_status == 'faded' && !_isFaded(m)) return false;
      if (_query.isEmpty) return true;
      final hay = '${m.text} ${m.tags.join(' ')} ${m.category} ${m.kind}';
      return hay.toLowerCase().contains(_query.toLowerCase());
    }).toList();
    _sortItems(items);
    _lastAll = items;
    final selected = _selected(items);
    return CallbackShortcuts(
      bindings: {
        const SingleActivator(LogicalKeyboardKey.arrowLeft): () => _setByDay(true),
        const SingleActivator(LogicalKeyboardKey.arrowRight): () => _setByDay(false),
      },
      child: Focus(
        autofocus: false,
        child: LayoutBuilder(
      builder: (ctx, box) {
        final narrow = box.maxWidth < 860;
        if (narrow) {
          return ListView(
            children: [
              _filters(context, all),
              const SizedBox(height: 10),
              SizedBox(height: 360, child: _memoryBody(context, items, selected)),
              const SizedBox(height: 10),
              _detail(context, selected),
            ],
          );
        }
        return Row(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            SizedBox(width: 196, child: _filters(context, all)),
            const SizedBox(width: 10),
            Expanded(child: _memoryBody(context, items, selected)),
            const SizedBox(width: 10),
            SizedBox(width: 300, child: _detail(context, selected)),
          ],
        );
      },
    ),
      ),
    );
  }


  Future<void> _pickDay(BuildContext context) async {
    final all = _lastAll;
    final days = all.map((m) => m.at.length >= 10 ? m.at.substring(0, 10) : '').where((d) => d.isNotEmpty).toSet();
    final picked = await showDialog<String>(context: context, builder: (_) => _MemoryDayPicker(days: days));
    if (picked == null || !mounted) return;
    setState(() {
      _byDay = true;
      _expandedDays.add(picked);
      _highlightDay = picked;
    });
    writeLocal('fish.memory.byDay', 'day');
    Future.delayed(const Duration(milliseconds: 80), () {
      final c = _dayKeys[picked]?.currentContext;
      if (c != null) Scrollable.ensureVisible(c, duration: const Duration(milliseconds: 220), alignment: .1);
    });
    Future.delayed(const Duration(milliseconds: 1500), () { if (mounted) setState(() => _highlightDay = ''); });
  }

  List<FishMemoryEntry> _lastAll = const [];

  Widget _cards(BuildContext context, List<FishMemoryEntry> items,
      FishMemoryEntry? selected) {
    if (items.isEmpty) {
      return Center(
          child: Text(items.isEmpty && _kind == 'all' && _query.isEmpty && _source.isEmpty && _status.isEmpty ? '我还没记住什么。' : '这个筛法下没有记忆。',
              style: TextStyle(
                  fontSize: WhaleTokens.fsSmall,
                  color: Theme.of(context).colorScheme.onSurfaceVariant)));
    }
    return _HoverScroll(
      builder: (controller) => _cardsList(context, items, selected, controller),
    );
  }

  Widget _cardsList(BuildContext context, List<FishMemoryEntry> items,
      FishMemoryEntry? selected, ScrollController controller) {
    return LayoutBuilder(builder: (ctx, box) {
      final columns = box.maxWidth < 560 ? 1 : 2;
      const gap = 10.0;
      final halfWidth = columns == 1 ? box.maxWidth : (box.maxWidth - gap) / 2;
      final heights = List<double>.filled(columns, 0);
      final placed = <_PlacedMemory>[];
      for (final item in items) {
        final span = columns == 1 ? 1 : (_cardSpans[item.id] ?? 1).clamp(1, 2);
        final h = (_cardHeights[item.id] ?? 154.0).clamp(120.0, 520.0);
        if (span == 2) {
          final top = heights.reduce(math.max);
          placed.add(_PlacedMemory(item, 0, top, h, box.maxWidth, selected?.id == item.id));
          for (var i = 0; i < columns; i++) {
            heights[i] = top + h + gap;
          }
        } else {
          var col = 0;
          for (var i = 1; i < columns; i++) {
            if (heights[i] < heights[col]) col = i;
          }
          placed.add(_PlacedMemory(item, col, heights[col], h, halfWidth, selected?.id == item.id));
          heights[col] += h + gap;
        }
      }
      final total = heights.isEmpty ? 0.0 : heights.reduce(math.max) - gap;
      return SingleChildScrollView(
        controller: controller,
        physics: _resizing ? const NeverScrollableScrollPhysics() : null,
        padding: const EdgeInsets.only(right: 2),
        child: SizedBox(
          height: total < 0 ? 0 : total,
          child: Stack(children: [
            for (final p in placed)
              Positioned(
                left: p.col * (p.width + gap),
                top: p.top,
                width: p.width,
                height: p.height,
                child: _memoryCard(context, p.item, p.selected),
              ),
          ]),
        ),
      );
    });
  }

  void _resize(String id, double delta) {
    final current = _cardHeights[id] ?? 154.0;
    setState(() {
      _cardHeights[id] = (current + delta).clamp(120.0, 520.0);
    });
  }

  void _resizeSpan(String id, int delta) {
    final current = _cardSpans[id] ?? 1;
    final next = (current + delta).clamp(1, 2);
    if (next == current) return;
    setState(() => _cardSpans[id] = next);
  }

  Widget _memoryCard(BuildContext context, FishMemoryEntry m, bool selected) {
    return _MemoryCard(
      summary: _summary(m.text),
      kindLabel: _kindLabel(m.kind),
      kindColor: Theme.of(context).colorScheme.onSurfaceVariant,
      timeLabel: _timeLabel(m.at),
      tagText: m.tags.isEmpty ? _sourceLabel(m) : m.tags.take(2).join(' · '),
      pinned: m.pinned,
      hits: m.hits,
      status: _statusText(m.status),
      selected: selected,
      onTap: () => setState(() => _selectedId = m.id),
      onResize: (delta) => _resize(m.id, delta),
      onResizeWidth: (delta) => _resizeSpan(m.id, delta),
      onResizeStart: () => setState(() => _resizing = true),
      onResizeEnd: () => setState(() => _resizing = false),
    );
  }

  String _summary(String text) {
    final clean = text.replaceAll(RegExp(r'\s+'), ' ').trim();
    if (clean.isEmpty) return '（空记忆）';
    final first = clean.split(RegExp(r'[。！？!?；;]')).first.trim();
    final line = first.isEmpty ? clean : first;
    return line.length > 36 ? line.substring(0, 36) + '…' : line;
  }

  Widget _detail(BuildContext context, FishMemoryEntry? m) {
    final scheme = Theme.of(context).colorScheme;
    if (m == null) {
      return Container(
        decoration: BoxDecoration(
            color: scheme.surface,
            borderRadius: BorderRadius.circular(WhaleTokens.rLg),
            border: Border.all(color: scheme.outlineVariant)),
        child: Center(
            child: Text('点一条记忆看详情',
                style: TextStyle(
                    fontSize: WhaleTokens.fsSmall,
                    color: scheme.onSurfaceVariant))),
      );
    }
    return _HoverScroll(
      builder: (controller) => _DetailPane(
        key: ValueKey(m.id),
        item: m,
        kindLabel: _kindLabel(m.kind),
        kindColor: Theme.of(context).colorScheme.onSurfaceVariant,
        sourceLabel: _sourceLabel(m),
        controller: controller,
        busy: _busyId == m.id,
        onPending: () => _markPending(m),
        onForget: () => _forget(m),
      ),
    );
  }

  Widget _knowledgeTab(BuildContext context, FishSnapshot data) {
    return SingleChildScrollView(
      child: Column(children: [
        Align(
          alignment: Alignment.centerLeft,
          child: Text('知识库是规则、梗、称呼和外观约定；和“她经历过的记忆”分开。',
              style: TextStyle(
                  fontSize: WhaleTokens.fsSmall,
                  color: Theme.of(context).colorScheme.onSurfaceVariant)),
        ),
        const SizedBox(height: 12),
        Center(child: _KbSearchCard()),
      ]),
    );
  }

  Widget _memorySkeleton(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    Widget block(double h) => Container(
      height: h,
      decoration: BoxDecoration(
        color: scheme.surfaceContainerHighest.withValues(alpha: 0.35),
        borderRadius: BorderRadius.circular(WhaleTokens.rLg),
      ),
    );
    return SingleChildScrollView(
      key: const ValueKey('page-skeleton'),
      padding: const EdgeInsets.fromLTRB(WhaleTokens.gap, WhaleTokens.gap, WhaleTokens.gap, 104),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        block(34),
        const SizedBox(height: 12),
        Row(children: [
          for (var i = 0; i < 4; i++) ...[
            Expanded(child: block(76)),
            if (i < 3) const SizedBox(width: 12),
          ],
        ]),
        const SizedBox(height: 16),
        Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Expanded(flex: 2, child: block(420)),
          const SizedBox(width: 10),
          Expanded(flex: 3, child: block(420)),
          const SizedBox(width: 10),
          Expanded(flex: 2, child: block(420)),
        ]),
      ]),
    );
  }

  Widget _emptyPage(BuildContext context, String error) {
    return Center(
      child: Container(
        constraints: const BoxConstraints(maxWidth: 440),
        padding: const EdgeInsets.all(20),
        decoration: BoxDecoration(
            color: Theme.of(context).colorScheme.surface,
            borderRadius: BorderRadius.circular(WhaleTokens.rLg),
            border: Border.all(
                color: Theme.of(context).colorScheme.outlineVariant)),
        child: Text('还没读到鱼的记忆。\n$error',
            style: TextStyle(
                fontSize: WhaleTokens.fsBody,
                color: Theme.of(context).colorScheme.onSurfaceVariant)),
      ),
    );
  }

  Widget _tabButton(BuildContext context, String text, int index) {
    final scheme = Theme.of(context).colorScheme;
    final on = _tab == index;
    return InkWell(
      borderRadius: BorderRadius.circular(WhaleTokens.rSm),
      onTap: () => setState(() => _tab = index),
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
        decoration: BoxDecoration(
            color: on
                ? scheme.primaryContainer.withValues(alpha: .5)
                : Colors.transparent,
            borderRadius: BorderRadius.circular(WhaleTokens.rSm)),
        child: Text(text,
            style: TextStyle(
                fontSize: WhaleTokens.fsSmall,
                color: on ? scheme.primary : scheme.onSurfaceVariant,
                fontWeight: on ? FontWeight.w700 : FontWeight.w400)),
      ),
    );
  }

  Widget _pill(BuildContext context, String text) {
    final scheme = Theme.of(context).colorScheme;
    return Container(
        padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 3),
        decoration: BoxDecoration(
            color: scheme.primaryContainer.withValues(alpha: .45),
            borderRadius: BorderRadius.circular(WhaleTokens.rPill)),
        child: Text(text,
            style: TextStyle(
                fontSize: WhaleTokens.fsCaption,
                color: scheme.primary,
                fontWeight: FontWeight.w600)));
  }

  TextStyle _num(TextStyle style) =>
      style.copyWith(fontFeatures: const [FontFeature.tabularFigures()]);

  Widget _sectionLabel(BuildContext context, String text) {
    return Text(text,
        style: TextStyle(
            fontSize: WhaleTokens.fsCaption,
            letterSpacing: .08,
            color: Theme.of(context).colorScheme.onSurfaceVariant,
            fontWeight: FontWeight.w700));
  }

  FishMemoryEntry? _selected(List<FishMemoryEntry> items) {
    if (items.isEmpty) return null;
    for (final m in items) {
      if (m.id == _selectedId) return m;
    }
    return items.first;
  }

  int _weekCount(List<FishMemoryEntry> items) {
    final now = DateTime.now();
    var n = 0;
    for (final m in items) {
      final t = DateTime.tryParse(m.at);
      if (t != null && now.difference(t).inDays <= 7) n++;
    }
    return n;
  }

  String _kindLabel(String kind) {
    switch (kind) {
      case 'profile':
        return '核心';
      case 'fact':
        return '事实';
      case 'promise':
        return '约定';
      case 'preference':
        return '偏好';
      case 'insight':
        return '洞察';
      case 'event':
      default:
        return '经历';
    }
  }

  String _sourceLabel(FishMemoryEntry m) {
    switch (m.sourceType) {
      case 'chat':
        return '聊天';
      case 'note':
        return '日记 / 笔记';
      case 'manual':
        return '手动';
      case 'import':
        return '导入';
      default:
        return '旧数据 · 来源未标';
    }
  }
}

class _HoverScroll extends StatefulWidget {
  final Widget Function(ScrollController controller) builder;
  const _HoverScroll({required this.builder});

  @override
  State<_HoverScroll> createState() => _HoverScrollState();
}

class _HoverScrollState extends State<_HoverScroll> {
  final ScrollController _controller = ScrollController();
  bool _hover = false;

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return MouseRegion(
      onEnter: (_) => setState(() => _hover = true),
      onExit: (_) => setState(() => _hover = false),
      child: ScrollConfiguration(
        behavior: ScrollConfiguration.of(context).copyWith(scrollbars: false),
        child: Scrollbar(
          controller: _controller,
          thumbVisibility: _hover,
          trackVisibility: false,
          thickness: 3,
          radius: const Radius.circular(3),
          child: widget.builder(_controller),
        ),
      ),
    );
  }
}

class _ResizeGripPainter extends CustomPainter {
  final Color color;
  const _ResizeGripPainter({required this.color});

  @override
  void paint(Canvas canvas, Size size) {
    final paint = Paint()
      ..color = color.withValues(alpha: 0.45)
      ..strokeWidth = 1.2
      ..style = PaintingStyle.stroke
      ..strokeCap = StrokeCap.round;
    for (var i = 0; i < 3; i++) {
      final inset = 5.0 + i * 4;
      canvas.drawLine(
        Offset(size.width - inset, size.height - 4),
        Offset(size.width - 4, size.height - inset),
        paint,
      );
    }
  }

  @override
  bool shouldRepaint(covariant _ResizeGripPainter oldDelegate) => oldDelegate.color != color;
}

class _PlacedMemory {
  final FishMemoryEntry item;
  final int col;
  final double top;
  final double height;
  final double width;
  final bool selected;
  const _PlacedMemory(this.item, this.col, this.top, this.height, this.width, this.selected);
}

class _MemoryDayPicker extends StatefulWidget {
  final Set<String> days;
  const _MemoryDayPicker({required this.days});

  @override
  State<_MemoryDayPicker> createState() => _MemoryDayPickerState();
}

class _MemoryDayPickerState extends State<_MemoryDayPicker> {
  late DateTime _month = DateTime.now();

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final first = DateTime(_month.year, _month.month, 1);
    final start = first.weekday % 7;
    final count = DateTime(_month.year, _month.month + 1, 0).day;
    final cells = <Widget>[];
    for (var i = 0; i < start; i++) cells.add(const SizedBox.shrink());
    for (var d = 1; d <= count; d++) {
      final key = _month.year.toString().padLeft(4, '0') + '-' + _month.month.toString().padLeft(2, '0') + '-' + d.toString().padLeft(2, '0');
      final has = widget.days.contains(key);
      cells.add(InkWell(
        borderRadius: BorderRadius.circular(WhaleTokens.rSm),
        onTap: () => Navigator.pop(context, key),
        child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [
          Text(d.toString(), style: TextStyle(fontSize: WhaleTokens.fsBody, color: has ? scheme.onSurface : scheme.onSurfaceVariant)),
          Container(width: 4, height: 4, decoration: BoxDecoration(color: has ? scheme.primary : Colors.transparent, shape: BoxShape.circle)),
        ]),
      ));
    }
    return AlertDialog(
      title: Row(children: [
        IconButton(onPressed: () => setState(() => _month = DateTime(_month.year, _month.month - 1, 1)), icon: const Icon(Icons.chevron_left, size: WhaleTokens.iconMd)),
        Expanded(child: Text(_month.year.toString() + ' 年 ' + _month.month.toString() + ' 月', textAlign: TextAlign.center, style: const TextStyle(fontSize: WhaleTokens.fsSub))),
        IconButton(onPressed: () => setState(() => _month = DateTime(_month.year, _month.month + 1, 1)), icon: const Icon(Icons.chevron_right, size: WhaleTokens.iconMd)),
      ]),
      content: SizedBox(width: 320, child: GridView.count(crossAxisCount: 7, shrinkWrap: true, physics: const NeverScrollableScrollPhysics(), children: cells)),
    );
  }
}
