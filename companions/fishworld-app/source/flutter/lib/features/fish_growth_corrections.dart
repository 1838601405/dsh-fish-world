// 改口记录卡（2026-11-21 主人要求「鱼的成长页完整重做」④ 区）。
//
// 为什么单独一个文件：fish_growth.dart 已经 1200+ 行，再塞一块会难读。
// 这块本身是自足的：两个 tab + 列表 + 三种次数的视觉分级。
//
// ── 设计要点（都来自主人规格）──
// · tab：想通了 / 被纠正
// · 被纠正每条两行：第一行场景（如「被夸的时候」），第二行该怎么说（引用样式）
// · 右上角「第 N 次」：1 灰 / 2 橙 / 3 橙 +「已升级为检查」
// · 第 3 次加「已进检查」小标，**用橙不用红**
// · 点条目 → 右栏检查器
import 'package:flutter/material.dart';

import '../data/fish_data.dart';
import '../ui/card_kit.dart';
import '../theme/whale_tokens.dart';

/// 改口记录卡。
class CorrectionPanel extends StatefulWidget {
  /// 全部纠正记录
  final FishCorrections corrections;

  /// 点某条时回调（打开检查器）
  final void Function(FishCorrection item)? onOpen;

  /// 初始 tab：0 = 想通了 / 1 = 被纠正（默认「被纠正」—— 那是要她改的，更该先看）
  final int initialTab;

  const CorrectionPanel({
    super.key,
    required this.corrections,
    this.onOpen,
    this.initialTab = 1,
  });

  @override
  State<CorrectionPanel> createState() => _CorrectionPanelState();
}

class _CorrectionPanelState extends State<CorrectionPanel> {
  /// 0 = 想通了（已升级为检查）/ 1 = 被纠正（未升级）
  int _tab = 1;

  @override
  void initState() {
    super.initState();
    _tab = widget.initialTab;
  }

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final c = widget.corrections;
    final promoted = c.promotedItems();
    final corrected = c.correctedItems();
    final shown = _tab == 0 ? promoted : corrected;

    return FishHoverCard(
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          Expanded(
            child: Text('改口记录',
                style: TextStyle(
                    fontSize: WhaleTokens.fsLabel,
                    fontWeight: FontWeight.w600,
                    color: scheme.onSurface)),
          ),
          _TabPill(
            label: '想通了 ' + promoted.length.toString(),
            active: _tab == 0,
            onTap: () => setState(() => _tab = 0),
          ),
          const SizedBox(width: 6),
          _TabPill(
            label: '被纠正 ' + corrected.length.toString(),
            active: _tab == 1,
            onTap: () => setState(() => _tab = 1),
          ),
        ]),
        // ★★ 2026-11-21 主人要求四·度量：
        //   「复现 ≥2 次 → 说明执行层或提示词没生效，面板标红并提示」。
        //   ★ 红只给这个（真没生效），不给普通的"被纠正"。
        if (c.recurrence.hasAlarm) ...[
          const SizedBox(height: 8),
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 6),
            decoration: BoxDecoration(
              color: scheme.error.withValues(alpha: 0.10),
              borderRadius: BorderRadius.circular(WhaleTokens.rSm),
              border: Border.all(color: scheme.error.withValues(alpha: 0.35)),
            ),
            child: Row(children: [
              Icon(Icons.error_outline, size: WhaleTokens.iconSm, color: scheme.error),
              const SizedBox(width: 5),
              Expanded(
                child: Text(
                  c.recurrence.alarmText.isEmpty
                      ? '改了但还会犯 —— 执行层可能没生效'
                      : c.recurrence.alarmText,
                  style: TextStyle(
                      fontSize: WhaleTokens.fsCaption, height: 1.35, color: scheme.error),
                ),
              ),
            ]),
          ),
        ],
        const SizedBox(height: 10),
        Expanded(
          child: shown.isEmpty
              ? _empty(scheme, _tab == 0)
              : ListView.separated(
                  padding: EdgeInsets.zero,
                  itemCount: shown.length,
                  separatorBuilder: (_, __) => const SizedBox(height: 8),
                  itemBuilder: (_, i) => _Row(
                    item: shown[i],
                    promoteAt: c.promoteAt,
                    onTap: () => widget.onOpen?.call(shown[i]),
                  ),
                ),
        ),
      ]),
    );
  }

  Widget _empty(ColorScheme scheme, bool promotedTab) {
    return Center(
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 8),
        child: Text(
          promotedTab
              ? '还没有升级成检查的。同一个场景被纠正到第 3 次，就会自动升级。'
              : '还没有纠正记录。你指出一句「该怎么说」，这里就会有。',
          textAlign: TextAlign.center,
          style: TextStyle(
              fontSize: WhaleTokens.fsSmall, height: 1.5, color: scheme.onSurfaceVariant),
        ),
      ),
    );
  }
}

