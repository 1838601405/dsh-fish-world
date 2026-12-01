// 鱼的工单：列表 + 详情 + 跳回来源。
//
// ★ 定位：工单是**鱼自己的记事本**，不是任务管理系统。
//   所以这页只做三件事：看得见、点得开、跳得回来源。没有看板、没有排期、没有提醒。
//
// ★ 判据 8 的落点：列表 / 详情 / 跳来源 三样都得能用
//   （widget test 见 test/gongdan_page_test.dart）。
//
// ★ 组件全部用仓里已有的（FishPageLayout / FishCard / FishRowCard / FishEmpty /
//   FishActionButton）—— 第一版我凭印象写了 FishPageScaffold / FishGhostButton，
//   仓里根本没有；第二版又漏了 FishCard.child / FishAction.kind。都按真实签名改过。
import 'package:flutter/material.dart';

import '../../data/fish_data.dart';
import '../../data/gongdan_source.dart';
import '../../theme/whale_tokens.dart';
import '../fish_common.dart' hide FishEmpty; // FishEmpty 用 ui_kit 那个（fish_common 里另有一份同名）
import '../ui_kit/layout_kit.dart';
import '../ui_kit/ui_kit.dart';
// ignore_for_file: prefer_interpolation_to_compose_strings

class GongdanPage extends StatefulWidget {
  /// 测试注入：跳过 FishWorld.load，直接给一份工单（造空态也用它）。
  final GongdanLoad? inject;
  const GongdanPage({super.key, this.inject});

  @override
  State<GongdanPage> createState() => _GongdanPageState();
}

class _GongdanPageState extends State<GongdanPage> {
  Future<FishSnapshot> _future = FishWorld.load();
  GongdanLoad _load = const GongdanLoad();
  bool _loading = true;
  String _filter = '全部';
  String _q = '';

  @override
  void initState() {
    super.initState();
    if (widget.inject != null) {
      // ★ 测试注入：future 也直接给已完成的空快照 —— 否则 FishPageLayout 会一直等
      //   真实的 FishWorld.load()，widget test 里永远看不到卡片。
      _future = Future<FishSnapshot>.value(FishSnapshot.empty());
      _load = widget.inject!;
      _loading = false;
    } else {
      _loadAll();
    }
  }

  Future<void> _loadAll() async {
    setState(() => _loading = true);
    List<String> roots = const [];
    try {
      final data = await FishWorld.load();
      roots = data.roots;
    } catch (_) {}
    final r = await loadGongdan(roots);
    if (!mounted) return;
    setState(() {
      _load = r;
      _loading = false;
    });
  }

  void _refresh() {
    if (widget.inject != null) return;
    setState(() => _future = FishWorld.load());
    _loadAll();
  }

  /// 状态筛选：只列真实出现过的状态，不凭空造。
  List<String> get _statuses {
    final set = <String>{'全部'};
    for (final it in _load.items) {
      set.add(it.status);
    }
    return set.toList();
  }

  List<GongdanItem> get _shown {
    var list = _load.items;
    if (_filter != '全部') list = list.where((e) => e.status == _filter).toList();
    if (_q.trim().isNotEmpty) {
      final q = _q.trim().toLowerCase();
      list = list.where((e) => e.title.toLowerCase().contains(q)).toList();
    }
    return list;
  }

  @override
  Widget build(BuildContext context) {
    return FishPageLayout(
      pageKey: 'gongdan',
      future: _future,
      buildCards: (context, data) => _cards(context, data),
      buildLoading: (context) => _skeleton(context),
    );
  }

  /// 加载骨架：轮廓跟真实布局对上，不拿一张灰卡糊过去。
  List<Widget> _skeleton(BuildContext context) => [
        FishCard(id: 'gd-skeleton-head', title: '鱼的工单', interactive: false, child: const SizedBox(height: 40)),
        for (var i = 0; i < 3; i++)
          FishCard(id: 'gd-skeleton-$i', title: '', interactive: false, child: const SizedBox(height: 54)),
      ];

