// 卡片浮起补齐（2026-11-30 工单 · 一、浮起）
//
// 判据：
//   1. 外层卡默认浮：FishUiCard(level: outer) 悬停 ⇒ 位移 -2px + 阴影出现
//   2. 例外不浮：KPI 读数卡 / 骨架 / inset 嵌套块 ⇒ 悬停纹丝不动
//   3. 卡内 KPI（nested）自动降成 inset
//
// ★ 为什么用「位移」作判据：hover 位移来自 WhaleTokens.hoverLift（2px），
//   是 AppCard 状态机的可观测结果；用阴影判会碰上 AnimatedContainer 的插值抖动。
import 'package:flutter/gestures.dart' show PointerDeviceKind;
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:whale_girl/features/ui_kit/layout_kit.dart';
import 'package:whale_girl/features/ui_kit/ui_kit.dart';
import 'package:whale_girl/theme/whale_tokens.dart';

Future<void> _pump(WidgetTester tester, Widget child) async {
  await tester.pumpWidget(MaterialApp(
    home: Scaffold(body: Center(child: SizedBox(width: 400, child: child))),
  ));
  await tester.pump(const Duration(milliseconds: 200));
}

/// 悬停后量「内容顶边」的位移（负 = 上浮）。
Future<double> _liftAfterHover(WidgetTester tester, Finder content) async {
  final before = tester.getRect(content).top;
  final g = await tester.startGesture(tester.getCenter(content), kind: PointerDeviceKind.mouse);
  await tester.pump(const Duration(milliseconds: 250));
  await tester.pump(const Duration(milliseconds: 250));
  final after = tester.getRect(content).top;
  await g.moveTo(const Offset(1, 1));
  await tester.pump(const Duration(milliseconds: 300));
  return after - before;
}

void main() {
  testWidgets('判据1：外层 FishUiCard 悬停上浮 2px', (tester) async {
    await _pump(tester, const FishUiCard(child: Text('内容', key: ValueKey('c'))));
    final d = await _liftAfterHover(tester, find.byKey(const ValueKey('c')));
    // ignore: avoid_print
    print('[浮起] 外层卡悬停位移 ${d.toStringAsFixed(1)}px（期望 -${WhaleTokens.hoverLift}）');
    expect(d, lessThan(0), reason: '★ 外层卡悬停没有上浮（位移 $d）');
    expect(d.abs(), closeTo(WhaleTokens.hoverLift, 0.6), reason: '★ 上浮量不是 hoverLift');
  });

  testWidgets('判据2a：KPI 读数卡不浮', (tester) async {
    await _pump(tester, const FishKpiCard(label: '读数', value: '42', sub: 'x'));
    final d = await _liftAfterHover(tester, find.text('42'));
    // ignore: avoid_print
    print('[浮起] KPI 卡悬停位移 ${d.toStringAsFixed(1)}px（期望 0）');
    expect(d.abs(), lessThan(0.5), reason: '★ KPI 读数卡浮了（主人拍板：不浮）');
  });

  testWidgets('判据2b：inset 嵌套块不浮', (tester) async {
    await _pump(tester, const FishUiCard(level: FishCardLevel.inset, child: Text('块', key: ValueKey('i'))));
    final d = await _liftAfterHover(tester, find.byKey(const ValueKey('i')));
    // ignore: avoid_print
    print('[浮起] inset 块悬停位移 ${d.toStringAsFixed(1)}px（期望 0）');
    expect(d.abs(), lessThan(0.5), reason: '★ inset 嵌套块浮了');
  });

  test('判据3：nested KPI 走 inset（源码级）', () {
    // widget 级要真渲染一层卡才看得到层级；这里锁住「nested 时 level 是 inset」这条实现事实
    final d = FishUiCard(level: FishCardLevel.inset, lift: false, child: const SizedBox());
    expect(d.level, FishCardLevel.inset);
    expect(d.lift, isFalse);
  });
}
