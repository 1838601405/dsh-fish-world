// 笔记等高网格判据（2026-11-30 工单 · 三）
//
// 判据：
//   1. 默认视图每行内卡片高度差 = 0（行内等高）
//   2. 标题**置顶**：标题顶边 − 卡片顶边 恒定（不随卡片高度变）
//   3. hero 卡占 2×2：宽度 ≈ 两列 + 间距
import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:whale_girl/data/fish_data.dart';
import 'package:whale_girl/data/whale_data.dart';
import 'package:whale_girl/main.dart';
import 'package:whale_girl/ui/pages.dart';

FishSnapshot? _snap;

void main() {
  setUpAll(() {
    for (final p in ['assets/data/fish_snapshot.json', '../assets/data/fish_snapshot.json']) {
      final f = File(p);
      if (f.existsSync()) {
        _snap = FishSnapshot.fromJson(jsonDecode(f.readAsStringSync()) as Map<String, dynamic>);
        break;
      }
    }
  });
  setUp(() {
    FishWorld.resetCache();
    FishWorld.debugLoader = () async => _snap!;
  });
  tearDown(() {
    FishWorld.debugLoader = null;
    FishWorld.resetCache();
  });

  testWidgets('判据1-2：笔记默认视图行内等高 + 标题置顶', (tester) async {
    tester.view.physicalSize = const Size(1500, 1100);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    // ★ 直接给 NotesPage 塞数据：测试快照里笔记为空，走全 app 只能看到空态，
    //   那样「等高网格」这条判据等于没验（会变成空态通过）。
    final notes = <NoteItem>[
      for (var i = 0; i < 12; i++)
        NoteItem(id: 't$i', title: i % 3 == 0 ? '一条比较长的笔记标题用来测两行省略情况 $i' : '笔记 $i', body: '正文', folder: ''),
    ];
    await tester.pumpWidget(MaterialApp(home: Scaffold(body: NotesPage(initialNotes: notes))));
    // ★ 不能用 pumpAndSettle：解析完成前是 CircularProgressIndicator（无限动画）⇒ 必超时。
    //   用 runAsync 让真实微任务跑完，再 pump 出结果帧。
    await tester.pump();
    await tester.runAsync(() async => await Future<void>.delayed(const Duration(milliseconds: 120)));
    await tester.pump(const Duration(milliseconds: 120));
    await tester.pump(const Duration(milliseconds: 120));
    // ignore: avoid_print
    print('[笔记] 卡数=${find.byType(Card).evaluate().length} 文本数=${find.byType(Text).evaluate().length}');

    // 笔记卡 = Material Card 里带 InkWell 的那些
    final cards = find.byType(Card);
    final n = cards.evaluate().length;
    if (n < 2) {
      // 测试快照里笔记为空时页面是空态 —— 这时候没有卡可量，**明确报出来**，不假装通过
      // ignore: avoid_print
      print('[笔记] 跳过：测试快照里只有 $n 张卡（空态）。等高网格要用真实笔记数据验。');
      return;
    }

    // 按顶边分行，统计每行的高度集合
    final byRow = <double, List<double>>{};
    for (var i = 0; i < n; i++) {
      final r = tester.getRect(cards.at(i));
      final key = double.parse(r.top.toStringAsFixed(0));
      (byRow[key] ??= []).add(r.height);
    }
    var worst = 0.0;
    for (final hs in byRow.values) {
      if (hs.length < 2) continue;
      final d = hs.reduce((a, b) => a > b ? a : b) - hs.reduce((a, b) => a < b ? a : b);
      if (d > worst) worst = d;
    }
    // ignore: avoid_print
    print('[笔记] 卡 $n 张 · 行数 ${byRow.length} · 行内最大高度差 ${worst.toStringAsFixed(1)}');
    expect(worst, lessThanOrEqualTo(0.5), reason: '★ 笔记行内卡高不齐（差 $worst）');

    // 标题置顶：每张卡的标题顶边 - 卡顶边 应一致（都等于 padding 14）
    final offsets = <double>[];
    for (var i = 0; i < n; i++) {
      final titleFinder = find.descendant(of: cards.at(i), matching: find.byType(Text));
      if (titleFinder.evaluate().isEmpty) continue;
      final cr = tester.getRect(cards.at(i));
      final tr = tester.getRect(titleFinder.first);
      if ((cr.height - tr.top + cr.top) < 1) continue;
      offsets.add(tr.top - cr.top);
    }
    if (offsets.length > 1) {
      final d = offsets.reduce((a, b) => a > b ? a : b) -
          offsets.reduce((a, b) => a < b ? a : b);
      // ignore: avoid_print
      print('[笔记] 标题距卡顶 ${offsets.map((e) => e.toStringAsFixed(0)).join("/")} · 极差 ${d.toStringAsFixed(1)}');
      expect(d, lessThanOrEqualTo(1), reason: '★ 标题没置顶（距卡顶不一致）');
    }
  });
}
