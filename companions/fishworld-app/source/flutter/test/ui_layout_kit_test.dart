// 平台页布局组件（2026-11-29 工单）· 三个组件的判据
//
// ① KPI 行：4 张等宽、数字同一字号（≥20）、数字基线一致
// ② 行卡：同段行高极差 ≤1；只有可点的行有 hover（有 GestureDetector + 手型光标）
// ③ 组标题：右侧组操作与内容右沿对齐
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:whale_girl/features/ui_kit/layout_kit.dart';
import 'package:whale_girl/theme/whale_tokens.dart';

Widget _host(Widget child, {double width = 1100}) {
  return MaterialApp(
    theme: buildWhaleDarkTheme(),
    home: Scaffold(
      body: Center(
        child: SizedBox(width: width, child: SingleChildScrollView(child: child)),
      ),
    ),
  );
}

double _fontSize(WidgetTester t, Finder f) =>
    t.widget<Text>(f).style!.fontSize!;

void main() {
  testWidgets('KPI 行：4 张等宽 · 数字同字号（≥20）· 基线一致', (tester) async {
    tester.view.physicalSize = const Size(1500, 900);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    await tester.pumpWidget(_host(const FishKpiRow(cards: [
      FishKpiCard(label: '协议端', value: '运行中', sub: 'OneBot 3000'),
      FishKpiCard(label: '登录', value: '已登录', sub: '小鲸鱼'),
      FishKpiCard(label: '今日收发', value: '14 / 3', sub: '收 / 发'),
      FishKpiCard(label: '心跳', value: '刚刚', sub: '插件在跑'),
    ])));
    await tester.pump();

    final cards = find.byType(FishKpiCard);
    expect(cards, findsNWidgets(4));

    // ① 等宽
    final widths = [for (var i = 0; i < 4; i++) tester.getSize(find.byType(FishKpiCard).at(i)).width];
    final wMin = widths.reduce((a, b) => a < b ? a : b);
    final wMax = widths.reduce((a, b) => a > b ? a : b);
    // ignore: avoid_print
    print('[KPI] 四张卡宽=${widths.map((e) => e.toStringAsFixed(1)).join('/')} 极差=${(wMax - wMin).toStringAsFixed(2)}');
    expect(wMax - wMin, lessThanOrEqualTo(1), reason: '★ 四张卡不等宽');

    // ② 同字号且 ≥20（可读性底线：整页视觉落点）
    final values = ['运行中', '已登录', '14 / 3', '刚刚'];
    final sizes = [for (final v in values) _fontSize(tester, find.text(v))];
    // ignore: avoid_print
    print('[KPI] 数字字号=${sizes.join('/')}');
    expect(sizes.toSet().length, 1, reason: '★ 四张卡数字字号不一致');
    expect(sizes.first, greaterThanOrEqualTo(20), reason: '★ 数字字号 <20，没有视觉落点');

    // ③ 基线一致（同一行四张卡，数字顶边 y 极差 ≤1）
    final ys = [for (final v in values) tester.getTopLeft(find.text(v)).dy];
    final yMin = ys.reduce((a, b) => a < b ? a : b);
    final yMax = ys.reduce((a, b) => a > b ? a : b);
    // ignore: avoid_print
    print('[KPI] 数字顶边 y=${ys.map((e) => e.toStringAsFixed(1)).join('/')} 极差=${(yMax - yMin).toStringAsFixed(2)}');
    expect(yMax - yMin, lessThanOrEqualTo(1), reason: '★ 四张卡数字不在同一条基线上');
  });

  testWidgets('行卡：同段行高极差 ≤1；只有可点的行有 hover', (tester) async {
    tester.view.physicalSize = const Size(1500, 900);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    var tapped = 0;
    await tester.pumpWidget(_host(Column(children: [
      for (var i = 0; i < 3; i++)
        FishRowCard(
          icon: Icons.check_circle_outline,
          title: '可点行 $i',
          desc: '说明 $i · 一段比较长的说明文字用来验证不会把行撑高',
          trailing: const Text('打开'),
          onTap: () => tapped++,
        ),
      for (var i = 0; i < 2; i++)
        const FishRowCard(icon: Icons.info_outline, title: '纯展示行', desc: '只读的一行'),
    ])));
    await tester.pump();

    final rows = find.byType(FishRowCard);
    expect(rows, findsNWidgets(5));
    final heights = [for (var i = 0; i < 5; i++) tester.getSize(find.byType(FishRowCard).at(i)).height];
    final hMin = heights.reduce((a, b) => a < b ? a : b);
    final hMax = heights.reduce((a, b) => a > b ? a : b);
    // ignore: avoid_print
    print('[行卡] 五行高=${heights.map((e) => e.toStringAsFixed(1)).join('/')} 极差=${(hMax - hMin).toStringAsFixed(2)}');
    expect(hMax - hMin, lessThanOrEqualTo(1), reason: '★ 同段行高不齐');

    // 可点行：有 GestureDetector + 手型光标
    final clickable = find.ancestor(of: find.text('可点行 0'), matching: find.byType(FishRowCard));
    expect(find.descendant(of: clickable, matching: find.byType(GestureDetector)), findsWidgets);
    final cursor = tester
        .widgetList<MouseRegion>(find.descendant(of: clickable, matching: find.byType(MouseRegion)))
        .map((m) => m.cursor)
        .toList();
    expect(cursor.contains(SystemMouseCursors.click), isTrue, reason: '★ 可点的行没有手型光标');

    // 纯展示行：不许有 GestureDetector（没有 hover、也不能点）
    final readonly = find.ancestor(of: find.text('只读的一行'), matching: find.byType(FishRowCard));
    expect(find.descendant(of: readonly, matching: find.byType(GestureDetector)), findsNothing,
        reason: '★ 纯展示行挂了手势 = 假可点');

    await tester.tap(find.text('可点行 0'));
    expect(tapped, 1);
  });

  testWidgets('组标题：右侧组操作与内容右沿对齐', (tester) async {
    tester.view.physicalSize = const Size(1500, 900);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    await tester.pumpWidget(_host(Container(
      key: const ValueKey('section-box'),
      child: FishSection(
        title: '协议端配置',
        note: '改完点保存',
        actions: [
          TextButton(onPressed: () {}, child: const Text('测试连接')),
          TextButton(onPressed: () {}, child: const Text('保存')),
        ],
        child: const SizedBox(height: 40),
      ),
    )));
    await tester.pump();

    final box = tester.getRect(find.byKey(const ValueKey('section-box')));
    // ★ 量按钮本体，不量文字：TextButton 自带左右内边距，量文字会永远差 12px（踩过）
    final save = tester.getRect(find.widgetWithText(TextButton, '保存'));
    // ignore: avoid_print
    print('[组标题] 内容右沿=${box.right} 最后一个动作右沿=${save.right} 差=${(box.right - save.right).abs().toStringAsFixed(2)}');
    expect((box.right - save.right).abs(), lessThanOrEqualTo(1), reason: '★ 组操作没贴右沿');
    // 标题在左
    expect(tester.getRect(find.text('协议端配置')).left, lessThan(box.left + 2));
    // 动作顺序：测试连接在保存左边
    expect(tester.getRect(find.text('测试连接')).right, lessThanOrEqualTo(save.left + 1));
    expect(WhaleTokens.fsBody, 12);
  });
}
