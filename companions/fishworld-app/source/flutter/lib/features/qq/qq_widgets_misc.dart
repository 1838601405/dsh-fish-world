part of 'fish_qq.dart';

// 从 fish_qq.dart 析出（第 6 段 #20②）：按钮与提示


class _SoftError extends StatelessWidget {
  final String text;
  final bool padded;
  const _SoftError({required this.text, this.padded = false});
  @override
  Widget build(BuildContext context) {
    if (text.isEmpty) return const SizedBox.shrink();
    final child = Text(text, style: TextStyle(fontSize: WhaleTokens.fsSmall, color: _error));
    return padded
        ? Padding(
            padding: const EdgeInsets.fromLTRB(20, 0, 20, 8), child: child)
        : child;
  }
}


class _LogLine extends StatelessWidget {
  final Map raw;
  const _LogLine({required this.raw});
  @override
  Widget build(BuildContext context) {
    final dir = (raw['dir'] ?? 'sys').toString();
    final text = (raw['text'] ?? '').toString();
    return Padding(
      padding: const EdgeInsets.only(bottom: 6),
      child: Row(children: [
        Icon(
            dir == 'in'
                ? Icons.south_west
                : (dir == 'out' ? Icons.north_east : Icons.info_outline),
            size: 12,
            color: _muted),
        const SizedBox(width: 6),
        Expanded(
            child: Text(text,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(fontSize: WhaleTokens.fsBody, color: _text))),
      ]),
    );
  }
}


class _PrimaryButton extends StatelessWidget {
  final String label;
  final VoidCallback? onTap;
  const _PrimaryButton({required this.label, this.onTap});
  @override
  Widget build(BuildContext context) => FilledButton(
        onPressed: onTap,
        style: FilledButton.styleFrom(
          backgroundColor: _text,
          foregroundColor: _onPrimary,
          elevation: 0,
          padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 12),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(WhaleTokens.rSm)),
        ),
        child: Text(label,
            style: const TextStyle(fontSize: WhaleTokens.fsBody, fontWeight: FontWeight.w600)),
      );
}


class _GhostButton extends StatelessWidget {
  final String label;
  final VoidCallback? onTap;
  const _GhostButton({required this.label, this.onTap});
  @override
  Widget build(BuildContext context) {
    // ★ 2026-11-23：禁用时把文字压暗 —— 原来只禁了手势，主人看不出「点不了」。
    //   Text 自带 style 时不跟 TextButton 的 foregroundColor，所以颜色要落在 Text 上。
    final dim = onTap == null ? _muted.withValues(alpha: 0.35) : null;
    return TextButton(
        onPressed: onTap,
        style: TextButton.styleFrom(
          foregroundColor: _muted,
          disabledForegroundColor: dim,
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(WhaleTokens.rSm)),
        ),
        child: Text(label, style: TextStyle(fontSize: WhaleTokens.fsBody, color: dim)),
      );
  }
}

// ⭐ 2026-11-20（主人要求 A）：桥超窗未投的消息卡。
//
// 为什么单独一张卡而不是塞进状态卡里：
//   这是「主人以为没回」的根因，性质比普通状态行重 —— 它需要**动作**（补投），
//   而状态卡是只读的。混在一起会让补投按钮看着像个开关。


class _TargetSessionRow extends StatelessWidget {
  final String value;
  final String uuid;
  final ValueChanged<String> onCopy;
  const _TargetSessionRow(
      {required this.value, required this.uuid, required this.onCopy});

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 16),
      child: Row(children: [
        SizedBox(
            width: 120,
            child: Text('目标会话', style: TextStyle(fontSize: WhaleTokens.fsBody, color: _muted))),
        Expanded(
          child: FishTooltip(
            message: uuid.isEmpty ? '未设置目标会话' : uuid,
            child: Text(value,
                maxLines: 1,
                softWrap: false,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(fontSize: WhaleTokens.fsLabel, color: _text)),
          ),
        ),
        const SizedBox(width: 8),
        InkWell(
          borderRadius: BorderRadius.circular(WhaleTokens.rSm),
          onTap: () => onCopy(uuid.isEmpty ? value : uuid),
          child: Padding(
            padding: EdgeInsets.all(5),
            child: Icon(Icons.copy, size: WhaleTokens.iconMd, color: _muted),
          ),
        ),
      ]),
    );
  }
}


