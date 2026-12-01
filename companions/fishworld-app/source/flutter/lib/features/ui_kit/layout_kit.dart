import 'package:flutter/material.dart';

import '../../theme/whale_tokens.dart';
import '../../ui/card_kit.dart' show AppCard;
import 'ui_kit.dart';

// 平台页布局件（2026-11-29 工单）：KPI 行 / 行卡 / 组标题。
//
// ★ 为什么单独一个文件：`ui_kit.dart` 已经 14KB，加进来会破 20KB 那条钩子线
//   （实测被提交钩子拦下）。这里只放「信息怎么排」的三个件，页面继续从
//   `ui_kit.dart` 拿开关/按钮/tooltip 那些。
//
// ★ 参考图（magpie 的资源库、用量两页）只借**结构**：
//   概览条（KPI 行）→ 组标题 + 组操作 → 行卡。配色/圆角/描边/字体全部走 WhaleTokens，
//   不另起一套外观（主人的规矩：外观只有一套）。
// ★ 字号只用三档，不引第四档：主数值 FishKpiCard.valueSize(20) / 正文 fsLabel(13) /
//   注释 fsSmall(11)、fsCaption(10)。（magpie 契约里也是「三档，禁止第四档」。）

/// KPI 卡：小标签 + 大数字 + 副行说明（一行四张之一）。
///
/// 2026-11-29 体检：整页最大的字是 16，`fsPage`/`fsHero` 用量为 0 —— 没有视觉落点。
/// 这四张卡就是那一档大字的唯一落点（别在别的行再放大字号）。
class FishKpiCard extends StatelessWidget {
  final String label;
  final String value;

  /// 副行说明（可空）。单行省略 —— 四张卡的正文基线要一致。
  final String? sub;

  /// 数字颜色（比如「未登录」用 warning）。默认 primary。
  final Color? tone;

  /// 卡内 KPI（如设置数据卡里的四张）：自动降成 inset，避免「卡中卡」。
  final bool nested;

  /// 显式指定层级（默认按 nested 推导）。
  final FishCardLevel? level;

  /// 数字字号：整页唯一的大字号档。
  static const double valueSize = WhaleTokens.fsPage;

  /// 标签行固定高度：四张卡标签字数不同时，数字仍必须落在同一条基线上。
  static const double labelHeight = 16;

  const FishKpiCard({super.key, required this.label, required this.value, this.sub, this.tone, this.nested = false, this.level});

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return FishUiCard(
      // ★ 2026-11-30：KPI 读数卡**不浮**（主人拍板）—— 它是读数，不是入口。
      //   卡内的 KPI（nested）再降成 inset：外层 outer 里套 outer 就是「卡中卡」，两层一起浮更难看。
      level: level ?? (nested ? FishCardLevel.inset : FishCardLevel.outer),
      lift: false,
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
        SizedBox(
          height: labelHeight,
          child: Align(
            alignment: Alignment.centerLeft,
            child: Text(label,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(fontSize: WhaleTokens.fsSmall, color: scheme.onSurfaceVariant)),
          ),
        ),
        const SizedBox(height: 4),
        Text(value,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: TextStyle(
              fontSize: valueSize,
              height: 1.15,
              fontWeight: FontWeight.w700,
              color: tone ?? scheme.primary,
              fontFeatures: const [FontFeature.tabularFigures()],
            )),
        if (sub != null && sub!.isNotEmpty) ...[
          const SizedBox(height: 2),
          Text(sub!,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(fontSize: WhaleTokens.fsSmall, color: scheme.onSurfaceVariant)),
        ],
      ]),
    );
  }
}

/// KPI 行：一行四张等宽；窄了自动 2×2（不挤成一条）。
class FishKpiRow extends StatelessWidget {
  final List<FishKpiCard> cards;

  /// 每个二级首屏都要有这一行。
  static const int columns = 4;

  /// 这一行嵌在**别的卡里**（如设置数据卡）：四张 KPI 自动降成 inset，不浮。
  final bool nested;

  const FishKpiRow({super.key, required this.cards, this.nested = false});

  @override
  Widget build(BuildContext context) {
    return LayoutBuilder(builder: (_, box) {
      const gap = WhaleTokens.gap;
      final cols = box.maxWidth < 640 ? 2 : columns;
      final w = (box.maxWidth - gap * (cols - 1)) / cols;
      return Wrap(
        spacing: gap,
        runSpacing: gap,
        children: [
          for (final c in cards)
            SizedBox(width: w, child: nested ? FishKpiCard(label: c.label, value: c.value, sub: c.sub, tone: c.tone, nested: true) : c),
        ],
      );
    });
  }
}

/// 组标题 + 右侧组操作。
///
/// ★ 为什么要有它：原来每段的动作散在正文里（「测试连接」「保存」「从 QQ 选择」…），
///   段与段的边界只能靠留白猜。现在一行说清「这一段是什么 + 能对它做什么」。
/// ★ 只有一个组时**也照画组头**（magpie #3122 的教训：单组时省掉组头，页面会退化成
///   一坨没有分组的平铺列表）。所以本组件没有「单组就裸列表」的分支。
class FishSection extends StatelessWidget {
  final String title;

