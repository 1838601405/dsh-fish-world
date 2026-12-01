// 切页不闪 / 不卡（2026-11-29 工单）· 阶段二判据：保活 + 轮询跟随可见性
//
// 判据 3：切走再回来 —— 滚动偏移、二级 tab 都还在（不 dispose、不重跑 initState）
// 判据 3b：页面不可见时 12s 轮询停
// 判据 4b：9 页都访问一遍后的进程内存增量（超阈值要退「最近 N 页」）
//
// ★ 为什么用真外壳（WhaleGirlApp）而不是单独 pump 页面：
//   保活是 **AppShell** 的事；单独 pump 页面永远是新实例，判据 3 会假红/假绿。
import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:whale_girl/data/fish_data.dart';
import 'package:whale_girl/features/fish_memory.dart';
import 'package:whale_girl/features/qq/fish_qq.dart';
import 'package:whale_girl/main.dart';
import 'package:whale_girl/ui/pages.dart';

FishSnapshot? _snapshot;

File _snapshotFile() {
  for (final p in ['assets/data/fish_snapshot.json', '../assets/data/fish_snapshot.json']) {
    final f = File(p);
    if (f.existsSync()) return f;
  }
  throw StateError('找不到 assets/data/fish_snapshot.json');
}

Future<void> _open(WidgetTester tester, String label) async {
  await tester.tap(find.text(label).first);
  await tester.pump();
  await tester.pump(const Duration(milliseconds: 50));
}

Future<void> _settle(WidgetTester tester) async {
  for (var i = 0; i < 8; i++) {
    await tester.pump(const Duration(milliseconds: 60));
  }
}

Finder _inPage(String text) =>
    find.descendant(of: find.byType(RoutePage), matching: find.text(text));

/// 鱼的记忆页里「真的能滚」的那个 Scrollable（树里可能还有 maxScrollExtent=0 的）。
/// ★ 不用 drag：那个页里有瀑布流 + 多个嵌套滚动，drag 命中哪个不确定；
///   这里直接把 position 推过去 —— 判据要的是「这个 position 能不能活过切页」。
ScrollableState _scrollableOf(WidgetTester tester) {
  for (final e in find
      .descendant(of: find.byType(FishMemoryPage), matching: find.byType(Scrollable))
      .evaluate()) {
    final st = (e as StatefulElement).state as ScrollableState;
    if (st.position.maxScrollExtent > 0) return st;
  }
  throw StateError('鱼的记忆页没有可滚的 Scrollable —— 判据 3 的前置不成立');
}

void main() {
  setUpAll(() {
    _snapshot = FishSnapshot.fromJson(
        jsonDecode(_snapshotFile().readAsStringSync()) as Map<String, dynamic>);
  });

  setUp(() {
    FishWorld.resetCache();
    FishWorld.debugOverride = _snapshot;
  });

  tearDown(() {
    FishWorld.debugOverride = null;
    FishWorld.resetCache();
  });

  testWidgets('判据3：切走再回来 —— 滚动偏移和二级 tab 都还在', (tester) async {
    tester.view.physicalSize = const Size(1500, 1000);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    await tester.pumpWidget(const WhaleGirlApp());
    await tester.pump();

    // ① 二级 tab：鱼与世界 → 切到「空间」二级
    await _open(tester, '鱼与世界');
    await _settle(tester);
    await tester.tap(_inPage('空间').first);
    await _settle(tester);
    expect(_inPage('QQ 空间'), findsOneWidget, reason: '前置：二级 tab 要真的切到空间');

    // ② 切走再回来
    await _open(tester, '鱼的记忆');
    await _settle(tester);
    await _open(tester, '鱼与世界');
    await _settle(tester);
    expect(_inPage('QQ 空间'), findsOneWidget, reason: '★ 二级 tab 被重置回「接入」了（页面被销毁重生）');

    // ③ 滚动偏移：鱼的记忆 滚一段再切走切回
    await _open(tester, '鱼的记忆');
    await _settle(tester);
    final scroll0 = _scrollableOf(tester);
    scroll0.position.jumpTo(scroll0.position.maxScrollExtent > 200 ? 200 : scroll0.position.maxScrollExtent);
    await tester.pump();
    await _settle(tester);
    final before = _scrollableOf(tester).position.pixels;
    expect(before, greaterThan(0), reason: '前置：得先真的滚起来（否则 0 == 0 是假绿）');

    await _open(tester, '鱼的成长');
    await _settle(tester);
    await _open(tester, '鱼的记忆');
    await _settle(tester);
    final after = _scrollableOf(tester).position.pixels;
    // ignore: avoid_print
    print('[判据3] 滚动偏移：切走前 $before · 回来后 $after');
    expect(after, before, reason: '★ 滚动位置被重置了（页面没保活）');
  });

  testWidgets('判据3b：页面不可见时 12s 轮询必须停', (tester) async {
    tester.view.physicalSize = const Size(1500, 1000);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    await tester.pumpWidget(const WhaleGirlApp());
    await tester.pump();
    debugQqPollCount = 0;

    // ① 可见时：推进 25 秒，应该跑到 2 次轮询（12s / 24s）
    await _open(tester, '鱼与世界');
    await _settle(tester);
    for (var i = 0; i < 25; i++) {
      await tester.pump(const Duration(seconds: 1));
    }
    final visiblePolls = debugQqPollCount;
    expect(visiblePolls, greaterThanOrEqualTo(2), reason: '★ 可见时 12s 轮询没跑起来（前置没成立）');

    // ② 切走：推进 40 秒，轮询必须一次都不跑
    await _open(tester, '鱼的记忆');
    await _settle(tester);
    final base = debugQqPollCount;
    for (var i = 0; i < 40; i++) {
      await tester.pump(const Duration(seconds: 1));
    }
    final hiddenPolls = debugQqPollCount - base;
    // ignore: avoid_print
    print('[判据3b] 可见时 25s 轮询 $visiblePolls 次 · 隐藏 40s 轮询 $hiddenPolls 次');
    expect(hiddenPolls, 0, reason: '★ 隐藏期间还在每 12s 打桥（$hiddenPolls 次）');
    expect(tester.takeException(), isNull);
  });

  testWidgets('判据4b：9 页都访问一遍后的进程内存增量', (tester) async {
    tester.view.physicalSize = const Size(1500, 1000);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    final rss0 = ProcessInfo.currentRss;
    await tester.pumpWidget(const WhaleGirlApp());
    await tester.pump();
    for (final label in ['总览', '鱼的日记', '鱼的请求', '鱼的成长', '鱼的记忆', '鱼的状态', '鱼的收藏', '鱼的设定', '鱼与世界']) {
      await _open(tester, label);
      await _settle(tester);
    }
    // 结束前切回一个没有定时器的页，避免「Timer still pending」
    await _open(tester, '鱼的记忆');
    await _settle(tester);
    final rss1 = ProcessInfo.currentRss;
    final deltaMb = (rss1 - rss0) / (1024 * 1024);
    // ignore: avoid_print
    print('[判据4b] 访问 9 页后 RSS：${(rss0 / 1048576).toStringAsFixed(1)}MB → '
        '${(rss1 / 1048576).toStringAsFixed(1)}MB（增量 ${deltaMb.toStringAsFixed(1)}MB）');
    // 阈值：150MB。超了就按工单退「最近 N 页保活」（N=5），不改别处。
    expect(deltaMb, lessThan(150),
        reason: '★ 9 页保活吃掉 ${deltaMb.toStringAsFixed(0)}MB（阈值 150）—— 该退最近 N 页了');
  });
}
