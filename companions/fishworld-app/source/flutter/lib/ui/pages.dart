import 'package:flutter/material.dart';
import '../data/ui_store.dart';
import '../data/notes_source.dart';
import 'fish_nav.dart';
import 'package:flutter/services.dart';
import 'sidebar.dart';
import '../core/theme_controller.dart';
import '../theme/whale_tokens.dart';
import 'fish_tooltip.dart';
import 'card_kit.dart';
import 'notes_canvas.dart';
import '../core/feedback.dart';
import '../features/fish_pages.dart';
import '../features/ui_kit/ui_kit.dart';
import '../features/ui_kit/layout_kit.dart';
import '../data/fish_data.dart';
import '../features/ui_kit/setup_checklist.dart';
import '../features/ui_kit/protocol_wizard.dart';
import '../data/model_store.dart';
import '../data/local_store.dart';
import '../data/ui_state_sync.dart';
import '../data/whale_data.dart';
import '../core/version.dart';

part 'settings_page_part.dart';

part 'notes_page_view_part.dart';
part 'notes_page_ops_part.dart';

/// 每个导航项对应的一页。
class RouteMeta {
  final String label;
  final IconData icon;
  final String hint;
  const RouteMeta(this.label, this.icon, this.hint);
}

const Map<NavRoute, RouteMeta> routeMeta = {
  NavRoute.chat: RouteMeta('对话', Icons.chat_bubble_outline, '这里会是和她的对话'),
  NavRoute.notes: RouteMeta('鱼的笔记', Icons.note_alt_outlined, '鱼自己整理的知识与笔记'),
  NavRoute.overview: RouteMeta('总览', Icons.space_dashboard_outlined, '鱼的世界总览'),
  NavRoute.diary: RouteMeta('鱼的日记', Icons.book_outlined, '她写下的日记'),
  NavRoute.wish: RouteMeta('鱼的请求', Icons.star_outline, '鱼主动提出的事'),
  // ★ 2026-12-01 鱼的工单：她自己的记事本（要办的事 / 怎么算办完 / 从哪来的）
  NavRoute.gongdan: RouteMeta('鱼的工单', Icons.assignment_outlined, '她自己的记事本'),
  NavRoute.growth: RouteMeta('鱼的成长', Icons.trending_up_outlined, '她形成理解的过程'),
  NavRoute.memory:
      RouteMeta('鱼的记忆', Icons.psychology_outlined, '记忆册 / 知识库 / 时间档案'),
  NavRoute.status: RouteMeta('鱼的状态', Icons.favorite_outline, '最新记忆摘要'),
  NavRoute.collections:
      RouteMeta('鱼的收藏', Icons.collections_bookmark_outlined, '图片收藏与链接收藏'),
  NavRoute.profile: RouteMeta('鱼的设定', Icons.badge_outlined, '名字 / 人设卡 / 存储位置'),
  NavRoute.platforms: RouteMeta('鱼与世界', Icons.public_outlined, '本轮只接 QQ'),
  NavRoute.qq: RouteMeta('鱼与世界', Icons.public_outlined, '本轮只接 QQ'),
  NavRoute.gallery:
      RouteMeta('鱼的收藏', Icons.collections_bookmark_outlined, '图片收藏'),
  NavRoute.links:
      RouteMeta('鱼的收藏', Icons.collections_bookmark_outlined, '链接收藏'),
  NavRoute.settings: RouteMeta('设置', Icons.settings_outlined, '这里会是设置项'),
  NavRoute.about: RouteMeta('关于', Icons.info_outline, '这里会是版本与说明'),
};

