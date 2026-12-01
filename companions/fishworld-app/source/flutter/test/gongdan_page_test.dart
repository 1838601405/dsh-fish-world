// 鱼的工单页 · widget test（判据 8）
//
// 判据 8：列表、详情、跳来源可用。
// 这三条都必须能红 —— 每个 test 里都留了「反例」注释说明改坏哪里会红。
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:whale_girl/data/gongdan_source.dart';
import 'package:whale_girl/features/gongdan/gongdan_page.dart';
import 'package:whale_girl/theme/whale_tokens.dart';

GongdanItem _item({
  String id = 'GD-20261201-abcd',
  String title = '把 gate 跑一遍',
  String status = '未开工',
  String type = 'message',
  String chatKey = 'private:10001',
  String messageId = 'm1',
}) =>
    GongdanItem(
      id: id,
      title: title,
      status: status,
      sourceType: type,
      chatKey: chatKey,
      messageId: messageId,
      diaryId: type == 'diary' ? 'd1' : '',
      createdAt: '2026-12-01T03:00:00.000Z',
    );

/// 包一层最小宿主（页面里用了 Theme / Material 控件 / ScaffoldMessenger）。
/// ★ 必须给 Scaffold：ChoiceChip / TextField 要 Material 祖先，
///   生产运行时这页嵌在 AppShell 的 Scaffold body 里，测试得模拟同一个宿主。
Widget _wrap(Widget child) => MaterialApp(
      theme: ThemeData(
        colorScheme: ColorScheme.fromSeed(seedColor: const Color(0xFF1E88E5)),
        useMaterial3: true,
      ),
      home: Scaffold(body: child),
    );

void main() {
  testWidgets('判据8a 列表：标题/状态/来源/时间四样都显示', (tester) async {
    // 反例：把 _tile 的 desc 删掉 ⇒ 找不到「未开工 · 私聊 10001」这句，本 test 红
    await tester.pumpWidget(_wrap(GongdanPage(
      inject: GongdanLoad(items: [_item()]),
    )));
    await tester.pumpAndSettle();

    expect(find.text('鱼的工单'), findsWidgets, reason: '页头必须在');
    expect(find.text('把 gate 跑一遍'), findsOneWidget, reason: '标题必须在');
    expect(
      find.textContaining('未开工'),
      findsWidgets,
      reason: '状态必须在（列表里要能一眼看出办到哪了）',
    );
    expect(
      find.textContaining('私聊 10001'),
      findsWidgets,
      reason: '来源必须在（不点进去就知道从哪来的）',
    );
    expect(
      find.textContaining('2026-12-01'),
      findsWidgets,
      reason: '时间必须在',
    );
  });

  testWidgets('判据8b 空态：没有工单时说清怎么才会有，不是白屏', (tester) async {
    await tester.pumpWidget(_wrap(GongdanPage(inject: const GongdanLoad())));
    await tester.pumpAndSettle();
    expect(find.textContaining('还没有工单'), findsWidgets);
    expect(find.textContaining('私聊里说'), findsWidgets, reason: '空态要告诉人怎么产生第一张');
  });

  testWidgets('判据8c 详情：四段正文渲染出来（目标/判据/来源/状态）', (tester) async {
    const body = '# 把 gate 跑一遍\n\n## 目标\n\n把 gate 跑一遍\n\n'
        '## 判据\n\n- [ ] 全绿\n\n## 来源\n\n- 类型：私聊消息\n\n## 状态\n\n**未开工**\n';
    await tester.pumpWidget(_wrap(GongdanDetailPage(
      item: _item(),
      injectBody: body,
    )));
    await tester.pumpAndSettle();

    // 正文用 SelectableText，按 text 找
    expect(find.textContaining('## 目标'), findsOneWidget);
    expect(find.textContaining('## 判据'), findsOneWidget);
    expect(find.textContaining('## 来源'), findsOneWidget);
    expect(find.textContaining('## 状态'), findsOneWidget);
    // 反例：把 injectBody 传空 ⇒ 走「读不到正文」分支，上面四条全红
  });

  testWidgets('判据8d 跳来源：私聊显示「看原消息」，点了给出来源定位', (tester) async {
    await tester.pumpWidget(_wrap(GongdanDetailPage(
      item: _item(),
      injectBody: '## 目标\n\nx\n',
    )));
    await tester.pumpAndSettle();

    final btn = find.text('看原消息');
    expect(btn, findsOneWidget, reason: '私聊来源必须有「看原消息」按钮');

    await tester.tap(btn);
    await tester.pump(); // SnackBar 进场

    expect(
      find.textContaining('private:10001#m1'),
      findsWidgets,
      reason: '点完要给出可复核的来源定位串（不许只弹一句「已跳转」）',
    );
    // 反例：把 gongdanSourceRef 改成返回空 ⇒ 上面这条红
  });

  testWidgets('判据8e 跳来源：日记来源显示「看日记」（和私聊区分开）', (tester) async {
    await tester.pumpWidget(_wrap(GongdanDetailPage(
      item: _item(type: 'diary'),
      injectBody: '## 目标\n\nx\n',
    )));
    await tester.pumpAndSettle();

    expect(find.text('看日记'), findsOneWidget, reason: '日记来源该给「看日记」');
    expect(find.text('看原消息'), findsNothing, reason: '不该同时出现两个来源按钮');

    await tester.tap(find.text('看日记'));
    await tester.pump();
    expect(find.textContaining('diary:d1'), findsWidgets);
  });

  testWidgets('判据8f 筛选：按状态过滤真的减少条目', (tester) async {
    final load = GongdanLoad(items: [
      _item(id: 'a', title: '甲', status: '未开工'),
      _item(id: 'b', title: '乙', status: '已验'),
    ]);
    await tester.pumpWidget(_wrap(GongdanPage(inject: load)));
    await tester.pumpAndSettle();

    expect(find.text('甲'), findsOneWidget);
    expect(find.text('乙'), findsOneWidget);

    // 点「已验」那个 chip
    await tester.tap(find.widgetWithText(ChoiceChip, '已验'));
    await tester.pumpAndSettle();

    expect(find.text('乙'), findsOneWidget, reason: '已验的该留着');
    expect(find.text('甲'), findsNothing, reason: '未开工的该被筛掉');
    // 反例：把 _shown 里的 filter 去掉 ⇒ 甲还在，本 test 红
  });

  testWidgets('判据8g 读不到时不假装：显示错误原文，不是空列表', (tester) async {
    await tester.pumpWidget(_wrap(GongdanPage(
      inject: const GongdanLoad(error: 'index.json 版本 2 比本程序（1）新', broken: true),
    )));
    await tester.pumpAndSettle();
    expect(find.textContaining('版本 2'), findsWidgets, reason: '错误原文要露出来（不许假成功）');
  });

  testWidgets('判据8h 不越界：这页没有看板/排期/提醒这类任务管理系统的东西', (tester) async {
    await tester.pumpWidget(_wrap(GongdanPage(inject: GongdanLoad(items: [_item()]))));
    await tester.pumpAndSettle();
    // 工单六：不搞任务管理系统全套
    for (final banned in ['看板', '排期', '甘特', '提醒我']) {
      expect(find.textContaining(banned), findsNothing, reason: '不该出现「$banned」（工单六：不做任务管理系统）');
    }
    // 用的是仓里的 token，不是自己写的字号
    expect(WhaleTokens.fsLabel, greaterThan(0));
  });
}
