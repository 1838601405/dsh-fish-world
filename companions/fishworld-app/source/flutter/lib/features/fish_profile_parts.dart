part of 'fish_profile.dart';

// 从 fish_profile.dart 析出（第 6 段 #20②，2026-11-27）：
// 可编辑的一行（label + 内联编辑 + 图标）。纯机械搬运。

class _EditableLine extends StatefulWidget {
  final String label;
  final String value;
  final bool enabled;
  final ValueChanged<String> onSave;
  const _EditableLine({required this.label, required this.value, required this.enabled, required this.onSave});
  @override
  State<_EditableLine> createState() => _EditableLineState();
}

class _EditableLineState extends State<_EditableLine> {
  bool _editing = false;
  bool _committing = false;
  late final TextEditingController _ctl = TextEditingController(text: widget.value);
  @override
  void didUpdateWidget(covariant _EditableLine old) { super.didUpdateWidget(old); if (!_editing && widget.value != _ctl.text) _ctl.text = widget.value; }
  @override
  void dispose() { _ctl.dispose(); super.dispose(); }
  void _commit() {
    if (!_editing || _committing) return;
    _committing = true;
    setState(() => _editing = false);
    final v = _ctl.text.trim();
    if (v.isNotEmpty && v != widget.value) widget.onSave(v);
    _committing = false;
  }
  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 6),
      child: Row(children: [
        SizedBox(width: 88, child: Text(widget.label, style: TextStyle(fontSize: WhaleTokens.fsBody, color: scheme.onSurfaceVariant))),
        Expanded(
          child: _editing
              ? Focus(
                  onFocusChange: (f) { if (!f) _commit(); },
                  child: CallbackShortcuts(
                    bindings: {const SingleActivator(LogicalKeyboardKey.escape): () { setState(() { _ctl.text = widget.value; _editing = false; }); }},
                    child: Focus(autofocus: true, child: TextField(controller: _ctl, onSubmitted: (_) => _commit(), style: const TextStyle(fontSize: WhaleTokens.fsLabel), decoration: const InputDecoration(isDense: true, border: OutlineInputBorder(), contentPadding: EdgeInsets.symmetric(horizontal: 8, vertical: 6)))),
                  ),
                )
              : InkWell(
                  onTap: widget.enabled ? () => setState(() => _editing = true) : null,
                  child: Row(children: [
                    Text(widget.value.isEmpty ? '—' : widget.value, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: WhaleTokens.fsLabel, color: scheme.onSurface)),
                    if (widget.enabled) Padding(padding: const EdgeInsets.only(left: 6), child: Icon(Icons.edit_outlined, size: WhaleTokens.iconSm, color: scheme.onSurfaceVariant)),
                  ]),
                ),
        ),
      ]),
    );
  }
}

// 测试钩子：只渲染主人绑定卡，不跑整页（整页首帧会拉真实 IO）。
List<Widget> buildOwnerBindingCardsForTest({
  required bool desktop,
  required String ownerQQ,
  required bool binding,
  required String boundQQ,
  required String boundAt,
  required bool failed,
  String failMsg = '本机配置写不进',
  String replyMode = 'api',
}) {
  return [
    Builder(builder: (context) {
      final scheme = Theme.of(context).colorScheme;
      final ctl = TextEditingController(text: ownerQQ);
      final ok = WhaleTokens.successFor(scheme.brightness);
      final neutral = scheme.onSurfaceVariant;
      final bound = boundQQ.isNotEmpty;
      // ★ 2026-11-29 UI 收口 A3：主人绑定卡原来自己写 Container + 装饰 ⇒ 收编进 FishUiCard
      return FishUiCard(
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [
            Text('主人绑定', style: TextStyle(fontSize: WhaleTokens.fsLabel, fontWeight: FontWeight.w600, color: scheme.onSurface)),
            const Spacer(),
            Text(boundAt.isEmpty ? '' : '上次保存 ' + boundAt, style: TextStyle(fontSize: WhaleTokens.fsCaption, color: scheme.onSurfaceVariant)),
          ]),
          const SizedBox(height: 10),
          if (!bound) ...[
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
              decoration: BoxDecoration(
                  color: neutral.withValues(alpha: .07),
                  borderRadius: BorderRadius.circular(WhaleTokens.rSm)),
              child: Row(children: [
                Icon(Icons.info_outline, size: WhaleTokens.iconMd, color: neutral),
                const SizedBox(width: 6),
                Expanded(
                    child: Text(
                        desktop ? '主人 QQ 用你真实的号。' : '主人 QQ + 会话都要对；绑错等于鱼认错人。',
                        style: TextStyle(fontSize: WhaleTokens.fsSmall, color: neutral))),
              ]),
            ),
            const SizedBox(height: 10),
          ],
          Row(crossAxisAlignment: CrossAxisAlignment.center, children: [
            SizedBox(width: 88, child: Text('主人 QQ', style: TextStyle(fontSize: WhaleTokens.fsBody, color: scheme.onSurfaceVariant))),
            SizedBox(
                width: 200,
                child: TextField(
                    controller: ctl,
                    enabled: !binding,
                    decoration: const InputDecoration(isDense: true, border: OutlineInputBorder(), contentPadding: EdgeInsets.symmetric(horizontal: 8, vertical: 6)),
                    style: const TextStyle(fontSize: WhaleTokens.fsLabel))),
            const SizedBox(width: 8),
            FilledButton(
              onPressed: binding ? null : () {},
              style: FilledButton.styleFrom(padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8), shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(WhaleTokens.rSm))),
              child: binding
                  ? const Row(mainAxisAlignment: MainAxisAlignment.center, children: [
                      SizedBox(width: 12, height: 12, child: CircularProgressIndicator(strokeWidth: 1.6)),
                      SizedBox(width: 6),
                      Text('保存中…', style: TextStyle(fontSize: WhaleTokens.fsBody)),
                    ])
                  : const Text('保存', maxLines: 1, softWrap: false),
            ),
          ]),
          if (bound) ...[
            const SizedBox(height: 8),
            Row(children: [
              Icon(Icons.check_circle_outline, size: WhaleTokens.iconSm, color: ok),
              const SizedBox(width: 6),
              Expanded(
                child: Text(
                    '已绑定 · ' +
                        boundQQ +
                        (boundAt.isEmpty ? '' : ' · ' + boundAt) +
                        ' · ' +
                        (replyMode == 'api' ? 'API 直回' : '投会话'),
                    style: TextStyle(fontSize: WhaleTokens.fsBody, color: ok)),
              ),
            ]),
          ],
          if (failed) ...[
            const SizedBox(height: 8),
            Row(children: [
              Icon(Icons.error_outline, size: WhaleTokens.iconSm, color: scheme.error),
              const SizedBox(width: 6),
              Text('保存失败：' + failMsg, style: TextStyle(fontSize: WhaleTokens.fsBody, color: scheme.error)),
              const SizedBox(width: 12),
              TextButton(onPressed: () {}, child: const Text('重试')),
            ]),
          ],
        ]),
      );
    }),
  ];
}