/// 页面外壳：顶栏（可选汉堡）+ 内容区（限宽 960，本体也是窄内容区）。
class RoutePage extends StatelessWidget {
  final NavRoute route;
  final Widget? leading;
  const RoutePage({super.key, required this.route, this.leading});

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final meta = routeMeta[route]!;
    // ★ 2026-11-28 平台页收口【B】：页头与内容**包在同一个宽度约束里**。
    //
    // 原来页头直接放 Column 顶部（贴 pageGutter），内容另用 Align+ConstrainedBox 限宽
    // ⇒ 内容和页头各算各的左沿。平台页更糟：它在内容里又自己 Center+限宽 1100，
    // 1500 窗实测页头图标 x≈256、第一张卡 x≈320，差 64px。
    //
    // 现在只有一个 Align+ConstrainedBox，页头和内容共用它 ⇒ 左沿天然相等（判据 5）。
    return Align(
      alignment: Alignment.topCenter,
      child: ConstrainedBox(
        constraints: BoxConstraints(maxWidth: contentWidthFor(route)),
        child: SizedBox(
          width: double.infinity,
          child: Column(children: [
            FishPageHeader(icon: meta.icon, leading: leading, title: meta.label),
            Expanded(child: _bodyFor(context, meta, scheme, route)),
          ]),
        ),
      ),
    );
  }

  /// 每个路由的内容列宽上限（唯一真源）。
  ///
  /// ★ 平台页的 1100 从 `fish_qq.dart` 挪到这里：页面自己限宽 = 又一处会和页头错位的地方。
  ///   改完各页宽度：settings/about 960 · platforms 1100 · 其余 1680。
  static double contentWidthFor(NavRoute route) {
    if (route == NavRoute.settings || route == NavRoute.about) return 960;
    if (route == NavRoute.platforms) return 1100;
    return 1680;
  }

  Widget _bodyFor(BuildContext context, RouteMeta meta, ColorScheme scheme,
      NavRoute route) {
    if (route == NavRoute.settings) return const SettingsBody();
    if (route == NavRoute.notes) return const NotesPage();
    if (route == NavRoute.about) return const AboutPage();
    // 鱼的世界九页统一走 fish/ 下的出口（总览 / 日记 / 请求 / 成长 / 记忆 /
    // 状态 / 收藏 / 设定 / 鱼与世界）；其余路由落到下面的旧页面或空态。
    final fishPage = fishPageFor(route);
    if (fishPage != null) return fishPage;
    return _Empty(icon: meta.icon, title: meta.hint, hint: '这个页面还没接入数据');
  }
}

/// 面板：本体里所有内容都装在这种带标题的卡片里。
class _Panel extends StatelessWidget {
  final String? title;
  final String? subtitle;
  final List<Widget> children;
  const _Panel({this.title, this.subtitle, required this.children});

  @override
  Widget build(BuildContext context) {
    // ★ 2026-11-29 UI 收口 A3：设置/关于的自建 _Panel 收编 —— 壳交给 FishUiCard，
    //   这里只保留「标题 + 副标 + 子项」这层语义（原来自己写 Material Card + 内边距 + 标题行）。
    return Padding(
      padding: const EdgeInsets.only(bottom: 12),
      child: FishUiCard(
        title: title,
        note: subtitle,
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: children),
      ),
    );
  }
}

class _RowTile extends StatelessWidget {
  final IconData icon;
  final String label;
  const _RowTile({required this.icon, required this.label});

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return InkWell(
      onTap: null,
      borderRadius: BorderRadius.circular(WhaleTokens.rMd),
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 9, horizontal: 2),
        child: Row(children: [
          Icon(icon, size: WhaleTokens.iconMd, color: scheme.onSurfaceVariant),
          const SizedBox(width: 10),
          Expanded(
            child: Text(label,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(
                    fontSize: WhaleTokens.fsBody, color: scheme.onSurface)),
          ),
        ]),
      ),
    );
  }
}

class _Empty extends StatelessWidget {
  final IconData icon;
  final String title;
  final String? hint;
  const _Empty({required this.icon, required this.title, this.hint});

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(24),
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          Icon(icon,
              size: 40, color: scheme.onSurfaceVariant.withValues(alpha: 0.55)),
          const SizedBox(height: 12),
          Text(title,
              textAlign: TextAlign.center,
              style: TextStyle(
                  fontSize: WhaleTokens.fsBody,
                  color: scheme.onSurfaceVariant)),
          if (hint != null) ...[
            const SizedBox(height: 6),
            Text(hint!,
                textAlign: TextAlign.center,
                style: TextStyle(
                    fontSize: WhaleTokens.fsSmall,
                    color: scheme.onSurfaceVariant.withValues(alpha: 0.7))),
          ],
        ]),
      ),
    );
  }
}

class _NotesBanner extends StatelessWidget {
  final String text;
  const _NotesBanner({required this.text});
  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
      color: scheme.tertiaryContainer.withValues(alpha: 0.35),
      child: Text(text, style: TextStyle(fontSize: WhaleTokens.fsSmall, color: scheme.onSurface)),
    );
  }
}

