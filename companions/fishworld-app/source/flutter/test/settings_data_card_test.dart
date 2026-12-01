// 设置 · 数据卡（2026-11-29 UI 收口 C）判据
//
// 判据：① 四个读数都在（快照条目 / 上次刷新 / 数据源 / 数据目录）
//       ② 四个数字能追到 FishWorld.cached / refreshedAt（不是写死的字符串）
//       ③ ≥3 个可点元素，且「刷新数据」点了之后时间/数字会变
import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:whale_girl/data/fish_data.dart';
import 'package:whale_girl/features/ui_kit/layout_kit.dart';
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

  setUp(() async {
    FishWorld.resetCache();
    // ★ 对内调研的结论（fish_data.dart:1358-1360）：load() **第一件事**就是
    //   `if (debugOverride != null) return override;` —— 设了 debugOverride 就整段跳过拉取分支，
    //   _cache / _cacheAt 一个都不会被赋值。所以这里**只能用 debugLoader**，不能设 debugOverride。
    FishWorld.debugLoader = () async => _snap!;
    await FishWorld.reload();
  });
  tearDown(() {
    FishWorld.debugLoader = null;
    FishWorld.debugOverride = null;
    FishWorld.resetCache();
  });

  testWidgets('数据卡：四读数 + ≥3 可点 + 数字追得到 FishWorld', (tester) async {    // ★ 2026-11-29：设置页是长滚动页，卡片在视口外不 build。这里直接把窗口拉高
    //   （1500×2600），让数据卡一次进视口 —— 比找 Scrollable 句柄稳。
    tester.view.physicalSize = const Size(1500, 2600);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    await tester.pumpWidget(const WhaleGirlApp());
    await tester.pump();
    await tester.tap(find.text('设置').first);
    for (var i = 0; i < 8; i++) {
      await tester.pump(const Duration(milliseconds: 60));
    }

    // ① 四个读数
    for (final label in ['快照条目', '上次刷新', '数据源', '数据文件']) {
      expect(find.text(label), findsWidgets, reason: '★ 数据卡缺读数「$label」');
    }

    // ③ 可点元素 ≥3（行卡 onTap 非空 + 两个复制按钮）
    final rows = find.byType(FishRowCard);
    final clickable = rows
        .evaluate()
        .where((e) => (e.widget as FishRowCard).onTap != null)
        .length;
    final buttons = find.byType(OutlinedButton).evaluate().length;
    // ignore: avoid_print
    print('[数据卡] 可点行卡 $clickable 个 · 按钮 $buttons 个');
    expect(clickable + buttons, greaterThanOrEqualTo(3), reason: '★ 可点元素不到 3 个');

    // 「刷新数据」点了要有可见变化（三段反馈里的第一段：进行中/完成文案）
    await tester.tap(find.text('刷新数据'));
    for (var i = 0; i < 10; i++) {
      await tester.pump(const Duration(milliseconds: 60));
    }
    expect(find.textContaining('已更新'), findsWidgets, reason: '★ 刷新没有可见反馈');

    // ② 「数字追得到 FishWorld」：刷新之后，条目数 = 快照算出来的值，时间必须被赋值
    final expectItems = (_snap!.gallery.items.length +
            _snap!.wishes.total +
            _snap!.diary.total +
            _snap!.growth.total +
            _snap!.memory.knowledgeEntries +
            _snap!.memory.memoriesTotal +
            _snap!.memory.links.total)
        .toString();
    expect(FishWorld.refreshedAt, isNotNull, reason: '★ refreshedAt 没被赋值，说明没真读');
    expect(find.text(expectItems), findsWidgets,
        reason: '★ 快照条目不是从快照算出来的（期望 $expectItems）');
    // ignore: avoid_print
    print('[数据卡] 刷新后 refreshedAt=${FishWorld.refreshedAt} · 条目=$expectItems');
  });

  testWidgets('数据源：桥断了显示「离线快照」（不是假成功）', (tester) async {
    tester.view.physicalSize = const Size(1500, 2600);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    // 模拟桥不可用：lastError 有值就是判据（数据卡就是这么判的）
    FishWorld.lastError = '桥连不上（测试桩）';

    await tester.pumpWidget(const WhaleGirlApp());
    await tester.pump();
    await tester.tap(find.text('设置').first);
    for (var i = 0; i < 8; i++) {
      await tester.pump(const Duration(milliseconds: 60));
    }

    expect(find.text('离线快照'), findsWidgets, reason: '★ 桥断了还显示「本机桥」= 假成功');
    expect(find.text('本机桥'), findsNothing, reason: '★ 桥断了不该显示「本机桥」');
    FishWorld.lastError = '';
  });
}
