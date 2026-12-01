part of 'fish_qq.dart';

// 从 fish_qq.dart 析出（第 6 段 #20②）：卡片骨架

class _BigCard extends StatelessWidget {
  final Widget child;
  const _BigCard({required this.child});
  @override
  Widget build(BuildContext context) => FishUiCard(
        // ★ 2026-11-29 UI 收口 A3：平台页自建壳收编 —— 装饰/圆角/描边/底色统一由 FishUiCard 提供
        padding: const EdgeInsets.all(24),
        child: child,
      );
}


class _CardHead extends StatelessWidget {
  final String title;
  final bool running;
  final bool? statusOk;
  final String runningLabel;
  final VoidCallback? onRefresh;
  final VoidCallback? onToggle;
  const _CardHead(
      {required this.title,
      required this.running,
      this.statusOk,
      required this.runningLabel,
      this.onRefresh,
      this.onToggle});
  @override
  Widget build(BuildContext context) {
    final ok = statusOk ?? running;
    final color = ok ? _positive : (running ? _error : _line);
    return Row(children: [
      Text(title,
          style: TextStyle(
              fontSize: WhaleTokens.fsTitle, fontWeight: FontWeight.w600, color: _text)),
      if (runningLabel.isNotEmpty) ...[
        const SizedBox(width: 8),
        Container(
          width: 7,
          height: 7,
          decoration: BoxDecoration(
            color: color,
            shape: BoxShape.circle,
            boxShadow: ok
                ? [
                    BoxShadow(
                        color: _positive.withValues(alpha: 0.45), blurRadius: 6)
                  ]
                : null,
          ),
        ),
        const SizedBox(width: 6),
        Text(runningLabel,
            style: TextStyle(
                fontSize: WhaleTokens.fsBody,
                color: ok ? _positive : (running ? _error : _muted))),
      ],
      const Spacer(),
      if (onToggle != null)
        _GhostButton(label: running ? '停止接收' : '开始接收', onTap: onToggle),
      if (onRefresh != null)
        IconButton(
            onPressed: onRefresh,
            icon: Icon(Icons.refresh, size: WhaleTokens.iconMd, color: _muted)),
    ]);
  }
}


class _Section extends StatefulWidget {
  final String title;
  final String storageKey;
  final String anchor;
  final bool initiallyExpanded;
  final List<Widget> children;
  const _Section(
      {required this.title,
      this.storageKey = '',
      this.anchor = '',
      this.initiallyExpanded = false,
      required this.children});

  @override
  State<_Section> createState() => _SectionState();
}


class _SectionState extends State<_Section> {
  late bool _open = _readOpen();

  bool _readOpen() {
    if (widget.storageKey.isEmpty) return widget.initiallyExpanded;
    final raw = UiStore.get('fw.section.' + widget.storageKey);
    if (raw == '1') return true;
    if (raw == '0') return false;
    return widget.initiallyExpanded;
  }

  void _toggle() {
    setState(() => _open = !_open);
    if (widget.storageKey.isNotEmpty) {
      UiStore.set('fw.section.' + widget.storageKey, _open ? '1' : '0');
    }
  }

  @override
  Widget build(BuildContext context) {
    final body = Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        InkWell(
          borderRadius: BorderRadius.circular(WhaleTokens.rSm),
          onTap: _toggle,
          child: Padding(
            padding: const EdgeInsets.symmetric(vertical: 8),
            child: Row(children: [
              Text(widget.title,
                  style: TextStyle(
                      fontSize: WhaleTokens.fsBody,
                      fontWeight: FontWeight.w600,
                      color: _muted,
                      letterSpacing: 0.2)),
              const Spacer(),
              AnimatedRotation(
                turns: _open ? 0.5 : 0,
                duration: const Duration(milliseconds: 160),
                child: Icon(Icons.keyboard_arrow_down, size: WhaleTokens.iconMd, color: _muted),
              ),
            ]),
          ),
        ),
        AnimatedSize(
          duration: const Duration(milliseconds: 180),
          curve: Curves.easeOut,
          alignment: Alignment.topCenter,
          child: _open
              ? Padding(
                  padding: const EdgeInsets.only(top: 18),
                  child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: widget.children),
                )
              : const SizedBox(width: double.infinity),
        ),
      ],
    );
    if (widget.anchor.isEmpty) return body;
    return FishAnchor(anchor: widget.anchor, child: body);
  }
}
