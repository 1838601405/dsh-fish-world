part of 'fish_memory.dart';

// 从 fish_memory.dart 析出（第 6 段 #20②，2026-11-27）：
// 记忆卡（_MemoryCard）与详情栏（_DetailPane）。

class _MemoryCard extends StatefulWidget {
  final String summary;
  final String kindLabel;
  final Color kindColor;
  final String timeLabel;
  final String tagText;
  final bool pinned;
  final int hits;
  final String status;
  final bool selected;
  final VoidCallback onTap;
  final ValueChanged<double> onResize;
  final ValueChanged<int> onResizeWidth;
  final VoidCallback onResizeStart;
  final VoidCallback onResizeEnd;

  const _MemoryCard({
    required this.summary,
    required this.kindLabel,
    required this.kindColor,
    required this.timeLabel,
    required this.tagText,
    required this.pinned,
    required this.hits,
    required this.status,
    required this.selected,
    required this.onTap,
    required this.onResize,
    required this.onResizeWidth,
    required this.onResizeStart,
    required this.onResizeEnd,
  });

  @override
  State<_MemoryCard> createState() => _MemoryCardState();
}

class _MemoryCardState extends State<_MemoryCard> {
  bool _hover = false;
  double _lastY = 0;
  double _dragDx = 0;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final lifted = _hover || widget.selected;
    // ★ 2026-11-28 v2【四、验收⑤】：hover 的视觉实现交给组件层 HoverLift
    //   （它内部就是 MouseRegion + AnimatedContainer + token 里的位移/时长）。
    //   这张卡只负责「hover 时画什么」—— 拖拽手柄渐显仍读 _hover。
    return HoverLift(
      builder: (ctx, hovered) {
        _hover = hovered;
        return GestureDetector(
        behavior: HitTestBehavior.opaque,
        onHorizontalDragStart: (_) => _dragDx = 0,
        onHorizontalDragUpdate: (d) {
          _dragDx += d.delta.dx;
          if (_dragDx.abs() < 36) return;
          widget.onResizeWidth(_dragDx > 0 ? 1 : -1);
          _dragDx = 0;
        },
        onHorizontalDragEnd: (_) => _dragDx = 0,
        onHorizontalDragCancel: () => _dragDx = 0,
        child: InkWell(
        borderRadius: BorderRadius.circular(WhaleTokens.rSm),
        onTap: widget.onTap,
        child: Container(
          padding: const EdgeInsets.fromLTRB(12, 10, 12, 9),
          decoration: bentoCardDecoration(context, hover: hovered || widget.selected, selected: widget.selected),
          child: Stack(children: [
            Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(children: [
                  Container(
                      width: 7,
                      height: 7,
                      decoration: BoxDecoration(
                          color: widget.kindColor, shape: BoxShape.circle)),
                  const SizedBox(width: 6),
                  Text(widget.kindLabel,
                      style: TextStyle(
                          fontSize: WhaleTokens.fsCaption, color: scheme.onSurfaceVariant)),
                  if (widget.pinned) ...[
                    const SizedBox(width: 4),
                    Icon(Icons.push_pin_outlined,
                        size: 12, color: scheme.primary),
                  ],
                  if (widget.status == 'pending') ...[
                    const SizedBox(width: 5),
                    Container(
                      padding:
                          const EdgeInsets.symmetric(horizontal: 4, vertical: 1),
                      decoration: BoxDecoration(
                          color: scheme.tertiaryContainer,
                          borderRadius: BorderRadius.circular(WhaleTokens.rSm)),
                      child: Text('待确认',
                          style: TextStyle(
                              fontSize: WhaleTokens.fsCaption, color: scheme.onTertiaryContainer)),
                    ),
                  ],
                  const Spacer(),
                  AnimatedSwitcher(
                    duration: const Duration(milliseconds: 120),
                    child: _hover
                        ? Text('详情 ›',
                            key: const ValueKey('detail'),
                            style: TextStyle(
                                fontSize: WhaleTokens.fsCaption,
                                color: scheme.primary,
                                fontWeight: FontWeight.w600))
                        : Text(widget.timeLabel,
                            key: const ValueKey('time'),
                            style: TextStyle(
                                fontSize: WhaleTokens.fsCaption,
                                color: scheme.onSurfaceVariant,
                                fontFeatures: const [
                                  FontFeature.tabularFigures()
                                ])),
                  ),
                ]),
                const SizedBox(height: 6),
                Expanded(
                  child: Text(
                    widget.summary,
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(
                        fontSize: WhaleTokens.fsLabel, height: 1.55, color: scheme.onSurface),
                  ),
                ),
                const SizedBox(height: 5),
                Row(children: [
                  Expanded(
                    child: Text(widget.tagText,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                            fontSize: WhaleTokens.fsCaption, color: scheme.onSurfaceVariant)),
                  ),
                  const SizedBox(width: 6),
                  Icon(Icons.bolt_outlined,
                      size: 11,
                      color: widget.hits > 10
                          ? scheme.tertiary
                          : scheme.onSurfaceVariant),
                  const SizedBox(width: 2),
                  Text(widget.hits > 0 ? '被想起 ${widget.hits}' : '未想起',
                      style: TextStyle(
                          fontSize: WhaleTokens.fsCaption,
                          fontFeatures: const [FontFeature.tabularFigures()],
                          color: widget.hits > 10
                              ? scheme.tertiary
                              : scheme.onSurfaceVariant)),
                  const SizedBox(width: 24),
                ]),
              ],
            ),
            Positioned(
              right: 0,
              bottom: 0,
              child: IgnorePointer(
                ignoring: !_hover,
                child: AnimatedOpacity(
                  opacity: _hover ? 1 : 0,
                  duration: const Duration(milliseconds: 120),
                  child: Semantics(
                label: '拖动调整大小：左右切单列/通栏，上下改高度',
                child: MouseRegion(
                  cursor: SystemMouseCursors.resizeUpLeftDownRight,
                  child: Listener(
                    behavior: HitTestBehavior.opaque,
                    onPointerDown: (_) => _dragDx = 0,
                    onPointerUp: (_) => _dragDx = 0,
                    onPointerCancel: (_) => _dragDx = 0,
                    child: GestureDetector(
                    behavior: HitTestBehavior.opaque,
                    onVerticalDragStart: (d) {
                      _lastY = d.globalPosition.dy;
                      widget.onResizeStart();
                    },
                    onVerticalDragUpdate: (d) {
                      final dy = d.globalPosition.dy - _lastY;
                      if (dy == 0) return;
                      _lastY = d.globalPosition.dy;
                      widget.onResize(dy);
                    },
                    onVerticalDragEnd: (_) => widget.onResizeEnd(),
                    onVerticalDragCancel: () => widget.onResizeEnd(),
                    child: SizedBox(
                      width: 28,
                      height: 28,
                      child: CustomPaint(painter: _ResizeGripPainter(color: scheme.onSurfaceVariant)),
                    ),
                  ),
                  ),
                ),
              ),
              ),
              ),
            ),
          ]),
        ),
      ),
      );
      },
    );
  }
}

