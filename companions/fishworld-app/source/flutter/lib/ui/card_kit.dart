import 'package:flutter/material.dart';

import '../theme/whale_tokens.dart';
import '../features/ui_kit/ui_kit.dart';

/// 鱼的世界统一卡片底座与浮起效果（2026-11-27 从 bento.dart 拆出）。
///
/// ★ 这一份只做**样式**，不做布局、不做拖拽。原 bento 卡片板的拖拽手柄、
///   「整理回格子」、自由拖拽偏移全部删除（第 1 段减法）。保留的是卡片视觉：
///   底色 / 圆角 / 描边 / hover 阴影，以及成长页在用的浮起效果。

const double kCardMaxHeight = 900.0; // 一屏高减顶栏与页脚

/// 鱼的世界统一卡片底座：底色 / 圆角 / 白边 / hover 阴影。
///
/// ★ 2026-11-27 视觉收口：hover 的阴影与位移原来写死在这儿（0 8 18），
///   跟别处 6 个文件各写一套（0 4 12 / 0 6 20 …）。现在统一读 WhaleTokens。
BoxDecoration bentoCardDecoration(BuildContext context, {bool hover = false, bool selected = false}) {
  final scheme = Theme.of(context).colorScheme;
  final dark = Theme.of(context).brightness == Brightness.dark;
  return BoxDecoration(
    color: scheme.surface, // 不透明底：对比度靠 surface + 1px 边框 + 阴影，不靠半透明
    borderRadius: BorderRadius.circular(WhaleTokens.rLg),
    border: Border.all(
      // 浅色卡片对白卡需要一条看得见的边界：用 outline（#B3BDCA），
      // 不用 outlineVariant（#D7DFEA，白卡上几乎消失）。深色保持 5% 白边。
      color: selected ? scheme.primary : (dark ? Colors.white.withValues(alpha: 0.05) : scheme.outline),
      width: selected ? 1.4 : 1,
    ),
    // 静止零阴影、hover 用 token 里那一套（0 4 12）
    boxShadow: hover ? WhaleTokens.hoverShadow : WhaleTokens.restShadow,
  );
}

/// 只有「浮起」这一层（MouseRegion + 位移 + 动画），**不画任何装饰**。
///
/// ★ 2026-11-28 v2【四、验收⑤】：收口 hover 实现的最后一块。
///
/// 有些卡（记忆卡）需要：自己的装饰（bentoCardDecoration）+ 自己的 padding +
/// 内部还有拖拽逻辑，同时又要统一 hover。AppCard 直接套会打架
/// （它自带 padding/decoration，还会抢 onTap）。
/// 这个组件只做「鼠标在上面时位移 + 把状态告诉子级」，别的一概不管：
///
/// ```dart
/// HoverLift(
///   builder: (context, hovered) => AnimatedContainer(
///     padding: ...,
///     decoration: bentoCardDecoration(context, hover: hovered),
///     child: ...,
///   ),
/// )
/// ```
class HoverLift extends StatefulWidget {
  /// `(context, hovered) => child`。位移由 HoverLift 施加，内部只需用 hovered 画装饰。
  final Widget Function(BuildContext context, bool hovered) builder;
  final MouseCursor cursor;
  const HoverLift({super.key, required this.builder, this.cursor = SystemMouseCursors.click});

  @override
  State<HoverLift> createState() => _HoverLiftState();
}

class _HoverLiftState extends State<HoverLift> {
  bool _hover = false;

  @override
  Widget build(BuildContext context) {
    return MouseRegion(
      cursor: widget.cursor,
      onEnter: (_) => setState(() => _hover = true),
      onExit: (_) => setState(() => _hover = false),
      child: AnimatedContainer(
        duration: WhaleTokens.hoverDuration,
        curve: Curves.easeOut,
        transform: Matrix4.translationValues(0, _hover ? -WhaleTokens.hoverLift : 0, 0),
        child: widget.builder(context, _hover),
      ),
    );
  }
}

