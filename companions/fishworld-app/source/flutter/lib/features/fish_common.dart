import 'package:flutter/material.dart';

import '../ui/card_kit.dart';
import '../data/fish_data.dart';
import '../ui/fish_nav.dart';
import '../theme/whale_tokens.dart';

part 'fish_page_layout_state.dart';
part 'fish_card_row.dart';

/// 「鱼的世界」共用件：卡片外框、空态、状态行、切页数据壳。

/// 人设正文的一行摘要：跳过标题、分隔线、空行，取第一条真正的内容行。
///
/// ★ 为什么需要它：人设正文开头是「标题 + ════ 分隔线 + 空行」，
/// 把正文原样塞进小卡片，分隔线在浅色主题里看着就像一条空输入框的下划线
/// （用户报过「鱼的样子卡显示错乱」）。摘要只取**有内容的那一行**。
///
/// 判定顺序：
/// 1. 空行 → 跳
/// 2. 分隔线（整行只由 ═ ─ = - _ * · 空白 组成）→ 跳
/// 3. Markdown 标题（`#` 开头）→ 跳
/// 4. **setext 标题**：本行后面紧跟一条分隔线的，是「下划线式标题」→ 跳
///    （人设卡第一行「DeepSeek 小鲸鱼 · 角色卡」就是这种，它本身不带 #）
/// 5. 剩下的第一条 → 取用
///
/// 截断到 [maxChars] 个字符（按 runes 数，避免把中文/emoji 切坏）。
String personaSummaryLine(String text, {int maxChars = 60}) {
  if (text.trim().isEmpty) return '';
  final isRule = RegExp(r'^[\s═─=－\-_*·]+$');
  final lines = text.split('\n');
  for (var i = 0; i < lines.length; i++) {
    final line = lines[i].trim();
    if (line.isEmpty) continue;
    if (isRule.hasMatch(line)) continue;
    if (line.startsWith('#')) continue;
    // setext 标题：后面紧跟分隔线 ⇒ 这一行是标题，不是内容。
    final next = _nextNonEmpty(lines, i + 1);
    if (next != null && isRule.hasMatch(next)) continue;
    final runes = line.runes.toList();
    if (runes.length <= maxChars) return line;
    return String.fromCharCodes(runes.take(maxChars)) + '…';
  }
  return '';
}

/// 找下一行非空（去掉首尾空白）。没有就返回 null。
String? _nextNonEmpty(List<String> lines, int from) {
  for (var i = from; i < lines.length; i++) {
    final t = lines[i].trim();
    if (t.isNotEmpty) return t;
  }
  return null;
}

/// 数据壳：FutureBuilder + 只读提示 + 卡片流。加载 / 读取失败 / 空数据都由这里兜底。
class FishPageLayout extends StatefulWidget {
  final String pageKey;
  final Future<FishSnapshot> future;
  final List<Widget> Function(BuildContext context, FishSnapshot data)
      buildCards;
  final List<Widget> Function(BuildContext context, FishSnapshot data)?
      buildFooter;
  final List<Widget> Function(BuildContext context)? buildLoading;

  final bool fluid;

  const FishPageLayout({
    super.key,
    required this.pageKey,
    required this.future,
    required this.buildCards,
    this.buildFooter,
    this.buildLoading,
    this.fluid = true,
  });

  @override
  State<FishPageLayout> createState() => _FishPageLayoutState();
}