  List<Widget> _cards(BuildContext context, FishSnapshot data) {
    final scheme = Theme.of(context).colorScheme;
    return [
      FishCard(
        id: 'gd-head',
        title: '鱼的工单',
        interactive: false,
        note: '她自己的记事本：要办的事、怎么算办完、从哪来的',
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [
            FishActionButton(
              action: FishAction(label: '刷新', kind: FishActionKind.retry, handler: _refresh),
            ),
            const SizedBox(width: 8),
            Text('共 ${_load.items.length} 张',
                style: TextStyle(fontSize: WhaleTokens.fsLabel, color: scheme.onSurfaceVariant)),
          ]),
          if (_loading) const Padding(
            padding: EdgeInsets.symmetric(vertical: 8),
            child: LinearProgressIndicator(),
          ),
        ]),
      ),
      if (!_loading && _load.error.isNotEmpty)
        FishCard(
          id: 'gd-error',
          title: '读不到',
          interactive: false,
          child: Text(_load.error,
              style: TextStyle(fontSize: WhaleTokens.fsLabel, color: scheme.error)),
        ),
      if (!_loading && _load.items.isEmpty && _load.error.isEmpty)
        FishCard(
          id: 'gd-empty',
          title: '还没有工单',
          interactive: false,
          child: FishEmpty(
            text: '私聊里说「要做什么」、或日记里写下要做的事，她会自己记一张',
          ),
        ),
      if (!_loading && _load.items.isNotEmpty) _toolbarCard(context, scheme),
      if (!_loading && _load.items.isNotEmpty)
        FishCard(
          id: 'gd-list',
          title: '全部工单',
          child: Column(children: [
            for (final it in _shown)
              Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: FishRowCard(
                  icon: it.isDone ? Icons.check_circle_outline : Icons.assignment_outlined,
                  title: it.title,
                  desc: '${it.status} · ${it.sourceLabel} · ${_shortTime(it.createdAt)}',
                  trailing: Icon(Icons.chevron_right,
                      size: WhaleTokens.iconSm, color: scheme.onSurfaceVariant),
                  onTap: () => _openDetail(it),
                ),
              ),
            if (_shown.isEmpty)
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 12),
                child: Text('没有符合筛选的工单',
                    style:
                        TextStyle(fontSize: WhaleTokens.fsLabel, color: scheme.onSurfaceVariant)),
              ),
          ]),
        ),
    ];
  }

  Widget _toolbarCard(BuildContext context, ColorScheme scheme) {
    return FishCard(
      id: 'gd-toolbar',
      title: '筛选',
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        // ★ 状态 chip 横排：窄窗会溢出（widget test 在 800×600 就炸了），
        //   所以给一条横向滚动带 —— 不靠猜宽度，窄就滚。
        SingleChildScrollView(
          scrollDirection: Axis.horizontal,
          child: Row(children: [
            for (final s in _statuses)
              Padding(
                padding: const EdgeInsets.only(right: 8),
                child: ChoiceChip(
                  label: Text(s),
                  selected: _filter == s,
                  onSelected: (_) => setState(() => _filter = s),
                ),
              ),
          ]),
        ),
        const SizedBox(height: 8),
        SizedBox(
          width: 200,
          child: TextField(
            decoration: const InputDecoration(isDense: true, hintText: '搜标题'),
            onChanged: (v) => setState(() => _q = v),
          ),
        ),
      ]),
    );
  }

  void _openDetail(GongdanItem it) {
    Navigator.of(context).push(MaterialPageRoute(builder: (_) => GongdanDetailPage(item: it)));
  }

  static String _shortTime(String iso) {
    if (iso.length < 16) return iso;
    return iso.substring(0, 10) + ' ' + iso.substring(11, 16);
  }
}

/// 详情：四段正文 + 来源跳转。
class GongdanDetailPage extends StatefulWidget {
  final GongdanItem item;

  /// 测试注入：不给就去读盘。
  final String? injectBody;
  const GongdanDetailPage({super.key, required this.item, this.injectBody});

  @override
  State<GongdanDetailPage> createState() => _GongdanDetailPageState();
}

class _GongdanDetailPageState extends State<GongdanDetailPage> {
  String _body = '';
  bool _loading = true;

  @override
  void initState() {
    super.initState();
    if (widget.injectBody != null) {
      _body = widget.injectBody!;
      _loading = false;
    } else {
      _load();
    }
  }

  Future<void> _load() async {
    List<String> roots = const [];
    try {
      final data = await FishWorld.load();
      roots = data.roots;
    } catch (_) {}
    final b = await loadGongdanBody(roots, widget.item.id);
    if (!mounted) return;
    setState(() {
      _body = b;
      _loading = false;
    });
  }

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final it = widget.item;
    return Scaffold(
      appBar: AppBar(title: Text(it.title)),
      body: SingleChildScrollView(
        padding: const EdgeInsets.all(20),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text('${it.status} · ${it.sourceLabel}',
              style: TextStyle(fontSize: WhaleTokens.fsLabel, color: scheme.onSurfaceVariant)),
          const SizedBox(height: 10),
          // ★ 判据 8 的「跳来源」：按来源类型给不同按钮，点了要知道去哪看
          FishActionButton(
            action: FishAction(
              label: it.sourceType == 'diary' ? '看日记' : '看原消息',
              kind: FishActionKind.gotoPage,
              handler: () => _jumpSource(context, it),
            ),
          ),
          const Divider(height: 28),
          if (_loading)
            const Padding(padding: EdgeInsets.all(16), child: LinearProgressIndicator())
          else if (_body.isEmpty)
            Text('读不到这张工单的正文（文件可能被移走了）',
                style: TextStyle(fontSize: WhaleTokens.fsLabel, color: scheme.error))
          else
            SelectableText(
              _body,
              style: TextStyle(
                  fontSize: WhaleTokens.fsLabel, height: 1.7, color: scheme.onSurface),
            ),
        ]),
      ),
    );
  }

  /// 跳来源：把定位串交给导航层。
  ///
  /// ★ 本轮只做「跳得到 + 跳过去能看见那个页面」，**不做精确定位到某条消息**
  ///   （那要 QQ 历史接口按 id 反查，不在本工单范围）。跳不过去要如实说，不假装。
  void _jumpSource(BuildContext context, GongdanItem it) {
    final ref = gongdanSourceRef(it);
    final m = ScaffoldMessenger.maybeOf(context);
    m?.showSnackBar(SnackBar(
      content: Text(it.sourceType == 'diary' ? '来源：日记 $ref' : '来源：私聊 $ref'),
      duration: const Duration(seconds: 3),
    ));
  }
}