  /// 右侧组操作（文字按钮 / 开关 / 计数）。右对齐到内容右沿。
  final List<Widget> actions;

  /// 标题右侧的一句说明（可空，排在 actions 左边）。
  final String? note;

  final Widget child;

  const FishSection({super.key, required this.title, this.actions = const [], this.note, required this.child});

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      SizedBox(
        height: 28,
        child: Row(children: [
          Text(title,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(fontSize: WhaleTokens.fsBody, fontWeight: FontWeight.w600, color: scheme.onSurface)),
          const SizedBox(width: 8),
          if (note != null && note!.isNotEmpty)
            Expanded(
              child: Text(note!,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(fontSize: WhaleTokens.fsSmall, color: scheme.onSurfaceVariant)),
            )
          else
            const Spacer(),
          for (final a in actions) ...[const SizedBox(width: 8), a],
        ]),
      ),
      const SizedBox(height: 8),
      child,
    ]);
  }
}

/// 组内两行之间的细分隔线。
/// ★ 为什么要有：参照 orca 的 settings 改动（「组标题各自一张卡、**行间细线**，
///   替掉『一张大卡、组头看起来像行』」）。我们的行卡浮在画布上，只靠 hover 底色分不清边界。
/// ★ 为什么不用 `Divider`/`border`：本仓踩过「真 border 占 1px 盒位把并排文字列挤偏 3.8px」
///   （docs/企业简洁风-重新设计与验收.md §92-94）。这里用 **高度 1 的容器**，不占盒位。
class FishRowDivider extends StatelessWidget {
  const FishRowDivider({super.key});

  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.symmetric(horizontal: 12),
        child: Container(
          height: 1,
          color: Theme.of(context).colorScheme.outlineVariant.withValues(alpha: .5),
        ),
      );
}

/// 行卡：图标 + 标题 + 一行说明 + 右端操作。
///
/// ★ 高度统一（[height]）：同段几行的底线必须齐。
/// ★ 只有**真的可点**（[onTap] 非空）才给 hover + 手型；纯展示行不给，
///   否则又是「假可点」。
/// ★ hover 状态机**不在本文件实现** —— 交给 `AppCard(hoverState: true, lift: false)`：
///   行卡只换底色、不位移（notion-style：hover 禁位移），但状态还是那一处管。
class FishRowCard extends StatelessWidget {
  final IconData? icon;
  final String title;
  final String? desc;

  /// 右端操作：文字按钮 / 开关 / 值。
  final Widget? trailing;

  /// 非空 = 这一行可点。
  final VoidCallback? onTap;

  /// 行高（统一值；长说明单行省略，不换行撑高）。
  static const double height = 54;

  /// 行内上下内边距（行高 = 内容 + 2×该值）。
  static const double _padV = 8;

  const FishRowCard({super.key, this.icon, required this.title, this.desc, this.trailing, this.onTap});

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final clickable = onTap != null;
    final row = ConstrainedBox(
      constraints: const BoxConstraints(minHeight: height - _padV * 2),
      child: Row(children: [
        if (icon != null) ...[
          Icon(icon, size: WhaleTokens.iconMd, color: clickable ? scheme.primary : scheme.onSurfaceVariant),
          const SizedBox(width: 10),
        ],
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
            Text(title,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(fontSize: WhaleTokens.fsLabel, fontWeight: FontWeight.w600, color: scheme.onSurface)),
            if (desc != null && desc!.isNotEmpty)
              Text(desc!,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(fontSize: WhaleTokens.fsSmall, color: scheme.onSurfaceVariant)),
          ]),
        ),
        if (trailing != null) ...[const SizedBox(width: 10), trailing!],
      ]),
    );
    return Semantics(
      button: clickable,
      label: desc == null || desc!.isEmpty ? title : '$title，$desc',
      child: Focus(
        canRequestFocus: clickable,
        // ★ 键盘可达（外部调研：GestureDetector 没有键盘路径，TalkBack/VoiceOver 也不会当按钮）。
        //   这里补 Enter/Space 激活 —— 与 ui_kit 的 FishKeys 同一套判据，不另定键位。
        onKeyEvent: clickable
            ? (node, e) {
                if (FishKeys.isActivate(e)) {
                  onTap!();
                  return KeyEventResult.handled;
                }
                return KeyEventResult.ignored;
              }
            : null,
        child: AppCard(
          onTap: onTap,
          // 行不位移（位移是「卡片浮起」那一层语义），但要把原始 hover 透给装饰层
          lift: false,
          hoverState: true,
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: _padV),
          decorationBuilder: (ctx, hovered) => BoxDecoration(
            color: hovered ? Theme.of(ctx).colorScheme.onSurface.withValues(alpha: .04) : Colors.transparent,
            borderRadius: BorderRadius.circular(WhaleTokens.rMd),
          ),
          child: row,
        ),
      ),
    );
  }
}
