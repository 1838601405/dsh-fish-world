part of 'pages.dart';

// 从 pages.dart 析出（第 6 段 #21，2026-11-27）：笔记页的三种视图渲染
// （导图 / 树 / 看板 + 看板卡片）。纯渲染，只读 State 的选中态与滚动控制器。
// 纯机械搬运 —— 只动位置，不改逻辑。

mixin NotesPageViewPart on State<NotesPage> {
  // 依赖核心 State（抽象声明；编译器复核）
  String? get _selectedId;
  set _selectedId(String? v);
  Map<String, ScrollController> get _scrolls;
  void _openNote(BuildContext context, NoteItem n) {}

  Widget _tree(BuildContext context, List<NoteItem> items) {
    final scheme = Theme.of(context).colorScheme;
    final Map<String, List<NoteItem>> groups = {};
    for (final n in items) {
      final k = n.folder.trim().isNotEmpty
          ? n.folder.trim()
          : (n.src == 'favorite' ? '收藏' : '未分组');
      groups.putIfAbsent(k, () => []).add(n);
    }
    final keys = groups.keys.toList()..sort((a, b) => a.compareTo(b));
    return ListView(
      key: const PageStorageKey('notes-scroll-tree'),
      padding: const EdgeInsets.fromLTRB(12, 10, 12, 20),
      children: [
        for (final k in keys)
          Container(
            margin: const EdgeInsets.only(bottom: 10),
            decoration: BoxDecoration(
              color: scheme.surfaceContainerLow,
              borderRadius: BorderRadius.circular(WhaleTokens.rLg),
              border: Border.all(color: scheme.outlineVariant),
            ),
            child: Theme(
              data:
                  Theme.of(context).copyWith(dividerColor: Colors.transparent),
              child: ExpansionTile(
                initiallyExpanded: true,
                leading: Icon(Icons.folder_outlined,
                    size: 17, color: scheme.primary),
                title: Text(k,
                    style: TextStyle(
                        fontSize: WhaleTokens.fsSmall,
                        fontWeight: FontWeight.w700,
                        color: scheme.onSurface)),
                subtitle: Text('${groups[k]!.length} 条',
                    style: TextStyle(
                        fontSize: WhaleTokens.fsCaption,
                        color: scheme.onSurfaceVariant)),
                children: [
                  for (final n in groups[k]!)
                    ListTile(
                      dense: true,
                      visualDensity: VisualDensity.compact,
                      contentPadding:
                          const EdgeInsets.only(left: 44, right: 14),
                      onTap: () => _openNote(context, n),
                      title: Text(n.title,
                          maxLines: 3,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(
                              fontSize: WhaleTokens.fsBody,
                              height: 1.45,
                              color: scheme.onSurface)),
                      subtitle: n.mtime.isEmpty
                          ? null
                          : Text(n.mtime,
                              style: TextStyle(
                                  fontSize: WhaleTokens.fsCaption,
                                  color: scheme.onSurfaceVariant)),
                    ),
                ],
              ),
            ),
          ),
      ],
    );
  }

  Widget _mindmap(BuildContext context, List<NoteItem> items) {
    final scheme = Theme.of(context).colorScheme;
    const nw = 168.0;
    const nh = 46.0;
    const pad = 30.0;
    const gap = 26.0;
    final groups = <String, List<NoteItem>>{};
    for (final n in items) {
      final k = n.folder.trim().isNotEmpty
          ? n.folder.trim()
          : (n.src == 'favorite' ? '收藏' : '未分组');
      groups.putIfAbsent(k, () => []).add(n);
    }
    final keys = groups.keys.toList()..sort();
    final rects = <String, Rect>{};
    final labels = <String, double>{};
    var totalW = 0.0;
    var cursorY = pad;
    for (final k in keys) {
      final list = groups[k]!;
      var gminX = double.infinity,
          gminY = double.infinity,
          gmaxX = -1e9,
          gmaxY = -1e9;
      for (final n in list) {
        if (n.x < gminX) gminX = n.x;
        if (n.y < gminY) gminY = n.y;
        if (n.x + nw > gmaxX) gmaxX = n.x + nw;
        if (n.y + nh > gmaxY) gmaxY = n.y + nh;
      }
      if (!gminX.isFinite) {
        gminX = 0;
        gminY = 0;
        gmaxX = 800;
        gmaxY = 600;
      }
      final gw = (gmaxX - gminX) + pad * 2;
      final gh = (gmaxY - gminY) + pad * 2;
      if (gw > totalW) totalW = gw;
      labels[k] = cursorY;
      for (final n in list) {
        rects[n.id] = Rect.fromLTWH(
            n.x - gminX + pad, cursorY + (n.y - gminY + pad), nw, nh);
      }
      cursorY += gh + gap;
    }
    final w = totalW;
    final h = cursorY;
    final sc = ((MediaQuery.sizeOf(context).width - 320) / w).clamp(0.2, 1.0);
    final ids = {for (final n in items) n.id};
    final folderOf = {for (final n in items) n.id: n.folder};
    final edges = <List<String>>[];
    for (final n in items) {
      if (n.parent.isNotEmpty &&
          ids.contains(n.parent) &&
          folderOf[n.parent] == n.folder) {
        edges.add([n.parent, n.id]);
      }
      for (final l in n.links) {
        if (ids.contains(l) && folderOf[l] == n.folder) edges.add([n.id, l]);
      }
    }
    final sr = {
      for (final e in rects.entries)
        e.key: Rect.fromLTWH(
            e.value.left * sc, e.value.top * sc, e.value.width, e.value.height)
    };
    return InteractiveViewer(
      minScale: 0.35,
      maxScale: 2.0,
      constrained: false,
      boundaryMargin: const EdgeInsets.all(120),
      child: SizedBox(
        width: w * sc,
        height: h * sc,
        child: Stack(children: [
          Positioned.fill(
              child: CustomPaint(
                  painter: _NoteEdgePainter(
                      rects: sr, edges: edges, color: scheme.outline))),
          for (final k in keys)
            Positioned(
                left: 6,
                top: labels[k]! * sc,
                child: Text(k,
                    style: TextStyle(
                        fontSize: WhaleTokens.fsSmall,
                        fontWeight: FontWeight.w700,
                        color: scheme.primary))),
          for (final n in items)
            Positioned(
              left: sr[n.id]!.left,
              top: sr[n.id]!.top,
              width: nw,
              height: nh,
              child: Material(
                color:
                    n.parent.isEmpty ? scheme.primaryContainer : scheme.surface,
                borderRadius: BorderRadius.circular(WhaleTokens.rMd),
                child: InkWell(
                  borderRadius: BorderRadius.circular(WhaleTokens.rMd),
                  onTap: () => _openNote(context, n),
                  child: Container(
                    alignment: Alignment.centerLeft,
                    padding: const EdgeInsets.symmetric(horizontal: 10),
                    decoration: BoxDecoration(
                      borderRadius: BorderRadius.circular(WhaleTokens.rMd),
                      border: Border.all(
                          color: n.parent.isEmpty
                              ? scheme.primary
                              : scheme.outlineVariant),
                    ),
                    child: Text(n.title,
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                            fontSize: WhaleTokens.fsSmall,
                            height: 1.3,
                            fontWeight: n.parent.isEmpty
                                ? FontWeight.w700
                                : FontWeight.w500,
                            color: n.parent.isEmpty
                                ? scheme.onPrimaryContainer
                                : scheme.onSurface)),
                  ),
                ),
              ),
            ),
        ]),
      ),
    );
  }

  Widget _kanban(BuildContext context, List<NoteItem> items) {
    final scheme = Theme.of(context).colorScheme;
    final Map<String, List<NoteItem>> cols = {};
    for (final n in items) {
      final key = n.folder.trim().isNotEmpty ? n.folder.trim() : (n.src == 'favorite' ? '收藏' : '未分组');
      cols.putIfAbsent(key, () => []).add(n);
    }
    final keys = cols.keys.toList()..sort((x, y) => cols[y]!.length.compareTo(cols[x]!.length));
    return SingleChildScrollView(
      key: PageStorageKey('notes-scroll-kanban'),
      padding: const EdgeInsets.all(12),
      child: SingleChildScrollView(
        scrollDirection: Axis.horizontal,
        child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          for (final k in keys)
            Container(
              width: 280,
              margin: const EdgeInsets.only(right: 12),
              padding: const EdgeInsets.all(10),
              decoration: BoxDecoration(
                color: scheme.surfaceContainerLow,
                borderRadius: BorderRadius.circular(WhaleTokens.rLg),
                border: Border.all(color: scheme.outlineVariant),
              ),
              child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                Row(children: [
                  Icon(Icons.folder_outlined, size: WhaleTokens.iconMd, color: scheme.onSurfaceVariant),
                  const SizedBox(width: 6),
                  Expanded(child: Text(k, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: WhaleTokens.fsSmall, fontWeight: FontWeight.w700, color: scheme.onSurface))),
                  Container(padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 1), decoration: BoxDecoration(color: scheme.surfaceContainerHighest, borderRadius: BorderRadius.circular(WhaleTokens.rPill)), child: Text(cols[k]!.length.toString(), style: TextStyle(fontSize: WhaleTokens.fsCaption, color: scheme.onSurfaceVariant))),
                ]),
                const SizedBox(height: 8),
                for (final n in cols[k]!) _kanbanCard(context, n),
                if (cols[k]!.isEmpty)
                  Text('这一栏还没有笔记', style: TextStyle(fontSize: WhaleTokens.fsSmall, color: scheme.onSurfaceVariant)),
              ]),
            ),
        ]),
      ),
    );
  }

  Widget _kanbanCard(BuildContext context, NoteItem n) {
    final scheme = Theme.of(context).colorScheme;
    return Container(
      margin: const EdgeInsets.only(bottom: 8),
      padding: const EdgeInsets.fromLTRB(11, 9, 11, 9),
      decoration: BoxDecoration(
        color: scheme.surface,
        borderRadius: BorderRadius.circular(WhaleTokens.rMd),
        border: Border.all(color: scheme.outlineVariant),
      ),
      child: InkWell(
        onTap: () => _openNote(context, n),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(n.title,
              maxLines: 3,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(
                  fontSize: WhaleTokens.fsBody,
                  height: 1.45,
                  color: scheme.onSurface)),
          if (n.mtime.isNotEmpty)
            Padding(
              padding: const EdgeInsets.only(top: 5),
              child: Text(n.mtime,
                  style: TextStyle(
                      fontSize: WhaleTokens.fsCaption,
                      color: scheme.onSurfaceVariant)),
            ),
        ]),
      ),
    );
  }
}
