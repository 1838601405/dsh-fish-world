// B 类判据（2026-11-28 全站排查）：同一行里的卡，**底边要对齐**。
//
// 为什么量 Rect 而不是看图：1px 的差眼睛看不出来，而卡的 Rect 是确定的数。
// 规则：同一行（top 相同 ±1）有 ≥2 张卡时，bottom 极差 ≤1px；否则算命中。
//
// ★ 两个已知的「故意不齐」，不算命中：
//   · 鱼的记忆 —— 瀑布流（masonry）布局，两列各自往下排，底边本来就不该齐；
//   · 总览 —— bento 网格要求「卡片有大小差」，同行不同高是设计。
//   这两页仍然量，只报数不断言。
//
// ★ 量哪一层：`fishPageBody` 会把 FishCard 拆开重装（另包 SizedBox + buildPanel），
//   所以 FishCard 不在渲染树里；按各页真实的卡片实现取
//   `FishUiCard`（fish_common 那条路）与 `AppCard`（card_kit 那条路）。
import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:whale_girl/data/fish_data.dart';
import 'package:whale_girl/features/fish_collections.dart';
import 'package:whale_girl/features/fish_diary.dart';
import 'package:whale_girl/features/fish_growth.dart';
import 'package:whale_girl/features/fish_memory.dart';
import 'package:whale_girl/features/fish_overview.dart';
import 'package:whale_girl/features/fish_status.dart';
import 'package:whale_girl/features/fish_wishes.dart';
import 'package:whale_girl/features/ui_kit/ui_kit.dart';
import 'package:whale_girl/ui/card_kit.dart';

FishSnapshot? _snapshot;

File _snapshotFile() {
  for (final p in ['assets/data/fish_snapshot.json', '../assets/data/fish_snapshot.json']) {
    final f = File(p);
    if (f.existsSync()) return f;
  }
  throw StateError('找不到 assets/data/fish_snapshot.json');
}

const double kWinW = 1500;
const double kWinH = 2400;

List<Rect> _rectsOf(WidgetTester tester, Finder f) {
  final out = <Rect>[];
  for (final e in f.evaluate()) {
    final rb = e.renderObject;
    if (rb is RenderBox && rb.hasSize && rb.attached) {
      out.add(rb.localToGlobal(Offset.zero) & rb.size);
    }
  }
  return out;
}

/// 去掉「被别的卡整个包住」的卡（嵌套卡不算同一行的两列）。
List<Rect> _outerOnly(List<Rect> rects) {
  bool same(Rect a, Rect b) => (a.left - b.left).abs() <= 1 && (a.top - b.top).abs() <= 1 && (a.width - b.width).abs() <= 1 && (a.height - b.height).abs() <= 1;
  bool inside(Rect a, Rect b) => a != b && a.left >= b.left - 1 && a.right <= b.right + 1 && a.top >= b.top - 1 && a.bottom <= b.bottom + 1;
  final out = <Rect>[];
  for (final r in rects) {
    if (rects.any((o) => same(o, r) && !identical(o, r)) && out.any((o) => same(o, r))) continue; // 同位置重复只留一张
    if (rects.any((o) => inside(r, o))) continue;
    out.add(r);
  }
  return out;
}

({int rows, double worst, String detail}) _spread(List<Rect> rects) {
  final rows = <int, List<Rect>>{};
  for (final r in rects) {
    rows.putIfAbsent(r.top.round(), () => <Rect>[]).add(r);
  }
  var worst = 0.0;
  var multi = 0;
  final details = <String>[];
  for (final g in rows.values) {
    if (g.length < 2) continue;
    multi++;
    g.sort((a, b) => a.left.compareTo(b.left));
    final lo = g.map((r) => r.bottom).reduce((a, b) => a < b ? a : b);
    final hi = g.map((r) => r.bottom).reduce((a, b) => a > b ? a : b);
    if (hi - lo > worst) worst = hi - lo;
    if (hi - lo > 1) {
      details.add('row@${g.first.top.toStringAsFixed(0)}: '
          'w=[${g.map((r) => r.width.toStringAsFixed(0)).join(',')}] '
          'h=[${g.map((r) => r.height.toStringAsFixed(0)).join(',')}] '
          'bottom=[${g.map((r) => r.bottom.toStringAsFixed(0)).join(',')}] 差${(hi - lo).toStringAsFixed(1)}');
    }
  }
  return (rows: multi, worst: worst, detail: details.join(' ; '));
}