class NotesPage extends StatefulWidget {
  /// 测试注入；正式运行时为 null，走 NotesSource。
  final List<NoteItem>? initialNotes;
  final NoteSaveFn? saveNote;
  const NotesPage({super.key, this.initialNotes, this.saveNote});
  @override
  State<NotesPage> createState() => _NotesPageState();
}

class _NotesPageState extends State<NotesPage> with NotesPageViewPart, NotesPageOpsPart {
  late Future<List<NoteItem>> _future = _loadNotes();
  String _view = _initialView();
  String? _selectedId;
  bool _notesReadOnly = false;
  String _notesNotice = '';
  List<NoteItem> _lastItems = const [];
  final TransformationController _canvasController = TransformationController();
  final Map<String, ScrollController> _scrolls = {};

  @override
  void initState() {
    super.initState();
    HardwareKeyboard.instance.addHandler(_onHardwareKey);
  }

  @override
  void dispose() {
    HardwareKeyboard.instance.removeHandler(_onHardwareKey);
    _canvasController.dispose();
    for (final c in _scrolls.values) { c.dispose(); }
    super.dispose();
  }

  bool _typing() {
    try {
      final c = FocusManager.instance.primaryFocus?.context;
      return c != null && c.findAncestorWidgetOfExactType<EditableText>() != null;
    } catch (_) { return false; }
  }

  bool _onHardwareKey(KeyEvent e) {
    if (_typing()) return false;
    if (e is! KeyDownEvent) return false;
    return _notesKey(e, _lastItems) == KeyEventResult.handled;
  }

  KeyEventResult _notesKey(KeyEvent e, List<NoteItem> items) {
    final k = e.logicalKey;
    if (items.isEmpty) return KeyEventResult.ignored;
    if (k == LogicalKeyboardKey.enter || k == LogicalKeyboardKey.space) {
      var id = _selectedId;
      if (id == null || !items.any((n) => n.id == id)) id = items.first.id;
      _openNote(context, items.firstWhere((n) => n.id == id));
      return KeyEventResult.handled;
    }
    if (k == LogicalKeyboardKey.escape) {
      if (_selectedId != null) setState(() => _selectedId = null);
      return KeyEventResult.handled;
    }
    final fwd = k == LogicalKeyboardKey.arrowRight || k == LogicalKeyboardKey.arrowDown;
    final back = k == LogicalKeyboardKey.arrowLeft || k == LogicalKeyboardKey.arrowUp;
    if (!fwd && !back) return KeyEventResult.ignored;
    final idx = items.indexWhere((n) => n.id == _selectedId);
    final next = idx < 0 ? (fwd ? 0 : items.length - 1) : (idx + (fwd ? 1 : -1)).clamp(0, items.length - 1);
    setState(() => _selectedId = items[next].id);
    return KeyEventResult.handled;
  }

