// 工单「鱼与世界 · 页 tab 分层」判据（2026-11-28）：
//   · 一级 tab 只有 QQ / B站 两项
//   · 切到 B站 时看不到 QQ 的二级项（接入 / 空间 / 规则）
//   · 「对人的记录」不在这一页，挪到「鱼的记忆」页且能打开
//   · 页头已是页面名唯一出现处（页面区内：鱼与世界 / 鱼的日记 / 鱼的记忆 各一次）
//
// 注：侧栏会列出所有页面名，所以「同屏只出现一次页面名」的判定要限定在
// RoutePage（页头 + 内容）之内，不能把左侧导航算进去。
import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:whale_girl/data/fish_data.dart';
import 'package:whale_girl/features/qq/fish_qq.dart';
import 'package:whale_girl/main.dart';
import 'package:whale_girl/ui/fish_nav.dart';
import 'package:whale_girl/ui/pages.dart';
import 'package:whale_girl/ui/sidebar.dart';

late FishSnapshot _snapshot;

File _snapshotFile() {
  for (final path in const [
    'assets/data/fish_snapshot.json',
    'flutter/assets/data/fish_snapshot.json',
  ]) {
    final f = File(path);
    if (f.existsSync()) return f;
  }
  throw StateError('找不到 fish_snapshot.json（cwd=${Directory.current.path}）');
}

Future<void> _open(WidgetTester tester, String label) async {
  await tester.tap(find.byKey(ValueKey('nav-' + label)));
  await tester.pump();
  await tester.pump();
}

void _desktop(WidgetTester tester) {
  tester.view.physicalSize = const Size(1500, 1000);
  tester.view.devicePixelRatio = 1.0;
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);
}

/// 页面区（RoutePage 之内，不含侧栏）里某段文字出现的次数。
Finder _inPage(String text) =>
    find.descendant(of: find.byType(RoutePage), matching: find.text(text));

void main() {
  setUpAll(() {
    _snapshot = FishSnapshot.fromJson(
        jsonDecode(_snapshotFile().readAsStringSync()) as Map<String, dynamic>);
  });

  setUp(() {
    // 页面测试统一用打包快照，不打本机桥（测试环境没有桥）。
    FishWorld.debugOverride = _snapshot;
  });

  tearDown(() {
    FishWorld.debugOverride = null;
    FishWorld.resetCache();
  });

  testWidgets('鱼与世界：一级只 QQ/B站，切 B站 看不到 QQ 二级，对人的记录已挪走',
      (tester) async {
    _desktop(tester);
    await tester.pumpWidget(const WhaleGirlApp());
    await tester.pump();
    await _open(tester, '鱼与世界');

    // 页头是页面名在页面区的唯一出现处
    expect(_inPage('鱼与世界'), findsOneWidget);
    // 一级：只有两项
    expect(_inPage('QQ'), findsOneWidget);
    expect(_inPage('B站'), findsOneWidget);
    // 二级（QQ 默认接入）：接入 / 名单 / 空间 / 规则（2026-11-29 从 3 个变 4 个）
    expect(_inPage('接入'), findsOneWidget);
    expect(_inPage('名单'), findsOneWidget);
    expect(_inPage('空间'), findsOneWidget);
    expect(_inPage('规则'), findsOneWidget);
    // 「对人的记录」不许留在这页
    expect(_inPage('对人的记录'), findsNothing);

    // 切到 B站：QQ 的二级项全部消失，换成 B站 自己的三个二级（原来 B站 没有二级）
    await tester.tap(find.text('B站'));
    await tester.pump();
    await tester.pump();
    expect(_inPage('接入'), findsNothing);
    expect(_inPage('名单'), findsNothing);
    expect(_inPage('空间'), findsNothing);
    expect(_inPage('规则'), findsNothing);
    expect(_inPage('账号'), findsWidgets, reason: '★ B站 要有「账号」二级');
    expect(_inPage('状态'), findsOneWidget);
    expect(_inPage('能力开关'), findsOneWidget);
    // B站 · 账号 是首屏：KPI 行要有落点（工单判据 3）
    expect(_inPage('账号 mid'), findsOneWidget);
    // B站 选中后仍只有两个一级项，页面名仍只一次
    expect(_inPage('QQ'), findsOneWidget);
    expect(_inPage('B站'), findsOneWidget);
    expect(_inPage('鱼与世界'), findsOneWidget);
  });

  testWidgets('对人的记录挪到「鱼的记忆」页且能打开', (tester) async {
    _desktop(tester);
    await tester.pumpWidget(const WhaleGirlApp());
    await tester.pump();
    await _open(tester, '鱼的记忆');

    // 页头是页面名在页面区的唯一出现处
    expect(_inPage('鱼的记忆'), findsOneWidget);
    // 记忆页有「对人的记录」页签
    expect(_inPage('对人的记录'), findsOneWidget);
    // 点进去，面板渲染出来
    await tester.tap(_inPage('对人的记录'));
    await tester.pump();
    await tester.pump();
    expect(find.byType(FishPersonRecords), findsOneWidget);
  });

  testWidgets('鱼的日记：页头是页面名在页面区的唯一出现处', (tester) async {
    _desktop(tester);
    await tester.pumpWidget(const WhaleGirlApp());
    await tester.pump();
    await _open(tester, '鱼的日记');
    expect(_inPage('鱼的日记'), findsOneWidget);
  });

  testWidgets('FishNav.focus 的 opener 机制（机制测试，不依赖真实 UI 入口）', (tester) async {
    _desktop(tester);
    await tester.pumpWidget(const WhaleGirlApp());
    await tester.pump();
    await _open(tester, '鱼与世界');

    // ★ 2026-11-28 平台页收口【C】走主案：**保留 openers 机制**，这条测试改成机制测试。
    //
    //   原来的测法是「停在 B站 → focus qq.whitelist → 断言切回 QQ·接入」。
    //   它隐含依赖「首次引导里的『去添加』按钮」作为真实入口 ——
    //   但引导条现在只在 QQ·接入 下渲染，从 B站 跨 tab 跳这条路径在真实 UI 上**不存在**了。
    //   所以这里自己注册一个 opener，只验证「focus 会调起注册过的 opener」这一机制。
    //   交付单会注明：当前没有真实 UI 入口调这个 opener。
    var opened = 0;
    FishNav.registerOpener('qq.whitelist', () { opened++; });
    FishNav.focus(NavRoute.platforms, 'qq.whitelist');
    for (var i = 0; i < 12; i++) {
      await tester.pump(const Duration(milliseconds: 100));
    }
    expect(opened, greaterThan(0), reason: '★ focus 要能调起注册过的 opener');

    // 清掉 FishNav 定位成功后的 1s 高亮计时器，避免 teardown 报 pending timer
    await tester.pump(const Duration(milliseconds: 1200));
  });
}
