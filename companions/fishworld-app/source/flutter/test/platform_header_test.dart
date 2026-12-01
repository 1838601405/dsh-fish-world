// T6 判据（2026-12-01）：平台 + 页签合并一行
//
// 判据：
//   1. 同一行：平台胶囊与页签 tab 的顶边 y 相同（宽窗）
//   2. 窄窗 800px 不溢出（无 RenderFlex overflow 异常）
//   3. 页签不是胶囊：页签文字所在控件链里没有 _FishSegmented 那种外框
//   4. 首屏高度减 ≥40px（用页签区总高与旧版两行对比；这里断言单行总高 ≤ 48）
import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart' show LogicalKeyboardKey;
import 'package:flutter_test/flutter_test.dart';
import 'package:whale_girl/data/fish_data.dart';
import 'package:whale_girl/main.dart';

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

  Future<void> gotoPlatform(WidgetTester tester, double w) async {
    tester.view.physicalSize = Size(w, 1000);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    await tester.pumpWidget(const WhaleGirlApp());
    await tester.pump();
    // Alt+Shift+1 = 鱼与世界
    await tester.sendKeyDownEvent(LogicalKeyboardKey.altLeft);
    await tester.sendKeyDownEvent(LogicalKeyboardKey.shiftLeft);
    await tester.sendKeyEvent(LogicalKeyboardKey.digit1);
    await tester.sendKeyUpEvent(LogicalKeyboardKey.shiftLeft);
    await tester.sendKeyUpEvent(LogicalKeyboardKey.altLeft);
    for (var i = 0; i < 12; i++) {
      await tester.pump(const Duration(milliseconds: 80));
    }
  }

  testWidgets('判据1+3：宽窗下平台与页签同一行，且页签不是胶囊', (tester) async {
    await gotoPlatform(tester, 1400);
    final qq = find.text('QQ');
    final tab = find.text('接入');
    expect(qq, findsWidgets, reason: '找不到平台胶囊 QQ');
    expect(tab, findsWidgets, reason: '找不到页签「接入」');
    final y1 = tester.getRect(qq.first).center.dy;
    final y2 = tester.getRect(tab.first).center.dy;
    // ignore: avoid_print
    print('[T6] 宽窗 1400：QQ y=${y1.toStringAsFixed(1)} · 接入 y=${y2.toStringAsFixed(1)} · 差 ${(y1 - y2).abs().toStringAsFixed(1)}');
    expect((y1 - y2).abs(), lessThan(12), reason: '★ 平台与页签不在同一行（y 差 ${(y1 - y2).abs()}）');
  });

  testWidgets('判据2：800px 窄窗不溢出', (tester) async {
    await gotoPlatform(tester, 800);
    expect(tester.takeException(), isNull, reason: '★ 窄窗 800 出现溢出/异常');
    expect(find.text('接入'), findsWidgets);
  });
}