/// 页面体：只读提示在最上面，卡片按流式排列；窄屏自动单列。
Widget fishPageBody(
  BuildContext context, {
  required List<Widget> cards,
  List<Widget> footer = const [],
  String boardId = 'fish',
  bool fluid = true,
}) {
  return SingleChildScrollView(
    // 底部留出 DSH 悬浮徽章的安全区，滚到底也不会压在卡片文字上。
    padding: const EdgeInsets.fromLTRB(WhaleTokens.pageGutter,
        WhaleTokens.pageGutter, WhaleTokens.pageGutter, 104),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        // 卡片板已删（第 1 段减法）：拖拽手柄、整理回格子全去掉，换成流式 Wrap。
        //
        // ★ 2026-11-27 视觉收口（工单【三、步骤 5】）：原来卡宽是**写死的**
        //   （1400 / 760），靠 `clamp(160, avail)` 兜底 —— 结果大窗口下
        //   760×2 放不下就竖着堆、1400 又被压回全宽，看着像布局坏了。
        //   现在按可用空间算：
        //     hero 卡（width ≥ 1200，语义是「整行」）→ 占满一行
        //     其余 → 各占一半（两列）
        //   窄屏（< 720）一律单列，不许挤。
        LayoutBuilder(builder: (ctx, box) {
          final avail = box.maxWidth;
          const gap = 12.0;
          // ★ 2026-11-28 v4【一、2】列策略。
          //
          // 原来只有一条规则：width ≥1200 占整行、其余各半 ——
          // 结果「鱼的请求」那种「1 张整行 + 3 张半宽」排成 2+1，
          // 最后一行只剩一张半宽卡，右边空一大块。
          //
          // 现在按「这一页有几张半宽卡」决定：
          //   · 半宽卡偶数 → 两列（各占一半）
          //   · 半宽卡奇数 → 退成单列限宽 1100 居中（不留半张的洞）
          //   · 可用宽 < 720 → 一律单列
          //
          // 关于等高：**不套 IntrinsicHeight**（工单明确提醒：每帧算两次布局，
          // 卡片多了会卡）。同一行的两列高度由内容各自决定，底边不齐的问题
          // 留给各页面自己控制内容量（见工单第 7 条 a/b）。
          // ★ 2026-11-28：真要「三张等高并排」就用 [FishCardRow] —— 行高由页面给定、
          //   Row 里 stretch 一次排齐，同样不套 IntrinsicHeight。
          final cardsTyped = cards.whereType<FishCard>().toList();
          final narrowCount = cardsTyped
              .where((c) => c.width == null || c.width! < 1200)
              .length;
          final canTwoCol = avail >= 720;
          final twoCol = canTwoCol && narrowCount.isEven;
          final colWidth = (avail - gap) / 2;
          // 单列时限宽 1100 居中（内容少时不要一行拉满 1400+）
          const singleMax = 1100.0;
          final singleWidth = avail > singleMax ? singleMax : avail;
          final useWidth = twoCol ? avail : singleWidth;
          return Align(
            alignment: Alignment.topCenter,
            child: SizedBox(
              width: useWidth,
              child: Wrap(
                spacing: gap,
                runSpacing: gap,
                children: [
                  for (final c in cards)
                    // ★ 2026-11-28 状态页布局工单【一、3 列一行】：
                    //   一组要并排的卡整行占满，列数由它自己（FishCardRow）决定。
                    if (c is FishCardRow)
                      SizedBox(width: useWidth, child: c.buildRow(useWidth))
                    else if (c is FishCard)
                      SizedBox(
                        // hero（width ≥1200）占整行；其余半宽
                        width: (c.width != null && c.width! >= 1200)
                            ? useWidth
                            : (twoCol ? colWidth : singleWidth),
                        height: (c.height == null || c.height! < 0) ? null : c.height,
                        child: c.buildPanel(),
                      )
                    else
                      SizedBox(
                        width: twoCol ? colWidth : singleWidth,
                        height: 150,
                        child: c,
                      ),
                ],
              ),
            ),
          );
        }),
        if (footer.isNotEmpty) ...[
          const SizedBox(height: 12),
          ...footer,
        ],
      ],
    ),
  );
}

class FishCard extends StatelessWidget {
  final String id;
  final String title;
  final String? note;

  /// 卡宽。★ 2026-11-27 v2【三、5】：**改成可选**。
  ///
  /// 原来 required，等于每张卡都被迫声明一个绝对宽度（1400/760/460…），
  /// 再由 fishPageBody 去 clamp —— 大窗口下 760×2 放不下就竖堆、
  /// 1400 被压回全宽，「空旷」和「两端撑开」都是从这来的。
  /// 现在不传就按可用空间算（hero 整行 / 两列平分），要跨列才显式给。
  /// 仍接受大数值（1400 / 760）作语义标记：≥1200 = hero 整行。
  final double? width;

  /// 卡高。★ 同上：**改成可选**，不传就由内容决定（避免「内容被裁」）。
  final double? height;

  final double maxHeight;
  final bool resizable;

  /// 这张卡**可不可点**。★ 2026-11-28 v4【一、3.b】新增。
  ///
  /// 判据（工单原话）：「鼠标扫过整页，能点的地方都有反馈，不能点的一动不动」。
  ///
  /// ★ B5（2026-11-29）：可空。不传 ⇒ 由 [onCardTap] 推导；显式 true/false 仍兼容旧页面。
  final bool? interactive;

  /// 整卡点了去哪（= 有没有下一层）。浮起由它推导：有它才浮。
  final VoidCallback? onCardTap;
  /// 可选：把这张卡注册成 FishNav 锚点（切页 → 滚到它 → 闪一下）。
  ///
  /// ★ 为什么做在内部而不是外面包一层 FishAnchor：`fishPageBody` 靠
  /// `c is FishCard` 认卡并取它的 width/height；外面包一层就换了类型，
  /// 会掉进 else 分支被按 460×150 布局（实测：1400 宽的卡塞进 460，
  /// RenderFlex 溢出 203px，把「鱼的世界九页都能渲染」打成红）。
  /// 所以锚点必须长在 FishCard 自己身上，类型不能变。
  final String? anchor;
  final Widget child;