/// 一条纠正记录。
class _Row extends StatefulWidget {
  final FishCorrection item;
  final int promoteAt;
  final VoidCallback onTap;
  const _Row({required this.item, required this.promoteAt, required this.onTap});

  @override
  State<_Row> createState() => _RowState();
}

class _RowState extends State<_Row> {
  bool _hover = false;

  /// 次数色：1 灰 / 2 橙 / 3+ 橙（已升级为检查也算 3+）
  ///
  /// 主人明确：**红只给加载失败**。所以这里最高只到橙。
  Color _countColor(ColorScheme scheme) {
    if (widget.item.count >= widget.promoteAt) {
      return WhaleTokens.amber; // 橙（已升级）
    }
    if (widget.item.count == 2) return WhaleTokens.amber; // 橙
    return scheme.onSurfaceVariant; // 灰
  }

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final item = widget.item;
    final promoted = item.count >= widget.promoteAt || item.promoted;

    // ★ 2026-11-28 v2【四、验收⑤】：hover 状态机交给组件层 AppCard（全站唯一实现），
    //   本卡保留自己的半透明底 + promoted 时的琥珀描边（走 decorationBuilder）。
    return AppCard(
      onTap: widget.onTap,
      padding: const EdgeInsets.fromLTRB(10, 9, 10, 9),
      decorationBuilder: (ctx, hovered) => BoxDecoration(
        color: scheme.surfaceContainerHighest.withValues(alpha: 0.35),
        borderRadius: BorderRadius.circular(WhaleTokens.rLg),
        boxShadow: hovered ? WhaleTokens.hoverShadow : null,
        border: promoted
            ? Border.all(color: WhaleTokens.amber.withValues(alpha: 0.35))
            : null,
      ),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Row(children: [
              // 第一行：场景
              Expanded(
                child: Text(
                  item.scene.isEmpty ? '（没记场景）' : item.scene,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                      fontSize: WhaleTokens.fsBody,
                      fontWeight: FontWeight.w600,
                      color: scheme.onSurface),
                ),
              ),
              // 右上角：第 N 次
              Text(item.countLabel,
                  style: TextStyle(
                      fontSize: WhaleTokens.fsCaption,
                      fontWeight: FontWeight.w600,
                      color: _countColor(scheme))),
              // 第 3 次：加「已进检查」小标（橙，不用红）
              if (promoted) ...[
                const SizedBox(width: 5),
                Container(
                  padding:
                      const EdgeInsets.symmetric(horizontal: 4, vertical: 1),
                  decoration: BoxDecoration(
                    color: WhaleTokens.amber.withValues(alpha: 0.14),
                    borderRadius: BorderRadius.circular(WhaleTokens.rSm),
                  ),
                  child: const Text('已进检查',
                      style: TextStyle(
                          fontSize: WhaleTokens.fsCaption, color: WhaleTokens.amber)),
                ),
              ],
            ]),
            const SizedBox(height: 5),
            // 第二行：该怎么说（引用样式）
            Container(
              padding: const EdgeInsets.only(left: 7),
              decoration: BoxDecoration(
                  border: Border(
                      left: BorderSide(
                          color: scheme.outlineVariant.withValues(alpha: 0.8),
                          width: 2))),
              child: Text(
                item.sayInstead.isEmpty ? '（没记该怎么说）' : item.sayInstead,
                maxLines: 2,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(
                    fontSize: WhaleTokens.fsSmall,
                    height: 1.45,
                    color: scheme.onSurfaceVariant),
              ),
            ),
          ]),
    );
  }
}

/// 小型 tab 切换（不用 Material TabBar：它的最小高度和我们的密度不搭）
class _TabPill extends StatelessWidget {
  final String label;
  final bool active;
  final VoidCallback onTap;
  const _TabPill(
      {required this.label, required this.active, required this.onTap});

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return GestureDetector(
      onTap: onTap,
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
        decoration: BoxDecoration(
          color: active
              ? scheme.primary.withValues(alpha: 0.12)
              : Colors.transparent,
          borderRadius: BorderRadius.circular(WhaleTokens.rSm),
        ),
        child: Text(label,
            style: TextStyle(
                fontSize: WhaleTokens.fsCaption,
                fontWeight: active ? FontWeight.w600 : FontWeight.w400,
                color: active ? scheme.primary : scheme.onSurfaceVariant)),
      ),
    );
  }
}