class _PreviewBanner extends StatelessWidget {
  @override
  Widget build(BuildContext context) {
    return Container(
      margin: const EdgeInsets.only(bottom: 12),
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
      decoration: BoxDecoration(
        color: _card,
        borderRadius: BorderRadius.circular(WhaleTokens.rSm),
        border: Border.all(color: _line),
      ),
      child: Row(children: [
        Icon(Icons.info_outline, size: WhaleTokens.iconSm, color: _muted),
        const SizedBox(width: 7),
        Expanded(
            child: Text('当前是本地预览，协议端 / 桥功能不可用。要看真实状态请打开 DSH 桌面端。',
                style: TextStyle(fontSize: WhaleTokens.fsBody, color: _muted))),
      ]),
    );
  }
}


/// 页签（T6 · 2026-12-01）：**文字 tab + 下划线**，不再是胶囊。
///
/// 为什么：原来平台（大胶囊）和页签（小胶囊）两行同款 → 权重一样、层级看不出，
/// 纵向还多占约 80px。现在平台保持小胶囊、页签改成文字 tab，两者并到同一行。
class _FishTabs extends StatelessWidget {
  final List<String> labels;
  final int value;
  final ValueChanged<int> onChanged;
  const _FishTabs({required this.labels, required this.value, required this.onChanged});

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Wrap(spacing: 18, runSpacing: 4, children: [
      for (var i = 0; i < labels.length; i++)
        InkWell(
          borderRadius: BorderRadius.circular(WhaleTokens.rSm),
          onTap: () => onChanged(i),
          child: Padding(
            padding: const EdgeInsets.only(bottom: 4, top: 6),
            child: Column(mainAxisSize: MainAxisSize.min, children: [
              Text(labels[i],
                  style: TextStyle(
                      fontSize: WhaleTokens.fsBody,
                      fontWeight: i == value ? FontWeight.w600 : FontWeight.w400,
                      color: i == value ? scheme.primary : scheme.onSurfaceVariant)),
              const SizedBox(height: 4),
              Container(
                height: 2,
                width: 18,
                color: i == value ? scheme.primary : Colors.transparent,
              ),
            ]),
          ),
        ),
    ]);
  }
}

/// 连体分段控件（一级/二级共用）。
///
/// ★ 2026-11-28 工单【四】：原来五个独立小方块（AppPill 一个个摆，各带边框），
///   选中态只有一个蓝底 —— 看起来像五个互不相干的按钮，读不出「互斥选项」。
///   现在是一整条：外框一个（一个长条、内部竖线切分），选中段填充主色。
///   一级用大号（主切换），二级用小号（当前平台内部）。
class _FishSegmented extends StatelessWidget {
  final List<String> labels;
  final int value;
  final ValueChanged<int> onChanged;
  final bool large;
  const _FishSegmented({
    required this.labels,
    required this.value,
    required this.onChanged,
    this.large = false,
  });

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final h = large ? 38.0 : 28.0;
    final fs = large ? WhaleTokens.fsSub : WhaleTokens.fsBody;
    final padH = large ? 20.0 : 14.0;
    return Container(
      padding: const EdgeInsets.all(2),
      decoration: BoxDecoration(
        color: scheme.onSurface.withValues(alpha: 0.04),
        borderRadius: BorderRadius.circular(WhaleTokens.rSm),
        border: Border.all(color: scheme.outlineVariant),
      ),
      child: Row(mainAxisSize: MainAxisSize.min, children: [
        for (var i = 0; i < labels.length; i++) ...[
          if (i > 0)
            Container(
              width: 1,
              height: h - 12,
              color: scheme.outlineVariant.withValues(alpha: 0.7),
            ),
          InkWell(
            borderRadius: BorderRadius.circular(WhaleTokens.rSm - 2),
            onTap: () => onChanged(i),
            child: AnimatedContainer(
              duration: WhaleTokens.hoverDuration,
              height: h,
              padding: EdgeInsets.symmetric(horizontal: padH),
              alignment: Alignment.center,
              decoration: BoxDecoration(
                color: value == i ? scheme.primary : Colors.transparent,
                borderRadius: BorderRadius.circular(WhaleTokens.rSm - 2),
              ),
              child: Text(
                labels[i],
                style: TextStyle(
                  fontSize: fs,
                  fontWeight: value == i ? FontWeight.w600 : FontWeight.w400,
                  color: value == i ? scheme.onPrimary : scheme.onSurfaceVariant,
                ),
              ),
            ),
          ),
        ],
      ]),
    );
  }
}