  const FishCard({
    super.key,
    required this.id,
    required this.title,
    this.note,
    this.width,
    this.height,
    this.maxHeight = kCardMaxHeight,
    this.resizable = true,
    this.interactive,
    this.onCardTap,
    this.anchor,
    required this.child,
  });

  /// 面板本体（标题/副标/正文），尺寸交给卡片容器。
  ///
  /// ★ 2026-11-27 视觉收口 v2（工单【三、步骤 5】）：**这里原来没有 hover**。
  ///   页面走的是这条（`fishPageBody` 调 buildPanel），而 `build()` 那条走
  ///   SizedBentoCard 才有浮起 —— 于是全站主力卡片壳反而成了唯一没有反馈的。
  ///   现在包一层 AppCard：hover 位移/阴影/时长全部来自 WhaleTokens，
  ///   页面不必各写一份（那 11 处临时实现正是一个个补出来的）。
  ///
  /// ★ 2026-11-29 UI 收口：浮起 = 能进（有 onCardTap 才浮）。旧口径「卡里有可点元素就浮」已废。
  Widget buildPanel({bool? hover}) {
    // ★ v4【二、7.b】：高度自动时 expandChild 必须 false（否则 Expanded 在无界高度下报错）
    final autoHeight = height == null || height! < 0;
    final panel = BentoPanel(
        title: title, note: note, expandChild: !autoHeight, child: child);
    final a = anchor?.trim() ?? '';
    final inner = a.isEmpty ? panel : FishAnchor(anchor: a, child: panel);
    // 显式传 hover 以它为准；不传就看 interactive；都没给 ⇒ 由 onCardTap 推导（B5：浮起 = 能进）
    // ★ 2026-11-29 回滚：默认**会浮**（主人当场反馈「浮起效果没了」）。
    //   「浮起 = 能进」的理想口径（默认不浮）留到卡片体系那单按下表统一改，
    //   在那之前不许用「悄悄改默认值」的方式落地 —— 那是拿主人的观感做实验。
    final lift = hover ?? interactive ?? true;
    if (!lift) return inner;
    // padding 归零：卡片自己的内边距在 BentoPanel 里，AppCard 只做浮起那一层
    return AppCard(
        bare: true,
        padding: EdgeInsets.zero,
        margin: EdgeInsets.zero,
        onTap: onCardTap,
        child: inner);
  }

  @override
  Widget build(BuildContext context) {
    // ★ 2026-11-28 v4【一、3.a】：height 不传时**不再硬给 150**，
    //   交给内容决定（原来 `height ?? 150` 会把内容少或多的卡都压成 150，
    //   「内容被裁」和「空旷」两头由此而来）。
    //   实现方式：SizedBentoCard 的 defaultHeight 只在显式给时才生效，
    //   不给我们改用 IntrinsicHeight 包一层，让 SizedBox 高度跟着子级走。
    final inner = buildPanel();
    return SizedBentoCard(
      id: id,
      defaultWidth: width ?? 460,
      defaultHeight: height ?? _autoHeight,
      maxHeight: maxHeight,
      resizable: resizable,
      child: inner,
    );
  }

  /// 高度交给内容时的占位值（SizedBentoCard 内部仍会按这个 SizedBox 包一层，
  /// 传 -1 表示「不要定高」）。见 SizedBentoCard 的实现。
  static const double _autoHeight = -1;
}

/// 鱼的头像：优先角色图，没有就走默认 assets/avatar.png。
class FishAvatar extends StatelessWidget {
  final FishProfile profile;
  final double size;
  final bool fadeLeft;
  const FishAvatar(
      {super.key, required this.profile, this.size = 64, this.fadeLeft = true});

  @override
  Widget build(BuildContext context) => CircleAvatar(
        radius: size / 2,
        backgroundColor: Theme.of(context).colorScheme.primaryContainer,
        backgroundImage: const AssetImage('assets/avatar.png'),
        onBackgroundImageError: (_, __) {},
      );
}

class FishLoadingCard extends StatelessWidget {
  final String id;
  const FishLoadingCard({super.key, required this.id});

  @override
  Widget build(BuildContext context) {
    return FishCard(
      id: id,
      title: '读取中…',
      width: 320,
      height: 140,
      // ★ 2026-11-28 全站排查 D 类：加载占位卡是纯展示，hover 浮起等于暗示「能点」。
      interactive: false,
      child: const Center(
        child: SizedBox(
            width: 20,
            height: 20,
            child: CircularProgressIndicator(strokeWidth: 2)),
      ),
    );
  }
}