  Widget _viewBody(BuildContext context, List<NoteItem> items) {
    if (_view == 'canvas') {
      return NotesCanvas(
        items: items,
        selectedId: _selectedId,
        controller: _canvasController,
        onSelect: (id) => setState(() => _selectedId = id),
        onOpen: (n) => _openNote(context, n),
        onDelete: (n) => _deleteNote(n),
        onMove: _moveNote,
      );
    }
    return LayoutBuilder(builder: (_, box) {
      if (_view == 'kanban') return _kanban(context, items);
      if (_view == 'tree') return _tree(context, items);
      if (_view == 'mindmap') return _mindmap(context, items);
      final pad = box.maxWidth >= 900 ? 16.0 : 10.0;
      final avail = box.maxWidth - pad * 2;
      final double gap = box.maxWidth >= 900 ? 12 : 8;
      final int cols = avail >= 1600 ? 6 : avail >= 1280 ? 5 : avail >= 960 ? 4 : avail >= 620 ? 2 : 1;
      final unit = (avail - gap * (cols - 1)) / cols;
      // ★ 等高行高：132（≥4 列）/ 108（≤2 列）—— 工单定的两档，行内所有卡同高
      final double noteH = cols >= 4 ? 132 : (cols == 2 ? 108 : 96);
      // hero 占 2×2：高度跟着行高走（两行 + 间距），保证「2 行」在视觉上成立
      final double heroH = noteH * 2 + gap;
      final scheme = Theme.of(context).colorScheme;
      // ★ 2026-11-30 笔记等高网格（主人：默认视图排得乱、行高不齐、标题沉底、大片空洞）：
      //   原来走 Wrap 流式，每行高度随内容浮动；卡片里还用了 Spacer 把标题顶到底部。
      //   现在：① 每张卡固定 noteH（行内等高）② 标题**置顶**、最多两行省略 ③ hero 仍占 2×2。
      return SingleChildScrollView(
        key: const PageStorageKey('notes-scroll-bento'),
        padding: EdgeInsets.all(pad),
        child: CardFlow(boardId: 'notes', items: [
          CardCell(
            id: 'hero',
            width: unit * 2 + gap,
            height: heroH,
            child: BentoPanel(
              title: '鱼的笔记',
              note: '她整理了 ' + items.length.toString() + ' 条',
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Icon(Icons.auto_stories_outlined, size: WhaleTokens.iconLg, color: scheme.primary),
                const Spacer(),
                Text('卡片流式排列，滚动查看全部。', maxLines: 3, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: WhaleTokens.fsSmall, height: 1.5, color: scheme.onSurfaceVariant)),
              ]),
            ),
          ),
          for (var i = 0; i < items.length; i++)
            CardCell(
              id: 'n' + i.toString(),
              width: unit,
              height: noteH,
              child: Card(child: InkWell(
                borderRadius: BorderRadius.circular(WhaleTokens.rLg),
                onTap: () => _openNote(context, items[i]),
                child: Padding(padding: const EdgeInsets.fromLTRB(14, 14, 14, 12), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  // ★ 标题置顶（原来是 Spacer + 标题，标题被顶到底部）
                  Text(items[i].title, maxLines: 2, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: WhaleTokens.fsBody, color: scheme.onSurface)),
                ])),
              )),
            ),
        ]),
      );
    });
  }

  Future<void> _moveNote(NoteItem n, double x, double y) async {
    final r = await NotesSource.save(id: n.id, title: n.title, body: n.body, folder: n.folder, x: x, y: y);
    if (r != null && r['ok'] == true) _reloadNotes();
  }

  void _reloadNotes() {
    setState(() {
      _future = _loadNotes();
    });
  }

  Future<List<NoteItem>> _loadNotes() async {
    // 插件有数据就用插件；否则读打包快照 / 本地文件（桌面版）。
    if (widget.initialNotes != null) return widget.initialNotes!;
    final got = await NotesSource.load();
    _notesReadOnly = got.readOnly;
    _notesNotice = got.notice;
    return [for (final e in got.items) NoteItem.fromJson(_noteMap(e))];
  }

  Map<String, dynamic> _noteMap(Map e) {
    final m = Map<String, dynamic>.from(e);
    m['mtime'] = (m['mtime'] ?? m['updatedAt'] ?? '').toString();
    return m;
  }

  Future<void> _deleteNote(NoteItem n) async {
    if (_notesReadOnly) {
      AppToast.show(context, _notesNotice);
      return;
    }
    final ok = await showDialog<bool>(context: context, builder: (ctx) => AlertDialog(
      title: const Text('删除笔记'),
      content: Text('删掉「' + n.title + '」？不可撤销。', style: const TextStyle(fontSize: WhaleTokens.fsLabel)),
      actions: [TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('取消')), FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('删除'))],
    ));
    if (ok != true || !mounted) return;
    final r = await NotesSource.remove(n.id);
    if (!mounted) return;
    if (r != null && r['ok'] == true) {
      _reloadNotes();
    } else {
      AppToast.error(context, '删除失败：' + (r == null ? '没连上主程序' : (r['error'] ?? '未知错误').toString()));
    }
  }

  /// '2026-11-04 06:02' → '11-04'。统计卡窄，塞不下完整日期（原来会被截成「2026-1…」）。
  static String _shortDay(String mtime) {
    if (mtime.isEmpty) return '—';
    final d = mtime.split(' ').first;
    return d.length >= 10 ? d.substring(5) : d;
  }

  static String _initialView() {
    try {
      final v = readLocal('wg_notes_view');
      if (v == 'kanban' || v == 'canvas' || v == 'tree' || v == 'mindmap') {
        return v!;
      }
    } catch (_) {}
    // 2026-11-15：默认进「便当视图」。无限画布按每条笔记存的 x/y 摆位（旧窗口坐标），
    // 5 条笔记散在左上、右半屏全空，看起来像布局坏了；画布改为手动选择。
    return 'bento';
  }

  void _setView(String v) {
    setState(() => _view = v);
    try {
      writeLocal('wg_notes_view', v);
    } catch (_) {}
  }

  @override
  Widget build(BuildContext context) {
    return FutureBuilder<List<NoteItem>>(
      future: _future,
      builder: (ctx, snap) {
        if (snap.connectionState != ConnectionState.done) {
          return const Center(child: CircularProgressIndicator());
        }
        if (snap.hasError) {
          return _Empty(
              icon: Icons.error_outline, title: '读取失败', hint: '${snap.error}');
        }
        final items = snap.data ?? const <NoteItem>[];
        if (items.isEmpty) {
          return _Empty(icon: Icons.note_alt_outlined, title: _notesNotice.isEmpty ? '本地还没有笔记数据' : _notesNotice);
        }
        _lastItems = items;
        return Focus(
          autofocus: true,
          onKeyEvent: (node, e) => _notesKey(e, items),
          child: Column(children: [
            if (_notesNotice.isNotEmpty) _NotesBanner(text: _notesNotice),
            _topBar(context, items),
            Expanded(child: _viewBody(context, items)),
          ]),
        );
      },
    );
  }

  Widget _topBar(BuildContext context, List<NoteItem> items) {
    final scheme = Theme.of(context).colorScheme;
    var latest = '';
    for (final n in items) {
      if (n.mtime.compareTo(latest) > 0) latest = n.mtime;
    }
    Widget stat(IconData icon, String value, String label) => Container(
          margin: const EdgeInsets.only(right: 8, bottom: 6),
          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
          decoration: BoxDecoration(
            color: scheme.surface,
            borderRadius: BorderRadius.circular(WhaleTokens.rMd),
            border: Border.all(color: scheme.outlineVariant),
          ),
          child: Row(mainAxisSize: MainAxisSize.min, children: [
            Icon(icon, size: WhaleTokens.iconMd, color: scheme.primary),
            const SizedBox(width: 8),
            Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(value,
                      maxLines: 1,
                      style: TextStyle(
                          fontSize: WhaleTokens.fsSub,
                          fontWeight: FontWeight.w700,
                          color: scheme.onSurface)),
                  Text(label,
                      style: TextStyle(
                          fontSize: WhaleTokens.fsCaption,
                          color: scheme.onSurfaceVariant)),
                ]),
          ]),
        );
    return Padding(
      padding: const EdgeInsets.fromLTRB(12, 10, 12, 0),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        // 2026-11-15：条带按内容收，不再 stretch 撑满整行（原先一屏宽的框里只躺两张小卡）。
        Align(
          alignment: Alignment.centerLeft,
          child: Container(
            padding: const EdgeInsets.fromLTRB(8, 8, 8, 2),
            decoration: BoxDecoration(
              color: scheme.surfaceContainerLow,
              borderRadius: BorderRadius.circular(WhaleTokens.rLg),
              border: Border.all(color: scheme.outlineVariant),
            ),
            child: Wrap(children: [
              stat(Icons.auto_stories_outlined, items.length.toString(), '她整理的'),
              // 只显示 MM-DD：原来把 10 位完整日期塞进卡里，必被截成「2026-1…」。
              stat(Icons.schedule_outlined, _shortDay(latest), '最近更新'),
              if (_selectedId != null && items.any((n) => n.id == _selectedId))
                Padding(
                  padding: const EdgeInsets.only(left: 8),
                  child: Chip(
                    visualDensity: VisualDensity.compact,
                    label: Text('已选：' + items.firstWhere((n) => n.id == _selectedId).title, style: TextStyle(fontSize: WhaleTokens.fsCaption, color: Theme.of(context).colorScheme.onSurface)),
                  ),
                ),
            ]),
          ),
        ),
        const SizedBox(height: 6),
        // 底部留 10：切换器原来紧贴内容区边界，看起来压在分隔线上。
        Padding(
          padding: const EdgeInsets.only(bottom: 10),
          child: Row(children: [
          const Spacer(),
          Focus(
            onKeyEvent: (node, event) {
              final k = event.logicalKey;
              if (k != LogicalKeyboardKey.arrowLeft && k != LogicalKeyboardKey.arrowRight) return KeyEventResult.ignored;
              const views = ['canvas', 'bento', 'kanban', 'tree', 'mindmap'];
              final i = views.indexOf(_view);
              final next = (i + (k == LogicalKeyboardKey.arrowRight ? 1 : -1)) % views.length;
              _setView(views[(next + views.length) % views.length]);
              return KeyEventResult.handled;
            },
            child: SegmentedButton<String>(
            segments: const [
              ButtonSegment(
                  value: 'canvas',
                  icon: FishTooltip(
                      message: '无限画布',
                      child:
                          Icon(Icons.dashboard_customize_outlined, size: WhaleTokens.iconMd))),
              ButtonSegment(
                  value: 'bento',
                  icon: FishTooltip(
                      message: '便当视图',
                      child: Icon(Icons.grid_view_outlined, size: WhaleTokens.iconMd))),
              ButtonSegment(
                  value: 'kanban',
                  icon: FishTooltip(
                      message: '看板视图',
                      child: Icon(Icons.view_kanban_outlined, size: WhaleTokens.iconMd))),
              ButtonSegment(
                  value: 'tree',
                  icon: FishTooltip(
                      message: '目录树',
                      child: Icon(Icons.account_tree_outlined, size: WhaleTokens.iconMd))),
              ButtonSegment(
                  value: 'mindmap',
                  icon: FishTooltip(
                      message: '导图',
                      child: Icon(Icons.hub_outlined, size: WhaleTokens.iconMd))),
            ],
            selected: {_view},
            onSelectionChanged: (v) => _setView(v.first),
            style: const ButtonStyle(visualDensity: VisualDensity.compact),
          ),
          ),
          ]),
        ),
      ]),
    );
  }

}

