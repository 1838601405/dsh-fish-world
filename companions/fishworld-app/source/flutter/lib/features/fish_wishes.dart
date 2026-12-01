import 'package:flutter/material.dart';

import '../data/bridge.dart';
import '../data/fish_data.dart';
import '../data/wish_source_common.dart';
import '../theme/whale_tokens.dart';
import '../core/ui_motion.dart';
import '../ui/card_kit.dart';
import 'fish_common.dart' hide FishEmpty;
import 'ui_kit/ui_kit.dart';
// ignore_for_file: prefer_interpolation_to_compose_strings

/// 鱼的请求：待处理 / 已处理 / 想收藏。只读查看，批复在桌面端做。
class FishWishesPage extends StatefulWidget {
  /// 可选：注入 future（测试用 —— 造 loading 态得给一个永不完成的 Future）。
  final Future<FishSnapshot>? future;
  const FishWishesPage({super.key, this.future});

  @override
  State<FishWishesPage> createState() => _FishWishesPageState();
}

class _FishWishesPageState extends State<FishWishesPage> {
  Future<FishSnapshot> _future = FishWorld.load();
  List<Map<String, dynamic>>? _cands;
  List<String> _roots = const [];
  int _galleryDelta = 0;

  @override
  void initState() {
    super.initState();
    // 测试注入的 future 优先（造 loading 态用）；正式跑用 FishWorld.load()
    if (widget.future != null) {
      _future = widget.future!;
    } else {
      _loadCands();
    }
  }

  Future<void> _loadCands() async {
    final data = await FishWorld.load();
    final r = await loadWishes(data.roots);
    if (!mounted) return;
    final items = (r['items'] as List?) ?? const [];
    setState(() {
      _roots = data.roots;
      _cands = [for (final e in items) if (e is Map) Map<String, dynamic>.from(e)];
    });
  }

  void _dropCand(String id) {
    setState(() => _cands = [for (final c in (_cands ?? [])) if (c['id'] != id) c]);
  }

  Future<void> _keepSticker(Map<String, dynamic> item) async {
    final id = (item['id'] ?? '').toString();
    final out = await FishWrite.run(
      label: '收进图库',
      write: () => bridgeStickerWishDecide(id, true),
      readBack: () => bridgeStickerWishes(),
      verify: (r) {
        final list = (r?['items'] as List?) ?? const [];
        return !list.any((e) => e is Map && e['id'] == id);
      },
    );
    if (!mounted) return;
    if (out.ok) {
      _dropCand(id);
      setState(() => _galleryDelta += 1);
      AppToast.show(context, '已收进她的图库');
    } else {
      AppToast.error(context, out.message);
    }
  }

