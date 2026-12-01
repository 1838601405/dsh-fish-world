part of 'fish_common.dart';

// 从 fish_common.dart 析出（2026-11-28 状态页布局工单）：
// 布局层的「多列一行」形状。纯搬家，不改逻辑 ——
// 起因是 fish_common.dart 本来就 18.4 KB，再加这一类就顶破仓库的 20 KB 大文件线，
// 按规矩拆功能（同 fish_page_layout_state.dart 的先例：主文件 + part）。

/// 一组**并排**的卡（多列一行）。★ 2026-11-28 状态页布局工单【一、3 列一行】新增。
///
/// 为什么需要这个类型：`fishPageBody` 只认两条路 —— `c is FishCard` 走尺寸表，
/// 其余一律按 460×150 压扁（见 fish_wishes.dart 里那条注释踩过的坑，实测溢出 203px）。
/// 页面想把三张卡排成一行并等高，只能让布局层先认识这个形状；
/// 在外面自己包 Row 会被当成「不是卡」压成 460×150。
///
/// 排法：宽够（≥ [minWidth]）就用 Row + `CrossAxisAlignment.stretch` 一次排齐，
/// **不套 IntrinsicHeight**（工单明确提醒：每帧算两次布局，卡片多了会卡）——
/// 于是行高必须由外面给定（[height]），三张卡拉伸到同一个高度；
/// 矮的那张底下留白，认了，比参差好看。宽不够就整组退回竖排，每张仍按同一行高。
class FishCardRow extends StatelessWidget {
  final String id;
  final List<FishCard> cards;

  /// 并排时的统一行高（也是竖排时每张卡的高度）。
  final double height;

  /// 低于这个可用宽就退回竖排（与 fishPageBody 的 720 同口径）。
  final double minWidth;

  const FishCardRow({
    super.key,
    required this.id,
    required this.cards,
    required this.height,
    this.minWidth = 720,
  });

  /// 这个可用宽下会不会退回竖排（测试直接用，别在测试里抄一遍 720）。
  bool stacksAt(double avail) => avail < minWidth;

  /// 由 fishPageBody 调用：它知道可用宽，这里只决定并排还是竖排。
  Widget buildRow(double avail) {
    if (stacksAt(avail)) {
      return Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          for (var i = 0; i < cards.length; i++) ...[
            if (i > 0) const SizedBox(height: WhaleTokens.gap),
            SizedBox(height: height, child: cards[i].buildPanel()),
          ],
        ],
      );
    }
    return SizedBox(
      height: height,
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          for (var i = 0; i < cards.length; i++) ...[
            if (i > 0) const SizedBox(width: WhaleTokens.gap),
            Expanded(child: cards[i].buildPanel()),
          ],
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) =>
      LayoutBuilder(builder: (_, box) => buildRow(box.maxWidth));
}