/// 统一的浮起卡片：视觉底座 + hover 位移/阴影，页面只关心内容。
///
/// ★ 2026-11-27 收口：本体改用 [AppCard]（全站唯一浮起实现），
///   这个类保留只为不改一堆调用方。
class FishHoverCard extends StatelessWidget {
  final Widget child;
  final EdgeInsetsGeometry padding;
  final EdgeInsetsGeometry? margin;
  final bool selected;
  final bool lift;
  const FishHoverCard({
    super.key,
    required this.child,
    this.padding = const EdgeInsets.all(16),
    this.margin,
    this.selected = false,
    this.lift = true,
  });

  @override
  Widget build(BuildContext context) => AppCard(
        padding: padding,
        margin: margin,
        selected: selected,
        lift: lift,
        child: child,
      );
}

/// 定宽定高的卡片容器（**无拖拽**）。
///
/// ★ 原 bento 版带拖拽改大小 / 自由拖拽，已随卡片板删除。这里只保留
///   尺寸 + hover 阴影，签名与原来一致，调用方（FishCard 等）不用改。
class SizedBentoCard extends StatefulWidget {
  final String id;
  final double defaultWidth;
  final double defaultHeight;
  final double minWidth;
  final double minHeight;
  final double? maxWidth;
  final double maxHeight;
  /// 保留字段以兼容旧调用方；本版不做拖拽，此值不生效。
  final bool resizable;
  /// 保留字段以兼容旧调用方；本版不做缩放，此值不生效。
  final bool scaleWithScreen;
  final Widget child;
  const SizedBentoCard({
    super.key,
    required this.id,
    required this.defaultWidth,
    required this.defaultHeight,
    required this.child,
    this.minWidth = 160,
    this.minHeight = 96,
    this.maxWidth,
    this.maxHeight = kCardMaxHeight,
    this.resizable = true,
    this.scaleWithScreen = true,
  });

  @override
  State<SizedBentoCard> createState() => _SizedBentoCardState();
}

class _SizedBentoCardState extends State<SizedBentoCard> {
  bool _hover = false;

  @override
  Widget build(BuildContext context) {
    // ★ 2026-11-28 v4【一、3.a】：defaultHeight < 0 表示「不要定高」，
    //   高度交给内容（原来的写法是无条件 SizedBox(height: defaultHeight)，
    //   传什么就是什么，内容多会被裁、内容少会留白）。
    final auto = widget.defaultHeight < 0;
    final body = Container(
      decoration: bentoCardDecoration(context, hover: _hover),
      child: widget.child,
    );
    return MouseRegion(
      onEnter: (_) => setState(() => _hover = true),
      onExit: (_) => setState(() => _hover = false),
      child: SizedBox(
        width: widget.defaultWidth,
        height: auto ? null : widget.defaultHeight,
        child: body,
      ),
    );
  }
}

/// 便当盒里常用的「小标题卡」外框
class BentoPanel extends StatelessWidget {
  final String title;
  final String? note;
  final Widget child;

  /// 是否让 child 撑满剩余高度（用 Expanded 包）。
  ///
  /// ★ 2026-11-28 v4【二、7.b】：卡片**高度自动**时必须传 false ——
  ///   否则 FishUiCard 内部用 Expanded 包 child，而无界高度下会抛
  ///   「RenderFlex children have non-zero flex but incoming height constraints are unbounded」。
  ///   定高卡（有明确 height）传 true，让内容填满；自动高度的卡要 false。
  final bool expandChild;

  const BentoPanel({
    super.key,
    required this.title,
    this.note,
    required this.child,
    this.expandChild = true,
  });

  @override
  Widget build(BuildContext context) {
    // 卡片实现统一到 ui_kit，bento 只保留样式。
    return FishUiCard(
        level: FishCardLevel.outer,
        title: title,
        note: note,
        expandChild: expandChild,
        child: child);
  }
}

/// 简单流式排列助手。
Widget bentoWrap(List<Widget> cards) => Wrap(spacing: 12, runSpacing: 12, children: cards);