  Future<void> _rejectSticker(Map<String, dynamic> item) async {
    final id = (item['id'] ?? '').toString();
    final ok = await showDialog<bool>(context: context, builder: (ctx) => AlertDialog(
      title: const Text('不要这张图'),
      content: const Text('会删掉鱼提交的这张候选图，不能恢复。', style: TextStyle(fontSize: WhaleTokens.fsLabel)),
      actions: [TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('取消')), FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('不要了'))],
    ));
    if (ok != true || !mounted) return;
    final out = await FishWrite.run(
      label: '不要这张图',
      write: () => bridgeStickerWishDecide(id, false),
      readBack: () => bridgeStickerWishes(),
      verify: (r) {
        final list = (r?['items'] as List?) ?? const [];
        return !list.any((e) => e is Map && e['id'] == id);
      },
    );
    if (!mounted) return;
    if (out.ok) { _dropCand(id); } else {
      AppToast.error(context, out.message);
    }
  }

  void _reload() { setState(() => _future = FishWorld.load()); }

  Future<void> _decide(String id, String decision) async {
    final r = await bridgeFishWishDecision(id, decision);
    if (!mounted) return;
    if (r != null && r['ok'] == true) {
      _reload();
      AppToast.show(context, decision == 'approve' ? '已同意（回读校验通过）' : '已拒绝（回读校验通过）');
    } else {
      final err = r == null ? '这台机器上没有可处理的请求' : (r['error'] ?? '未知错误').toString();
      AppToast.error(context, '没处理成：$err');
    }
  }

  @override
  Widget build(BuildContext context) {
    return FishPageLayout(
      pageKey: 'wishes',
      future: _future,
      buildCards: _cards,
      // ★ 2026-11-28 v4【一、4】：加载期给骨架，不是一张灰卡。
      //   原来没传 buildLoading ⇒ 走默认 FishLoadingCard（320×140 灰卡中间转圈），
      //   切页时视觉上等于「页面重置了」。
      //   骨架照这一页真实布局摆：1 张 hero + 3 张半宽（跟 _cards 的结构对上）。
      buildLoading: _skeleton,
    );
  }

  /// 加载骨架：轮廓跟真实布局一致，用 ShimmerBox 微光。
  ///
  /// ★ 必须返回 FishCard —— fishPageBody 只认 `c is FishCard`，
  ///   裸 widget 会被当成「非卡片」按 460×150 硬套，骨架的布局意图全丢。
  ///
  /// ★ 每张骨架卡都要**显式给 height**：FishCard 高度不限时，
  ///   BentoPanel 内部会给子级无界约束，ShimmerBox 走 Row/Column 会报
  ///   「RenderFlex children have non-zero flex but incoming height constraints are unbounded」
  ///   （实测四条测试同时红）。给死高度最稳。
  List<Widget> _skeleton(BuildContext context) {
    Widget bar(double h) => ShimmerBox(height: h, radius: WhaleTokens.rXl);
    // 减掉卡片自带的内边距与标题行，剩下的给灰条
    Widget body(double h) => SizedBox(height: h, child: bar(h));
    return [
      FishCard(
        id: 'wish-hero-skeleton',
        title: '鱼的请求',
        // 不写「读取中…」—— 那是默认 FishLoadingCard 的标题，
        // 判据测试靠这串字判断「有没有退回灰卡」，骨架里不能出现
        note: null,
        width: 1400,
        height: 170,
        interactive: false,
        child: body(88),
      ),
      FishCard(
        id: 'wish-pending-skeleton',
        title: '等待处理',
        height: 110,
        interactive: false,
        child: body(56),
      ),
      FishCard(
        id: 'wish-decided-skeleton',
        title: '已处理',
        height: 150,
        interactive: false,
        child: body(96),
      ),
    ];
  }

  /// 「等待处理」与「鱼想收藏」并排那一行的共同行高。
  ///
  /// ★ 2026-11-28 v4【二、7.b】：工单要求「pending 与 stickers 并排后给同一行高」。
  ///   两张卡各自按内容算高度的话底边永远不齐；给同一个常量最省事，
  ///   也**不用 IntrinsicHeight**（那个每帧算两次布局，工单明确提醒过）。
  ///   取 300：pending 里一条请求块约 90-110 高，装 2-3 条就够看，超出可内部滚动。
  static const double _pairRowHeight = 300;

  /// 两张并排卡「都空」时的共同行高。
  ///
  /// ★ 2026-11-28 全站排查 E 类：空态原来也撑 300px 并把内容居中 —— 那是一条消息装进
  ///   一张大卡，读起来像英雄卡却什么都没说。两边**同时**空的时候两张都降到 120，
  ///   内容靠上左（不是居中）。只要有一边有内容，仍然走 [_pairRowHeight] 保持两列底边齐。
  static const double _pairRowHeightEmpty = 120;

  List<Widget> _cards(BuildContext context, FishSnapshot data) {
    final wishes = data.wishes;
    if (!data.ok) {
      return [_empty('还没读到鱼的请求。确认桌面端在跑，或先导出快照。')];
    }
    final pending = wishes.items.where((w) => w.status == 'pending').toList();
    final decided = wishes.items.where((w) => w.status != 'pending').toList();
    final scheme = Theme.of(context).colorScheme;
    // 两张并排卡都空 ⇒ 一起降高（单改一张会破坏 B 类「两列底边齐」）
    final pairHeight = (pending.isEmpty && (_cands?.isEmpty ?? false)) ? _pairRowHeightEmpty : _pairRowHeight;
    return [
      FishCard(
        id: 'wish-hero',
        title: '鱼的请求',
        note: '待处理 ' + wishes.pending.toString() + ' 条',
        width: 1400,
        // ★ 2026-11-28 全站排查 C 类：原 `wishes.voice.isEmpty ? 170 : 196` 是猜的
        //   —— 交给内容算（Row 里两列都是 mainAxisAlignment.center，高度自己会撑）。
        interactive: false,
        child: Row(children: [
          Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisAlignment: MainAxisAlignment.center, children: [
            Text(wishes.pending.toString(), style: TextStyle(fontSize: WhaleTokens.fsHero, height: 1, fontWeight: FontWeight.w700, color: scheme.primary, fontFeatures: const [FontFeature.tabularFigures()])),
            const SizedBox(height: 6),
            Text('件还等着你回', style: TextStyle(fontSize: WhaleTokens.fsSub, color: scheme.onSurfaceVariant)),
            if (wishes.voice.isNotEmpty) ...[
              const SizedBox(height: 6),
              SizedBox(
                // ★ v2：宽度交给布局算（原 320）
                child: Text(wishes.voice,
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(fontSize: WhaleTokens.fsCaption, height: 1.5, color: scheme.onSurfaceVariant)),
              ),
            ],
          ]),
          const SizedBox(width: 40),
          Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisAlignment: MainAxisAlignment.center, children: [
            Text('她想做点什么、想要什么、想换个相处方式，都写在这里。', style: TextStyle(fontSize: WhaleTokens.fsBody, height: 1.6, color: scheme.onSurface)),
            const SizedBox(height: 6),
            Text('同意 / 拒绝会回到她那边；已处理的请求也留着，不消失。', style: TextStyle(fontSize: WhaleTokens.fsSmall, color: scheme.onSurfaceVariant)),
          ])),
        ]),
      ),
      FishCard(
        id: 'wish-pending',
        title: '等待处理',
        note: pending.length.toString() + ' 条',
        // ★ v4【二、7.b】：跟「鱼想收藏」并排同一行 ⇒ 同一行高（空态也撑满，两列底边才齐）
        height: pairHeight,
        interactive: false,
        child: pending.isEmpty
            ? Row(children: [
                Icon(Icons.check_circle_outline, size: WhaleTokens.iconSm, color: scheme.onSurfaceVariant),
                const SizedBox(width: 7),
                Text(wishes.total == 0 ? '今天还没提要什么' : '该提的都提过了，暂时没新的',
                    style: TextStyle(fontSize: WhaleTokens.fsSmall, color: scheme.onSurfaceVariant)),
              ])
            : FishScrollList(
                children: [
                  for (final w in pending) _wishBlock(context, w, showStatus: false),
                ],
              ),
      ),
      FishCard(
        id: 'wish-stickers',
        title: '鱼想收藏',
        note: '图库 ' + (data.gallery.items.length + _galleryDelta).toString() + ' 张 · 你点头才进库',
        // ★ v4【二、7.b】：跟「等待处理」并排同一行 ⇒ 同一行高
        height: pairHeight,
        // ★ 2026-11-29 UI 收口：整卡没有下一层可进（点头是行内按钮的事）⇒ 不浮起。
        //   同页四张卡现在口径一致：全是纯展示壳 + 行内按钮。
        interactive: false,
        child: _cands == null
            ? const Center(child: SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 1.6)))
            : (_cands!.isEmpty
                // ★ E 类：空态不居中、不撑大卡 —— 跟旁边「等待处理」的空态一样做成**一行**
                //   （图标 + 一句话 + 重试），两张都空时一起降到 _pairRowHeightEmpty。
                ? Row(children: [
                    Icon(Icons.image_outlined, size: WhaleTokens.iconSm, color: scheme.onSurfaceVariant),
                    const SizedBox(width: 7),
                    Expanded(
                      child: Text('这台机器上还没有想收藏的图',
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(fontSize: WhaleTokens.fsSmall, color: scheme.onSurfaceVariant)),
                    ),
                    TextButton(onPressed: _loadCands, child: const Text('重试')),
                  ])
                : FishScrollList(children: [
                    for (final item in _cands!) _stickerWishRow(context, item),
                  ])),
      ),
      FishCard(
        id: 'wish-decided',
        width: 1400,   // 整行（原来是半宽）
        title: '已处理',
        note: decided.length.toString() + ' 条',
        // ★ v4【二、7.b】：decided 全宽整行，高度跟内容走
        //   （原来按 decided.length 猜 150/240，猜少了裁内容、猜多了留空）
        interactive: false,
        child: decided.isEmpty
            ? Text('你还没回过我什么。', style: TextStyle(fontSize: WhaleTokens.fsSmall, color: scheme.onSurfaceVariant))
            // ★ v4【二、7.c】：decided 现在是整行（1400 宽），正文限宽 680 左对齐 ——
            //   不这么做的话一行能拉一千多像素，眼睛得从屏幕这头扫到那头。
            : Align(
                alignment: Alignment.topLeft,
                child: ConstrainedBox(
                  constraints: const BoxConstraints(maxWidth: 680),
                  child: FishScrollList(
                    children: [
                      for (final w in decided) _wishBlock(context, w, showStatus: true),
                    ],
                  ),
                ),
              ),
      ),
    ];
  }

  Widget _stickerWishRow(BuildContext context, Map<String, dynamic> item) {
    final scheme = Theme.of(context).colorScheme;
    final id = (item['id'] ?? '').toString();
    final name = (item['name'] ?? '未命名').toString();
    final reason = (item['reason'] ?? '').toString();
    final file = (item['file'] ?? '').toString();
    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: Row(children: [
        ClipRRect(
          borderRadius: BorderRadius.circular(WhaleTokens.rSm),
          child: SizedBox(
            width: 56,
            height: 56,
            child: WishThumb(id: id, file: file, roots: _roots),
          ),
        ),
        const SizedBox(width: 12),
        Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(name, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: WhaleTokens.fsBody, fontWeight: FontWeight.w600, color: scheme.onSurface)),
          const SizedBox(height: 4),
          FishTooltip(message: reason.isEmpty ? '（她没写理由）' : reason, child: Text(reason.isEmpty ? '（她没写理由）' : reason, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: WhaleTokens.fsSmall, color: scheme.onSurfaceVariant))),
        ])),
        if (wishCanDecide) ...[
          const SizedBox(width: 12),
          FilledButton(
            style: FilledButton.styleFrom(visualDensity: VisualDensity.compact, padding: const EdgeInsets.symmetric(horizontal: 14)),
            onPressed: () => _keepSticker(item),
            child: const Text('收下'),
          ),
          const SizedBox(width: 6),
          TextButton(onPressed: () => _rejectSticker(item), child: const Text('不要')),
        ],
      ]),
    );
  }

  Widget _wishBlock(BuildContext context, FishWish wish, {required bool showStatus}) {
    final scheme = Theme.of(context).colorScheme;
    final meta = <String>[
      if (wish.day.isNotEmpty) wish.day,
      wish.kindLabel,
      if (showStatus && wish.statusLabel.isNotEmpty) wish.statusLabel,
      if (wish.urgency == 'high') '着急',
    ];
    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            meta.join(' · '),
            style: TextStyle(fontSize: WhaleTokens.fsSmall, color: scheme.onSurfaceVariant),
          ),
          const SizedBox(height: 3),
          Text(
            wish.text.isEmpty ? '（空）' : wish.text,
            style: TextStyle(fontSize: WhaleTokens.fsBody, height: 1.6, color: scheme.onSurface),
          ),
          if (wish.reply.isNotEmpty)
            Padding(
              padding: const EdgeInsets.only(top: 3),
              child: Text(
                '你的答复：${wish.reply}',
                style: TextStyle(fontSize: WhaleTokens.fsSmall, height: 1.5, color: scheme.onSurfaceVariant),
              ),
            ),
          if (!showStatus && wish.id.isNotEmpty)
            Padding(
              padding: const EdgeInsets.only(top: 4),
              child: Row(children: [
                TextButton(
                  onPressed: () => _decide(wish.id, 'approve'),
                  style: TextButton.styleFrom(visualDensity: VisualDensity.compact),
                  child: const Text('同意'),
                ),
                const SizedBox(width: 4),
                TextButton(
                  onPressed: () => _decide(wish.id, 'reject'),
                  style: TextButton.styleFrom(visualDensity: VisualDensity.compact, foregroundColor: scheme.error),
                  child: const Text('拒绝'),
                ),
              ]),
            ),
        ],
      ),
    );
  }

  Widget _empty(String text) => FishCard(
        id: 'wish-empty',
        title: '鱼的请求',
        // ★ v2：宽度交给布局算（原 460）
        // ★ 2026-11-28 全站排查 C/E 类：原来 height: 150 —— 一行字撑 150 高、内容还被
        //   FishScrollText 居中。去掉死值，高度跟文字走。
        interactive: false,
        child: FishScrollText(text: '', emptyText: text),
      );
}