class _NoteEdgePainter extends CustomPainter {
  final Map<String, Rect> rects;
  final List<List<String>> edges;
  final Color color;
  _NoteEdgePainter(
      {required this.rects, required this.edges, required this.color});
  @override
  void paint(Canvas canvas, Size size) {
    final p = Paint()
      ..color = color.withValues(alpha: 0.55)
      ..style = PaintingStyle.stroke
      ..strokeWidth = 1.4;
    for (final e in edges) {
      final a = rects[e[0]], b = rects[e[1]];
      if (a == null || b == null) continue;
      final p1 = a.centerRight, p2 = b.centerLeft;
      final dx = ((p2.dx - p1.dx).abs() / 2).clamp(20.0, 120.0);
      final path = Path()
        ..moveTo(p1.dx, p1.dy)
        ..cubicTo(p1.dx + dx, p1.dy, p2.dx - dx, p2.dy, p2.dx, p2.dy);
      canvas.drawPath(path, p);
    }
  }

  @override
  bool shouldRepaint(covariant _NoteEdgePainter old) =>
      old.edges != edges || old.rects != rects;
}

class AboutPage extends StatelessWidget {
  const AboutPage({super.key});

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    Widget kv(String k, String v) => Padding(
          padding: const EdgeInsets.symmetric(vertical: 6),
          child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            SizedBox(
                width: 88,
                child: Text(k,
                    style: TextStyle(
                        fontSize: WhaleTokens.fsBody,
                        color: scheme.onSurfaceVariant))),
            Expanded(
                child: Text(v,
                    style: TextStyle(
                        fontSize: WhaleTokens.fsBody,
                        color: scheme.onSurface))),
          ]),
        );
    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        _Panel(children: [
          Row(children: [
            Image.asset('assets/whale-logo.png', width: 40, height: 40),
            const SizedBox(width: 12),
            Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text('蓝鲸娘',
                  style: TextStyle(
                      fontSize: WhaleTokens.fsPage,
                      fontWeight: FontWeight.w700,
                      color: scheme.onSurface)),
              Text('DeepSeek 小鲸鱼',
                  style: TextStyle(
                      fontSize: WhaleTokens.fsSmall,
                      color: scheme.onSurfaceVariant)),
            ]),
          ]),
        ]),
        _Panel(title: '版本', children: [
          kv('应用', appVersion),
          kv('插件', pluginVersion),
        ]),
        _Panel(title: '说明', children: [
          Text('角色设计与立绘归 QQ 机器人线；这里只做客户端外壳。',
              style: TextStyle(
                  fontSize: WhaleTokens.fsBody,
                  color: scheme.onSurfaceVariant)),
        ]),
      ],
    );
  }
}