// ═══════════════════════════════════════════════════════════════════════
// ★ 2026-11-27 视觉一致性收口（工单【三、步骤 2】）：把散落各处的「壳」收到这里。
//
// 为什么必须收到组件层：页面各自 new 一份的结果是「没有任何两处严格相等」——
// 圆角 123 处字面量、hover 6 个文件各写一版、SnackBar 33 处各调各的。
// 收到这里之后，页面只 import 组件层，就不可能自己拼出第二套。
//
// 规矩：这些组件的所有视觉数值**只能来自 WhaleTokens**，不许出现字面量。
// ═══════════════════════════════════════════════════════════════════════

/// 统一卡片壳：hover 浮起 + 圆角 + 描边 + 间距。
///
/// 这是全站唯一的「浮起」实现 —— 别的文件不许再写 MouseRegion + AnimatedContainer
/// 那一套（原来 6 个文件各写一份，位移有 -1 有 -2、时长 120~180 都有）。
///
/// - [lift] 是否浮起（表格行之类不该浮的传 false）
/// - [selected] 选中态：描边换成主色、加粗到 1.4
/// - 高度由内容决定，不写死
class AppCard extends StatefulWidget {
  final Widget child;
  final EdgeInsetsGeometry padding;
  final EdgeInsetsGeometry? margin;
  final bool selected;
  final bool lift;
  final VoidCallback? onTap;

  /// ★ 2026-11-27 v2【三、5】：只做「浮起」这一层，**不画底色/描边/圆角**。
  ///
  /// 为什么需要：FishCard 的内容（BentoPanel）自己已经有底色+描边+圆角了。
  /// 若 AppCard 再画一层，屏幕上会出现双层边框（实测能看出来）。
  /// bare=true 时只保留鼠标区 + 位移 + 阴影。
  final bool bare;

  /// 自定义装饰（用于「有自己底色/描边，但也想要统一 hover」的卡片）。
  ///
  /// ★ 2026-11-28：改口记录卡（fish_growth_corrections）和记忆卡
  /// 各有自己的底色与「promoted 时琥珀描边」，AppCard 表达不了；
  /// 但它们要的 hover（位移 2px + 统一阴影 + 150ms）跟别处一模一样。
  /// 给一个 builder，让它们**保留自己的装饰**、把 hover 状态机交给 AppCard ——
  /// 这样「hover 实现在一处」才真成立，而不是靠各文件自己写 MouseRegion。
  ///
  /// 签名：`(context, hovered) => BoxDecoration`
  final BoxDecoration Function(BuildContext context, bool hovered)? decorationBuilder;

  /// 内容也想知道「现在 hover 了没有」（不只是外框）。
  ///
  /// ★ 2026-11-28 v2：记忆卡（fish_memory_parts）的 hover 有三个用途 ——
  ///   卡片浮起、标题渐显、**拖拽手柄渐显**。后两个发生在 child 内部，
  ///   用 decorationBuilder 拿不到。给一个 builder 把状态透出来，
  ///   这样它也能把 MouseRegion 拆掉、只留 AppCard 一处实现。
  ///
  /// 签名：`(context, hovered) => Widget`
  final Widget Function(BuildContext context, bool hovered)? childBuilder;

  /// decorationBuilder 的 hover 口径：false=是否浮起；true=原始鼠标状态（见 layout_kit.dart）。
  final bool hoverState;

  const AppCard({
    super.key,
    required this.child,
    this.padding = const EdgeInsets.all(16),
    this.margin,
    this.selected = false,
    this.lift = true,
    this.onTap,
    this.bare = false,
    this.decorationBuilder,
    this.childBuilder,
    this.hoverState = false,
  });

  @override
  State<AppCard> createState() => _AppCardState();
}

class _AppCardState extends State<AppCard> {
  bool _hover = false;