class _DetailPane extends StatefulWidget {
  final FishMemoryEntry item;
  final String kindLabel;
  final Color kindColor;
  final String sourceLabel;
  final ScrollController? controller;
  final bool busy;
  final VoidCallback? onPending;
  final VoidCallback? onForget;

  const _DetailPane({
    super.key,
    required this.item,
    required this.kindLabel,
    required this.kindColor,
    required this.sourceLabel,
    this.controller,
    this.busy = false,
    this.onPending,
    this.onForget,
  });

  @override
  State<_DetailPane> createState() => _DetailPaneState();
}

class _DetailPaneState extends State<_DetailPane> {
  bool _expanded = false;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final long = widget.item.text.length > 110;
    return Container(
      decoration: BoxDecoration(
          color: scheme.surface,
          borderRadius: BorderRadius.circular(WhaleTokens.rLg),
          border: Border.all(color: scheme.outlineVariant)),
      padding: const EdgeInsets.fromLTRB(16, 14, 16, 14),
      child: SingleChildScrollView(
        controller: widget.controller,
        child:
            Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Row(children: [
            Text('记忆详情',
                style: TextStyle(
                    fontSize: WhaleTokens.fsCaption,
                    letterSpacing: .08,
                    fontWeight: FontWeight.w700,
                    color: scheme.onSurfaceVariant)),
            const Spacer(),
            Icon(Icons.lock_outline, size: WhaleTokens.iconSm, color: scheme.onSurfaceVariant),
          ]),
          const SizedBox(height: 7),
          Text(widget.kindLabel,
              style: TextStyle(
                  fontSize: WhaleTokens.fsCaption,
                  color: widget.kindColor,
                  fontWeight: FontWeight.w700)),
          const SizedBox(height: 7),
          Text(widget.item.text,
              maxLines: _expanded ? null : 4,
              overflow: _expanded ? null : TextOverflow.ellipsis,
              style: TextStyle(
                  fontSize: WhaleTokens.fsSub, height: 1.8, color: scheme.onSurface)),
          if (long)
            Align(
              alignment: Alignment.centerLeft,
              child: TextButton(
                onPressed: () => setState(() => _expanded = !_expanded),
                style: TextButton.styleFrom(
                    padding: EdgeInsets.zero,
                    minimumSize: const Size(0, 26),
                    tapTargetSize: MaterialTapTargetSize.shrinkWrap),
                child: Text(_expanded ? '收起' : '展开全文',
                    style: TextStyle(fontSize: WhaleTokens.fsCaption, color: scheme.primary)),
              ),
            ),
          if (widget.item.tags.isNotEmpty) ...[
            const SizedBox(height: 8),
            Wrap(spacing: 5, runSpacing: 5, children: [
              for (final t in widget.item.tags)
                Container(
                    padding:
                        const EdgeInsets.symmetric(horizontal: 6, vertical: 3),
                    decoration: BoxDecoration(
                        color: scheme.surface // ★ 2026-11-29 UI 收口：外层卡底统一 scheme.surface
                            .withValues(alpha: .55),
                        borderRadius: BorderRadius.circular(WhaleTokens.rSm)),
                    child: Text(t,
                        style: TextStyle(
                            fontSize: WhaleTokens.fsCaption, color: scheme.onSurfaceVariant))),
            ]),
          ],
          const SizedBox(height: 14),
          Divider(color: scheme.outlineVariant, height: 1),
          const SizedBox(height: 13),
          Text('来源与属性',
              style: TextStyle(
                  fontSize: WhaleTokens.fsCaption,
                  letterSpacing: .08,
                  fontWeight: FontWeight.w700,
                  color: scheme.onSurfaceVariant)),
          const SizedBox(height: 8),
          _row(context, '来源', widget.sourceLabel),
          _row(context, '写入', shortFishTime(widget.item.at)),
          _row(context, '上次想起', widget.item.neverRecalled || widget.item.lastUsedAt.isEmpty ? '从未' : shortFishTime(widget.item.lastUsedAt)),
          _row(context, '上次确认', shortFishTime(widget.item.lastConfirmedAt)),
          _row(context, '状态', _statusText(widget.item.status)),
          const SizedBox(height: 15),
          Row(children: [
            Expanded(
              child: OutlinedButton.icon(
                onPressed: widget.busy ? null : widget.onPending,
                icon: widget.busy
                    ? const SizedBox(
                        width: 12,
                        height: 12,
                        child: CircularProgressIndicator(strokeWidth: 1.5))
                    : const Icon(Icons.flag_outlined, size: WhaleTokens.iconSm),
                label: const Text('标记待确认', style: TextStyle(fontSize: WhaleTokens.fsCaption)),
                style: OutlinedButton.styleFrom(
                  minimumSize: const Size(0, 30),
                  padding: const EdgeInsets.symmetric(horizontal: 8),
                  visualDensity: VisualDensity.compact,
                  side: BorderSide(color: scheme.outlineVariant),
                ),
              ),
            ),
            const SizedBox(width: 7),
            Expanded(
              child: TextButton.icon(
                onPressed: widget.busy ? null : widget.onForget,
                icon: const Icon(Icons.delete_outline, size: WhaleTokens.iconSm),
                label: const Text('忘记', style: TextStyle(fontSize: WhaleTokens.fsCaption)),
                style: TextButton.styleFrom(
                  foregroundColor: scheme.error,
                  minimumSize: const Size(0, 30),
                  padding: const EdgeInsets.symmetric(horizontal: 8),
                  visualDensity: VisualDensity.compact,
                ),
              ),
            ),
          ]),
          const SizedBox(height: 11),
          Row(children: [
            Icon(Icons.chat_bubble_outline,
                size: 12, color: scheme.onSurfaceVariant),
            const SizedBox(width: 5),
            Expanded(
                child: Text('正文只读；想纠正她，直接在对话里说',
                    style: TextStyle(
                        fontSize: WhaleTokens.fsCaption, color: scheme.onSurfaceVariant))),
          ]),
        ]),
      ),
    );
  }

  Widget _row(BuildContext context, String label, String value) {
    final scheme = Theme.of(context).colorScheme;
    return Padding(
      padding: const EdgeInsets.only(bottom: 7),
      child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
        SizedBox(
            width: 60,
            child: Text(label,
                style:
                    TextStyle(fontSize: WhaleTokens.fsCaption, color: scheme.onSurfaceVariant))),
        Expanded(
            child: Text(value.isEmpty ? '—' : value,
                style: TextStyle(
                    fontSize: WhaleTokens.fsCaption,
                    color: scheme.onSurface,
                    fontFeatures: const [FontFeature.tabularFigures()]))),
      ]),
    );
  }
}

