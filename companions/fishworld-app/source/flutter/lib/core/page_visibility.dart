import 'package:flutter/widgets.dart';

/// 页面「当前可见」的注入点（阶段二保活用）。
///
/// ★ 为什么需要它：保活之后页面一直挂在树上（IndexedStack），
///   `mounted` 永远是 true —— 有定时器的页（鱼与世界的 12s 轮询）就失去了
///   「我现在看不见、别再打桥」的信号。这里由外壳统一注入可见性，页面按需订阅。
///
/// ★ 为什么不用 TickerMode 一个东西全包：TickerMode 管的是**动画**（停 ticker），
///   但「要不要发请求」是页面自己的事，得有个显式的布尔能读。
///   两者都挂：TickerMode 停动画，PageVisibility 停轮询。
///
/// 没有这个祖先时 [of] 返回 true（页面单独 pump、测试、老路径都按「可见」算）。
class PageVisibility extends InheritedWidget {
  final bool visible;
  const PageVisibility({super.key, required this.visible, required super.child});

  static bool of(BuildContext context) =>
      context.dependOnInheritedWidgetOfExactType<PageVisibility>()?.visible ?? true;

  @override
  bool updateShouldNotify(PageVisibility oldWidget) => oldWidget.visible != visible;
}