  @override
  Widget build(BuildContext context) {
    final lifted = widget.lift && _hover;
    final decorationHover = widget.hoverState ? _hover : lifted;
    final body = AnimatedContainer(
      duration: WhaleTokens.hoverDuration,
      curve: Curves.easeOut,
      margin: widget.margin,
      padding: widget.padding,
      // ★ 位移与阴影都来自 token：hoverLift / hoverShadow
      transform: Matrix4.translationValues(0, lifted ? -WhaleTokens.hoverLift : 0, 0),
      decoration: widget.decorationBuilder != null
          ? widget.decorationBuilder!(context, decorationHover)
          : (widget.bare
              ? BoxDecoration(boxShadow: lifted ? WhaleTokens.hoverShadow : WhaleTokens.restShadow)
              : bentoCardDecoration(context, hover: lifted, selected: widget.selected)),
      child: widget.childBuilder != null ? widget.childBuilder!(context, lifted) : widget.child,
    );
    return MouseRegion(
      cursor: widget.onTap != null ? SystemMouseCursors.click : MouseCursor.defer,
      onEnter: (_) => setState(() => _hover = true),
      onExit: (_) => setState(() => _hover = false),
      child: widget.onTap == null
          ? body
          : GestureDetector(onTap: widget.onTap, behavior: HitTestBehavior.opaque, child: body),
    );
  }
}

/// 胶囊：hover 底色 + 选中态。用于筛选条、状态 chip、标签。
class AppPill extends StatefulWidget {
  final String label;
  final bool selected;
  final VoidCallback? onTap;
  final bool dense;
  const AppPill({super.key, required this.label, this.selected = false, this.onTap, this.dense = false});

  @override
  State<AppPill> createState() => _AppPillState();
}

class _AppPillState extends State<AppPill> {
  bool _hover = false;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final on = widget.selected;
    final hp = widget.dense
        ? const EdgeInsets.symmetric(horizontal: 6, vertical: 2)
        : const EdgeInsets.symmetric(horizontal: 10, vertical: 5);
    return MouseRegion(
      cursor: widget.onTap != null ? SystemMouseCursors.click : MouseCursor.defer,
      onEnter: (_) => setState(() => _hover = true),
      onExit: (_) => setState(() => _hover = false),
      child: GestureDetector(
        onTap: widget.onTap,
        child: AnimatedContainer(
          duration: WhaleTokens.hoverDuration,
          padding: hp,
          decoration: BoxDecoration(
            // hover 只改颜色，不位移（胶囊在筛选条里成排，位移会让整排跳）
            color: on
                ? scheme.primaryContainer.withValues(alpha: 0.45)
                : (_hover ? scheme.onSurface.withValues(alpha: 0.07) : Colors.transparent),
            borderRadius: BorderRadius.circular(WhaleTokens.rSm),
            border: Border.all(
              color: on ? scheme.primary.withValues(alpha: 0.5) : scheme.outlineVariant,
            ),
          ),
          child: Text(
            widget.label,
            style: TextStyle(
              fontSize: widget.dense ? WhaleTokens.fsCaption : WhaleTokens.fsSmall,
              color: on ? scheme.primary : scheme.onSurfaceVariant,
              fontWeight: on ? FontWeight.w600 : FontWeight.w400,
            ),
          ),
        ),
      ),
    );
  }
}

/// 空状态：图标 + 一行 + 可选按钮，居中。
class EmptyState extends StatelessWidget {
  final IconData icon;
  final String text;
  final String? actionLabel;
  final VoidCallback? onAction;
  const EmptyState({super.key, required this.icon, required this.text, this.actionLabel, this.onAction});

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(WhaleTokens.gap),
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          Icon(icon, size: WhaleTokens.iconLg, color: scheme.onSurfaceVariant.withValues(alpha: 0.6)),
          const SizedBox(height: 8),
          Text(text,
              textAlign: TextAlign.center,
              style: TextStyle(fontSize: WhaleTokens.fsSmall, height: 1.6, color: scheme.onSurfaceVariant)),
          if (actionLabel != null && onAction != null) ...[
            const SizedBox(height: 10),
            TextButton(onPressed: onAction, child: Text(actionLabel!)),
          ],
        ]),
      ),
    );
  }
}

/// 统一加载态：尺寸与颜色一处定死。
class LoadingBox extends StatelessWidget {
  final double size;
  final String? label;
  const LoadingBox({super.key, this.size = WhaleTokens.iconMd, this.label});

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final box = SizedBox(
      width: size,
      height: size,
      child: CircularProgressIndicator(strokeWidth: 1.6, color: scheme.primary),
    );
    if (label == null) return box;
    return Row(mainAxisSize: MainAxisSize.min, children: [
      box,
      const SizedBox(width: 8),
      Text(label!, style: TextStyle(fontSize: WhaleTokens.fsBody, color: scheme.onSurfaceVariant)),
    ]);
  }
}

