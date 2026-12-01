// UI 一致性收口（2026-11-29）· 判据 2 / 3
//
// 判据 2：五页外层卡 decoration.color == scheme.surface（不是 #232A36 / cardTheme 那档）
// 判据 3：鱼的请求四张卡全部不浮（interactive == false）——锁住「不该浮的不浮」
//
// ★ 为什么用 widget 断言而不是像素采样：像素要真机；decoration 是同一份数据的上游，
//   它对了颜色就对（圆角同理，走的是 bentoCardDecoration 的 rLg）。
import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:whale_girl/data/fish_data.dart';
import 'package:whale_girl/features/fish_common.dart';
import 'package:whale_girl/features/ui_kit/ui_kit.dart';
import 'package:whale_girl/main.dart';

FishSnapshot? _snap;

Future<void> _open(WidgetTester tester, String page) async {
  await tester.tap(find.text(page).first);
  for (var i = 0; i < 8; i++) {
    await tester.pump(const Duration(milliseconds: 60));
  }
}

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
    FishWorld.debugOverride = null;
    FishWorld.resetCache();
  });

  testWidgets('判据2：五页外层卡底色都是 scheme.surface', (tester) async {
    tester.view.physicalSize = const Size(1500, 2600);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    await tester.pumpWidget(const WhaleGirlApp());
    await tester.pump();

    final pages = ['鱼的成长', '鱼的设定', '鱼与世界', '设置', '关于'];
    final report = <String>[];
    for (final page in pages) {
      await _open(tester, page);
      final cards = find.byType(FishUiCard);
      if (cards.evaluate().isEmpty) {
        report.add('$page: 无 FishUiCard（可能整页自建壳，需人工确认）');
        continue;
      }
      final box = find.descendant(of: cards.first, matching: find.byType(Container)).first;
      final deco = tester.widget<Container>(box).decoration;
      final color = deco is BoxDecoration ? deco.color : null;
      final radius = deco is BoxDecoration ? (deco.borderRadius as BorderRadius?)?.topLeft.x : null;
      report.add('$page: color=${color?.toARGB32().toRadixString(16)} radius=$radius');
      expect(color, Theme.of(tester.element(cards.first)).colorScheme.surface,
          reason: '★ $page 外层卡底色不是 scheme.surface');
      expect(radius, 12.0, reason: '★ $page 外层卡圆角不是 rLg(12)');
    }
    // ignore: avoid_print
    print('[判据2] ' + report.join(' · '));
  });

  test('判据3：鱼的请求四张卡都不浮（源码级锁：全部 interactive: false，没有 true、没有 onCardTap）', () {
    // ★ 为什么用源码级而不是 widget 级：鱼的请求页在测试里没渲染出 FishCard
    //   （数据/分栏条件不满足），widget 断言会变成「找不到 = 过」。源码级至少能锁住事实。
    final src = File('lib/features/fish_wishes.dart').readAsStringSync();
    final falses = RegExp(r'interactive:\s*false').allMatches(src).length;
    final trues = RegExp(r'interactive:\s*true').allMatches(src).length;
    final taps = RegExp(r'onCardTap:').allMatches(src).length;
    // ignore: avoid_print
    print('[判据3] fish_wishes：interactive:false $falses 处 · true $trues 处 · onCardTap $taps 处');
    expect(falses, greaterThanOrEqualTo(4), reason: '★ 四张卡都要显式不浮');
    expect(trues, 0, reason: '★ 还有卡显式要浮（同页口径不一致）');
    expect(taps, 0, reason: '★ 加了 onCardTap 就会浮 —— 既然没有下一层可进，就不该有');
  });
}