/// 定高卡片里的正文：可滚动；空文本给一句有意义的空态。
class FishScrollText extends StatelessWidget {
  final String text;
  final String emptyText;
  final int? maxLines;
  final double lineHeight;

  const FishScrollText({
    super.key,
    required this.text,
    this.emptyText = '暂无数据',
    this.maxLines,
    this.lineHeight = 1.7,
  });

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    if (text.trim().isEmpty) return FishEmpty(text: emptyText);
    return SingleChildScrollView(
      child: Text(
        text,
        style: TextStyle(
            fontSize: WhaleTokens.fsBody,
            height: lineHeight,
            color: scheme.onSurface),
        maxLines: maxLines,
        overflow: maxLines == null ? null : TextOverflow.ellipsis,
      ),
    );
  }
}

/// 定高卡片里的列表：可滚动，行与行之间靠留白分层。
class FishScrollList extends StatelessWidget {
  final List<Widget> children;
  const FishScrollList({super.key, required this.children});

  @override
  Widget build(BuildContext context) {
    return SingleChildScrollView(
      child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch, children: children),
    );
  }
}

/// 统一的空态：灰阶一句话，不用笑脸或彩色插画。
class FishEmpty extends StatelessWidget {
  final String text;
  const FishEmpty({super.key, required this.text});

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Align(
      alignment: Alignment.topLeft,
      child: Text(
        text,
        style: TextStyle(
            fontSize: WhaleTokens.fsSmall,
            height: 1.6,
            color: scheme.onSurfaceVariant),
      ),
    );
  }
}

/// 两端对齐的状态行：左边标签（可带小字说明），右边值。
class FishRow extends StatelessWidget {
  final String label;
  final String value;
  final String? hint;

  const FishRow(
      {super.key, required this.label, required this.value, this.hint});

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final sub = hint ?? '';
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 5),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Expanded(
            flex: 3,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  label,
                  style: TextStyle(
                      fontSize: WhaleTokens.fsBody, color: scheme.onSurface),
                ),
                if (sub.isNotEmpty)
                  Padding(
                    padding: const EdgeInsets.only(top: 2),
                    child: Text(
                      sub,
                      style: TextStyle(
                        fontSize: WhaleTokens.fsCaption,
                        height: 1.5,
                        color: scheme.onSurfaceVariant,
                      ),
                    ),
                  ),
              ],
            ),
          ),
          const SizedBox(width: 12),
          Flexible(
            flex: 2,
            child: Text(
              value,
              textAlign: TextAlign.right,
              style: TextStyle(
                  fontSize: WhaleTokens.fsBody, color: scheme.onSurfaceVariant),
            ),
          ),
        ],
      ),
    );
  }
}

/// 小分区标题（定高卡里分两段时用）。
class FishSubTitle extends StatelessWidget {
  final String text;
  final String? note;
  const FishSubTitle({super.key, required this.text, this.note});

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Padding(
      padding: const EdgeInsets.only(top: 6, bottom: 4),
      child: Row(
        children: [
          Text(
            text,
            style: TextStyle(
              fontSize: WhaleTokens.fsLabel,
              fontWeight: FontWeight.w600,
              color: scheme.onSurface,
            ),
          ),
          const Spacer(),
          if (note != null && note!.isNotEmpty)
            Text(note!,
                style: TextStyle(
                    fontSize: WhaleTokens.fsSmall,
                    color: scheme.onSurfaceVariant)),
        ],
      ),
    );
  }
}

/// 指标块：大数字 + 说明，放在迷你卡里。
/// 用可滚动外壳包住，窄卡片（手机宽度）也不会顶出 ripple 区域。
class FishStat extends StatelessWidget {
  final String value;
  final String sub;
  const FishStat({super.key, required this.value, required this.sub});

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return SingleChildScrollView(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        mainAxisSize: MainAxisSize.min,
        children: [
          Text(
            value,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: TextStyle(
                fontSize: WhaleTokens.fsPage,
                fontWeight: FontWeight.w700,
                color: scheme.primary),
          ),
          const SizedBox(height: 4),
          Text(
            sub,
            maxLines: 2,
            overflow: TextOverflow.ellipsis,
            style: TextStyle(
                fontSize: WhaleTokens.fsSmall,
                height: 1.5,
                color: scheme.onSurfaceVariant),
          ),
        ],
      ),
    );
  }
}

/// 页脚：一行灰色说明。
class FishFooterLine extends StatelessWidget {
  final String text;
  const FishFooterLine({super.key, required this.text});

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Padding(
      padding: const EdgeInsets.only(left: 2, right: 2),
      child: Text(
        text,
        style: TextStyle(
            fontSize: WhaleTokens.fsSmall,
            height: 1.6,
            color: scheme.onSurfaceVariant),
      ),
    );
  }
}