/// 统一提示条：替代直接调 SnackBar（原来 33 处各调各的）。
///
/// 用法：
///   `AppToast.show(context, '已保存')`
///   `AppToast.error(context, '没存成：…')`
///   `AppToast.action(context, '已移到回收站', '撤销', () => …)`   ← 带撤销的那种
class AppToast {
  static void show(BuildContext context, String message) => _show(context, message);

  static void error(BuildContext context, String message) => _show(context, message, isError: true);

  /// 带一个动作按钮（如「撤销」）。[seconds] 默认 6 秒 —— 要给人时间点。
  ///
  /// [enabled] = false 时只显示文字、不带按钮（比如「没有可撤销的东西」）。
  static void action(
    BuildContext context,
    String message,
    String label,
    VoidCallback onPressed, {
    int seconds = 6,
    bool enabled = true,
  }) =>
      _show(context, message,
          actionLabel: enabled ? label : null,
          onAction: enabled ? onPressed : null,
          duration: Duration(seconds: seconds));

  static void _show(
    BuildContext context,
    String message, {
    bool isError = false,
    String? actionLabel,
    VoidCallback? onAction,
    Duration duration = const Duration(seconds: 2),
  }) {
    final scheme = Theme.of(context).colorScheme;
    ScaffoldMessenger.maybeOf(context)?.showSnackBar(SnackBar(
      content: Text(message,
          style: TextStyle(
              fontSize: WhaleTokens.fsBody,
              color: isError ? scheme.onErrorContainer : scheme.onSurface)),
      backgroundColor: isError ? scheme.errorContainer : null,
      duration: duration,
      action: (actionLabel != null && onAction != null)
          ? SnackBarAction(label: actionLabel, onPressed: onAction)
          : null,
    ));
  }
}

/// 等宽数字文本：金额/计数对齐用（原来 tabularFigures 27 处各写一遍）。
class NumberText extends StatelessWidget {
  final String text;
  final double? size;
  final Color? color;
  final FontWeight? weight;
  const NumberText(this.text, {super.key, this.size, this.color, this.weight});

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Text(
      text,
      style: TextStyle(
        fontSize: size ?? WhaleTokens.fsBody,
        color: color ?? scheme.onSurface,
        fontWeight: weight,
        fontFeatures: const [FontFeature.tabularFigures()],
      ),
    );
  }
}


/// 一张卡片在流里的最小描述（替代已删的板级 [BentoItem]）。
///
/// ★ 只描述尺寸与内容，不做拖拽、不记位置。
class CardCell {
  final String id;
  final double width;
  final double height;
  final double? maxHeight;
  final bool resizable;
  final Widget child;
  const CardCell({
    required this.id,
    required this.width,
    required this.height,
    required this.child,
    this.maxHeight = kCardMaxHeight,
    this.resizable = true,
  });
}

/// 卡片流布局（替代已删的板级 [BentoBoard]）。
///
/// ★ 原来的 BentoBoard 带拖拽手柄、自由拖拽偏移、「整理回格子」，已随卡片板删除。
///   这里只按 Wrap 排卡片，卡宽按可用宽收敛，窄屏不溢出。无任何拖拽交互。
class CardFlow extends StatelessWidget {
  final String boardId;
  final List<CardCell> items;
  final bool fluid;
  const CardFlow({super.key, required this.boardId, required this.items, this.fluid = false});

  @override
  Widget build(BuildContext context) {
    return LayoutBuilder(builder: (ctx, box) {
      final avail = box.maxWidth;
      return Wrap(
        spacing: 12,
        runSpacing: 12,
        children: [
          for (final it in items)
            SizedBox(
              width: it.width.clamp(160.0, avail),
              height: it.height,
              child: it.child,
            ),
        ],
      );
    });
  }
}
