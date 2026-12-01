part of 'setup_checklist.dart';

// 从 setup_checklist.dart 析出（平台页收口 2026-11-28 瘦身）：
// 步骤数据结构 + 步骤行渲染 + 收起态那一行。
//
// 纯机械搬运 —— 只动位置，不改逻辑。
// 为什么拆：主文件加了「三态 + × + 恢复入口」后 19.9KB → 23.8KB，超了 20KB 那条钩子线。
// 用 part 不用 import：这些私有件要用 State 的私有字段（_err / _busy / _toggleCollapsed…），
// import 跨文件看不见。

enum _StepState { done, active, todo, error }

class _Step {
  final String title;
  final String desc;
  final _StepState state;
  final String actionLabel;
  final Future<void> Function()? action;
  final String? error;
  const _Step({required this.title, required this.desc, required this.state, required this.actionLabel, this.action, this.error});
}

extension _SetupGuideRender on _FishSetupChecklistState {
  /// 收起态：只占一行（工单判据 2 要求卡片本体 ≤40px）。
  ///
  /// 外层 Padding 承担「和下面卡片之间那 12px」，内层才是卡片本体 ——
  /// 这样量高度时量的是卡片，不会被外边距算进去。
  Widget _collapsedBar(BuildContext context, ColorScheme scheme, int doneCount) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 12),
      child: Container(
        key: const ValueKey('setup-guide-collapsed'),
        // ★ 2026-11-29 复核：上下 4 → 3。算高要把 **border 的 2px** 也算进去：
        //   32(× 的点击区) + 3 + 3(上下内边距) + 2(上下边框) = **40**，刚好压线。
        //   （原来 24(箭头) + 4 + 4 + 2 = 34。）
        padding: const EdgeInsets.fromLTRB(14, 3, 8, 3),
        decoration: BoxDecoration(
          color: scheme.surface,
          borderRadius: BorderRadius.circular(WhaleTokens.rMd),
          border: Border.all(color: scheme.outlineVariant),
        ),
        child: Row(children: [
          Icon(Icons.rocket_launch_outlined, size: WhaleTokens.iconSm, color: scheme.primary),
          const SizedBox(width: 8),
          Expanded(
            child: Text('开始使用鱼的世界 · $doneCount/${_steps.length}',
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(fontSize: WhaleTokens.fsBody, color: scheme.onSurface)),
          ),
          InkWell(
            onTap: () => _toggleCollapsed(false),
            borderRadius: BorderRadius.circular(WhaleTokens.rSm),
            child: Padding(
              padding: const EdgeInsets.all(4),
              child: Icon(Icons.expand_more, size: WhaleTokens.iconMd, color: scheme.onSurfaceVariant),
            ),
          ),
          // ★ P2：收起态也要能「永久关闭」——原来只有展开箭头，想关得先展开，多一步。
          //   行尾补一个 ×，复用同一个 _hidePermanently；行高不变（同一行内并排，不叠高）。
          //   ★ 不用 IconButton：它默认 48×48，会把这一行顶过 40px 那条线。
          //   ★ 2026-11-29 复核：内边距 4 → 8，点击区 24×24 → **32×32**，
          //     卡高 = 4(容器上) + 32 + 4(容器下) = 40，正好压在「≤40」线上（原来 34）。
          FishTooltip(
            message: '不再显示（设置页可以恢复）',
            child: InkWell(
              onTap: _hidePermanently,
              borderRadius: BorderRadius.circular(WhaleTokens.rSm),
              child: Padding(
                padding: const EdgeInsets.all(8),
                child: Icon(Icons.close, size: WhaleTokens.iconMd, color: scheme.onSurfaceVariant),
              ),
            ),
          ),
        ]),
      ),
    );
  }

  Widget _row(BuildContext context, int i, _Step s) {
    final scheme = Theme.of(context).colorScheme;
    final err = _err[i];
    final okMsg = _okMsg[i];
    final liveState = err != null ? _StepState.error : s.state;
    final (Color tone, Widget icon) = switch (liveState) {
      _StepState.done => (WhaleTokens.successFor(scheme.brightness), Icon(Icons.check_circle, size: WhaleTokens.iconMd, color: WhaleTokens.successFor(scheme.brightness))),
      _StepState.error => (scheme.error, Icon(Icons.error_outline, size: WhaleTokens.iconMd, color: scheme.error)),
      _StepState.active => (scheme.primary, Icon(Icons.play_circle_outline, size: WhaleTokens.iconMd, color: scheme.primary)),
      _StepState.todo => (scheme.onSurfaceVariant, Icon(Icons.circle_outlined, size: WhaleTokens.iconMd, color: scheme.onSurfaceVariant)),
    };
    final done = s.state == _StepState.done;
    final busy = _busy.contains(i);
    final open = _openSteps.contains(i);
    final desktop = !kIsWeb;
    final docs = desktop ? const <List<String>>[] : (_FishSetupChecklistState._docs[i] ?? const []);
    return Padding(
      padding: const EdgeInsets.only(bottom: 6),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Focus(
          onKeyEvent: (n, e) {
            if (e is KeyDownEvent && (e.logicalKey == LogicalKeyboardKey.enter || e.logicalKey == LogicalKeyboardKey.space)) {
              setState(() { if (open) { _openSteps.remove(i); } else { _openSteps.add(i); } });
              return KeyEventResult.handled;
            }
            if (e is KeyDownEvent && e.logicalKey == LogicalKeyboardKey.escape && open) {
              setState(() => _openSteps.remove(i));
              return KeyEventResult.handled;
            }
            return KeyEventResult.ignored;
          },
          child: InkWell(
            borderRadius: BorderRadius.circular(WhaleTokens.rSm),
            onTap: () => setState(() { if (open) { _openSteps.remove(i); } else { _openSteps.add(i); } }),
            child: Padding(
              padding: const EdgeInsets.symmetric(vertical: 4),
              child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                SizedBox(width: 22, child: Text((i + 1).toString(), style: TextStyle(fontSize: WhaleTokens.fsBody, fontWeight: FontWeight.w600, color: tone))),
                Padding(padding: const EdgeInsets.only(top: 1), child: icon),
                const SizedBox(width: 8),
                Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(s.title, style: TextStyle(fontSize: WhaleTokens.fsLabel, fontWeight: FontWeight.w600, color: done ? scheme.onSurfaceVariant : scheme.onSurface)),
                  const SizedBox(height: 2),
                  Text(err ?? okMsg ?? s.desc, style: TextStyle(fontSize: WhaleTokens.fsSmall, color: err != null ? scheme.error : (okMsg != null ? WhaleTokens.successFor(scheme.brightness) : scheme.onSurfaceVariant))),
                ])),
                if (!desktop && i == 1 && (err ?? '').contains('先保存'))
                  TextButton(onPressed: busy ? null : _saveDraftAndTest, child: const Text('保存并测试', style: TextStyle(fontSize: WhaleTokens.fsBody))),
                if (!desktop && i == 1 && !(err ?? '').contains('先保存'))
                  TextButton(onPressed: busy ? null : _testModel, child: const Text('测试连接', style: TextStyle(fontSize: WhaleTokens.fsBody))),
                if (!done && s.action != null)
                  FilledButton.tonal(
                    style: FilledButton.styleFrom(visualDensity: VisualDensity.compact, padding: const EdgeInsets.symmetric(horizontal: 12)),
                    onPressed: busy ? null : () async { await s.action!(); },
                    child: Text(busy ? '处理中…' : s.actionLabel, style: const TextStyle(fontSize: WhaleTokens.fsBody)),
                  ),
                const SizedBox(width: 2),
                Icon(open ? Icons.expand_less : Icons.expand_more, size: WhaleTokens.iconMd, color: scheme.onSurfaceVariant),
              ]),
            ),
          ),
        ),
        if (open)
          Padding(
            padding: const EdgeInsets.fromLTRB(38, 2, 4, 6),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              if (err != null) Row(children: [
                Expanded(child: Text('错误：' + err, style: TextStyle(fontSize: WhaleTokens.fsSmall, color: scheme.error))),
                if (s.action != null) TextButton(onPressed: busy ? null : () async { await s.action!(); }, child: const Text('重试')),
              ]),
              for (final block in docs)
                Padding(
                  padding: const EdgeInsets.only(bottom: 4),
                  child: Text.rich(TextSpan(children: [
                    TextSpan(text: block[0] + '：', style: TextStyle(fontSize: WhaleTokens.fsSmall, fontWeight: FontWeight.w600, color: scheme.onSurface)),
                    TextSpan(text: block[1], style: TextStyle(fontSize: WhaleTokens.fsSmall, height: 1.5, color: scheme.onSurfaceVariant)),
                  ])),
                ),
            ]),
          ),
      ]),
    );
  }
}