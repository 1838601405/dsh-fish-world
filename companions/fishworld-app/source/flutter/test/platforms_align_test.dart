// 平台页收口（2026-11-28）· 【B】页头与内容左沿对齐
//
// 判据 5：1200 / 1500 / 1600 窗下，页头图标左沿 == 第一张卡左沿 ±1
// 判据 6：其他页不回归（1200 窗「鱼的记忆」页头 x == 页面区左沿 + pageGutter）
//
// 为什么单独一个文件：这两条属于【B】，和【A】的引导条判据分开提交。
import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:whale_girl/data/fish_data.dart';
import 'package:whale_girl/data/local_store_io.dart' as ls;
import 'package:whale_girl/features/ui_kit/ui_kit.dart';
import 'package:whale_girl/main.dart';
import 'package:whale_girl/ui/pages.dart';

FishSnapshot? _snapshot;

/// 本用例的「机器」（P2：引导条两个键落盘后，每条要给一个干净目录）
Directory? _storeDir;

File _snapshotFile() {
  for (final p in ['assets/data/fish_snapshot.json', '../assets/data/fish_snapshot.json']) {
    final f = File(p);
    if (f.existsSync()) return f;
  }
  throw StateError('找不到 assets/data/fish_snapshot.json');
}

void _desktop(WidgetTester tester, {required double width}) {
  tester.view.physicalSize = Size(width, 1000);
  tester.view.devicePixelRatio = 1.0;
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);
}

Finder _inPage(String text) =>
    find.descendant(of: find.byType(RoutePage), matching: find.text(text));

Future<void> _open(WidgetTester tester, String label) async {
  await tester.tap(find.text(label).first);
  await tester.pump();
  await tester.pump(const Duration(milliseconds: 50));
}

/// 保证停在 QQ·接入（一级/二级 tab 是全局状态，会被上一条测试带走）
Future<void> _ensureQqAccess(WidgetTester tester) async {
  if (_inPage('账号 mid').evaluate().isNotEmpty) {
    await tester.tap(find.text('QQ').first);
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));
  }
  for (var i = 0; i < 10; i++) {
    await tester.pump(const Duration(milliseconds: 50));
  }
}

double _headerIconX(WidgetTester tester) => tester
    .getTopLeft(find.descendant(
        of: find.byType(FishPageHeader), matching: find.byType(Icon)).first)
    .dx;

double _pageLeft(WidgetTester tester) => tester.getTopLeft(find.byType(RoutePage)).dx;

void main() {
  setUpAll(() {
    _snapshot = FishSnapshot.fromJson(
        jsonDecode(_snapshotFile().readAsStringSync()) as Map<String, dynamic>);
  });

  setUp(() {
    FishWorld.debugOverride = _snapshot;
    // ★ P2：引导条两个键已改成落盘（local_store）⇒ 每条一个空目录，等价「新机器」
    _storeDir = Directory.systemTemp.createTempSync('wg-align-');
    ls.useLocalStoreDirForTest(_storeDir!.path);
  });

  tearDown(() {
    FishWorld.debugOverride = null;
    FishWorld.resetCache();
    ls.writeLocal('fw.setup.hidden', '0');
    ls.writeLocal('fw.setup.collapsed', '0');
    try {
      _storeDir?.deleteSync(recursive: true);
    } catch (_) {}
  });

  for (final width in [1200.0, 1500.0, 1600.0]) {
    testWidgets('判据5（${width.toInt()} 窗）：页头图标左沿 == 第一张卡左沿 ±1', (tester) async {
      _desktop(tester, width: width);
      await tester.pumpWidget(const WhaleGirlApp());
      await tester.pump();
      await _open(tester, '鱼与世界');
      await _ensureQqAccess(tester);

      // 接入态第一块带边框的容器就是引导条（在 QQ 卡之前）
      final card = find.byKey(const ValueKey('setup-guide'));
      expect(card, findsOneWidget, reason: '接入态要有引导条（它就是第一张卡）');

      final hx = _headerIconX(tester);
      final cx = tester.getTopLeft(card).dx;
      expect((hx - cx).abs(), lessThanOrEqualTo(1),
          reason: '★ ${width.toInt()} 窗：页头图标 x=$hx，第一张卡 x=$cx，差 ${(hx - cx).abs()}px');
    });
  }

  testWidgets('判据6：1200 窗「鱼的记忆」页头左沿 == 页面区左沿 + pageGutter（其他页不回归）', (tester) async {
    _desktop(tester, width: 1200);
    await tester.pumpWidget(const WhaleGirlApp());
    await tester.pump();
    await _open(tester, '鱼的记忆');
    await tester.pump();
    for (var i = 0; i < 10; i++) {
      await tester.pump(const Duration(milliseconds: 50));
    }

    // 记忆页是 1680 路由，1200 窗下容器撑满 ⇒ 页头图标 x 应该正好是
    // 「页面区左沿 + pageGutter(16)」。改 RoutePage 结构时若把 Column 弄得不撑满，这里立刻红。
    final expected = _pageLeft(tester) + 16;
    final actual = _headerIconX(tester);
    expect((actual - expected).abs(), lessThanOrEqualTo(1),
        reason: '★ 记忆页页头 x=$actual，期望 $expected（页面区左沿 + 16）');
  });
}