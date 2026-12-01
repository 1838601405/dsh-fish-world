// 收藏版式回退判据（2026-11-30 工单 · 二）
//
// 判据：
//   1. 1280 窗内：图库列数 ≥ 7（11-25 那版密度）
//   2. 标签是**横排胶囊**（可换行），不是左侧竖排行
//   3. 底部有计数卡（「图 N 张」「M 条链接」）
import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:whale_girl/data/fish_data.dart';
import 'package:whale_girl/main.dart';

FishSnapshot? _snap;

File? _snapFile() {
  for (final p in ['assets/data/fish_snapshot.json', '../assets/data/fish_snapshot.json']) {
    final f = File(p);
    if (f.existsSync()) return f;
  }
  return null;
}

void main() {
  setUpAll(() {
    final f = _snapFile();
    if (f != null) {
      _snap = FishSnapshot.fromJson(jsonDecode(f.readAsStringSync()) as Map<String, dynamic>);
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

  testWidgets('判据1-3：1280 窗 7 列 + 胶囊横排 + 底部计数卡', (tester) async {
    tester.view.physicalSize = const Size(1280, 1000);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    await tester.pumpWidget(const WhaleGirlApp());
    await tester.pump();
    await tester.tap(find.text('鱼的收藏').first);
    for (var i = 0; i < 12; i++) {
      await tester.pump(const Duration(milliseconds: 80));
    }

    // ① 列数：量同一行里图块的个数（顶边相同即同一行）
    final tiles = find.byType(AspectRatio);
    final rows = <double, int>{};
    for (var i = 0; i < tiles.evaluate().length; i++) {
      final top = tester.getRect(tiles.at(i)).top.toStringAsFixed(0);
      rows[double.parse(top)] = (rows[double.parse(top)] ?? 0) + 1;
    }
    final maxRow = rows.isEmpty ? 0 : rows.values.reduce((a, b) => a > b ? a : b);
    // ignore: avoid_print
    print('[收藏] 图块 ${tiles.evaluate().length} 个 · 单行最多 $maxRow 个 · 行数 ${rows.length}');
    expect(maxRow, greaterThanOrEqualTo(7), reason: '★ 1280 窗列数 < 7（版式没回退到 11-25 密度）');

    // ② 标签胶囊：应出现「全部 N」这类带计数的胶囊
    expect(find.textContaining('全部 '), findsWidgets, reason: '★ 找不到「全部 N」胶囊');
    expect(find.textContaining('未分类'), findsWidgets, reason: '★ 找不到「未分类」胶囊');

    // ③ 底部计数卡
    expect(find.textContaining('图 '), findsWidgets, reason: '★ 底部计数卡「图 N 张」不见了');
    expect(find.textContaining('条链接'), findsWidgets, reason: '★ 底部计数卡「M 条链接」不见了');
  });
}
