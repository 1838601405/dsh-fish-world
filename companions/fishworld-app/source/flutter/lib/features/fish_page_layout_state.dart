part of 'fish_common.dart';

// 从 fish_common.dart 析出（第 6 段 #20② 瘦身，2026-11-28）：
// FishPageLayout 的 State（订阅 FishWorld 后台刷新）。
// 纯机械搬运 —— 只动位置，不改逻辑。

class _FishPageLayoutState extends State<FishPageLayout> {
  FishSnapshot? _fresh;

  @override
  void initState() {
    super.initState();
    // ★ 2026-11-28 v4【三、9】：订阅 FishWorld 的后台刷新结果。
    //
    // load() 现在会「先给旧缓存、后台再拉一次」。后台拉到新数据时通过这个
    // 监听通知过来，我们 setState 换掉 _fresh —— 否则缓存只进不出，
    // 页面永远停在第一次的快照上（那就等于「她刚提的请求看着像没生效」）。
    FishWorld.addRefreshListener(_onRefresh);
  }

  @override
  void dispose() {
    FishWorld.removeRefreshListener(_onRefresh);
    super.dispose();
  }

  void _onRefresh(FishSnapshot snap) {
    if (!mounted) return;
    setState(() => _fresh = snap);
  }

  @override
  Widget build(BuildContext context) {
    // ★ 2026-11-29 工单（切页不闪）阶段一：**首帧优先用同步缓存**。
    //
    // 原来只有 `_fresh`（后台推来的）和 `widget.future`（load() 给的 Future.value(stale)）——
    // 后者仍要一个微任务才 done ⇒ 每次切回来都先画骨架。现在缓存命中就直接出内容：
    //   1. _fresh  —— 后台刚推来的新数据（最新）
    //   2. FishWorld.cached —— 上次成功的快照（同步，不排队）
    //   3. widget.future —— 真没缓存（首次进入）才走 FutureBuilder
    // ★ 后台刷新回来仍走 _onRefresh 的 setState（写操作后页面要跟着更新，这条不能丢）。
    final seed = _fresh ?? FishWorld.cached;
    if (seed != null) {
      return fishPageBody(
          context,
          boardId: widget.pageKey,
          fluid: widget.fluid,
          cards: widget.buildCards(context, seed),
          footer: widget.buildFooter?.call(context, seed) ?? const <Widget>[]);
    }
    return FutureBuilder<FishSnapshot>(
      future: widget.future,
      builder: (ctx, snap) {
        if (snap.connectionState != ConnectionState.done) {
          final cards = widget.buildLoading?.call(context) ??
              [FishLoadingCard(id: '${widget.pageKey}-loading')];
          // ★ 骨架的统一把手（判据用）：各页的 loading 形状不一样（有的给 buildLoading，
          //   有的是 FishLoadingCard），外面套一个 key，判据 1/4 才有同一个「还在加载」信号。
          return KeyedSubtree(
            key: const ValueKey('page-skeleton'),
            child: fishPageBody(context,
                boardId: '${widget.pageKey}-loading',
                fluid: widget.fluid,
                cards: cards),
          );
        }
        if (snap.hasError) {
          final cards = [
            FishCard(
              id: '${widget.pageKey}-error',
              title: '读取失败',
              width: 460,
              height: 140,
              // ★ 2026-11-28 全站排查 D 类：纯文字错误卡，点了没任何反应 ⇒ 不要 hover 浮起（假可点）。
              interactive: false,
              child: FishScrollText(
                text: '${snap.error}',
                emptyText: '读不到这一页的数据。',
              ),
            ),
          ];
          return fishPageBody(context,
              boardId: widget.pageKey, fluid: widget.fluid, cards: cards);
        }
        final data = snap.data ?? FishSnapshot.empty();
        final footer = widget.buildFooter?.call(ctx, data) ?? const <Widget>[];
        return fishPageBody(
            context,
            boardId: widget.pageKey,
            fluid: widget.fluid,
            cards: widget.buildCards(ctx, data),
            footer: footer);
      },
    );
  }
}