void main() {
  setUpAll(() {
    _snapshot = FishSnapshot.fromJson(
        jsonDecode(_snapshotFile().readAsStringSync()) as Map<String, dynamic>);
  });
  setUp(() => FishWorld.debugOverride = _snapshot);
  tearDown(() {
    FishWorld.debugOverride = null;
    FishWorld.resetCache();
  });

  Future<({int rows, double worst, int cards, String detail})> measure(WidgetTester tester, Widget page, double winW) async {
    tester.view.physicalSize = Size(winW, kWinH);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    await tester.pumpWidget(MaterialApp(home: Scaffold(body: page)));
    for (var i = 0; i < 6; i++) {
      await tester.pump(const Duration(milliseconds: 200));
    }
    // 两套卡片实现都收（有的页走 fish_common，有的页走 card_kit）
    final all = <Rect>[
      ..._rectsOf(tester, find.byType(FishUiCard)),
      ..._rectsOf(tester, find.byType(AppCard)),
    ];
    final outer = _outerOnly(all);
    final s = _spread(outer);
    return (rows: s.rows, worst: s.worst, cards: outer.length, detail: s.detail);
  }

  final pages = <String, Widget Function()>{
    '总览': () => const FishOverviewPage(),
    '鱼的日记': () => const FishDiaryPage(),
    '鱼的请求': () => const FishWishesPage(),
    '鱼的成长': () => const FishGrowthPage(),
    '鱼的状态': () => const FishStatusPage(),
    '鱼的收藏': () => const FishCollectionsPage(),
  };

  // ★ 两个口径都要量（2026-11-29 复核加）：
  //   1500 = 无侧栏时的内容宽（本测试直接 pump 页面）；
  //   1260 = **真机 1500 窗的内容区宽**（窗 1500 − 侧栏 240）—— 布局的列数阈值
  //   （960 / 1200 / 1600）在这两个宽度下选的可能不是同一个分支，只测 1500 等于没测真机口径。
  for (final width in [1500.0, 1260.0]) {
    for (final entry in pages.entries) {
      testWidgets('${entry.key} @${width.toInt()}：同一行的卡底边极差 ≤1px', (tester) async {
        final m = await measure(tester, entry.value(), width);
        // ignore: avoid_print
        print('[B] ${entry.key} @${width.toInt()}：${m.cards} 张卡 · 多卡行 ${m.rows} 行 · '
            '最差底边差 ${m.worst.toStringAsFixed(1)}px${m.detail.isEmpty ? '' : ' · ' + m.detail}');
        expect(m.cards, greaterThan(0), reason: '★ ${entry.key} 一张卡都没量到 ⇒ 先确认为什么不渲染');
        expect(m.worst, lessThanOrEqualTo(1),
            reason: '★ ${entry.key} @${width.toInt()}：同行底边差 ${m.worst}px（>1，命中 B 类）');
      });
    }
  }

  // 鱼的记忆是瀑布流：量一下但不要求齐（并列出来，证明「不齐」是布局性质不是坏了）
  testWidgets('鱼的记忆（瀑布流，只报数）：不再要求两列底边齐', (tester) async {
    tester.view.physicalSize = const Size(kWinW, kWinH);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    await tester.pumpWidget(const MaterialApp(home: Scaffold(body: FishMemoryPage())));
    for (var i = 0; i < 6; i++) {
      await tester.pump(const Duration(milliseconds: 200));
    }
    final rects = _outerOnly(_rectsOf(tester, find.byType(AppCard)));
    // ignore: avoid_print
    print('[B] 鱼的记忆：${rects.length} 张卡（瀑布流，底边不要求齐）');
    expect(rects, isNotEmpty, reason: '★ 记忆页一张卡都没量到');
  });
}
