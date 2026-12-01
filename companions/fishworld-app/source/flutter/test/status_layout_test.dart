// 鱼的状页布局判据（2026-11-28 工单）。
//
// 工单【四、判据】里每一条能量化的都写成断言，不靠肉眼：
//   ① 一屏之内至少出现一次多列并排（改动前是零次）
//   ② 生理与心理视觉成对：同排、等高、同构
//   ③ 记得的事默认 2 条，高度与另两张齐平
//   ④ 三列卡底边对齐
//   ⑤ label:value 的 value 贴卡片右边缘（**防退化**：旧布局也贴右，见下）
//   ⑥ 脚注比正文弱一档（fsSmall + 55% muted）
//   ⑦ 1200 / 1600 两档 + 中间宽度一档，三列不挤、不溢出
//
// 宽度口径（真窗口 → 本测试的 Size）：
//   窗口 W ⇒ 减 240 侧栏（app_shell.dart 的 Sidebar(width: 240)）= 页面区
//          ⇒ 再减页面两侧各 16 gutter（WhaleTokens.pageGutter）= 内容宽。
//   本文件不给页面装侧栏，所以 Size 直接取「页面区」：
//     窗口 1200 → 页面区 960 → 内容 928（三列各 301.3）
//     窗口 1600 → 页面区 1360 → 内容 1328（三列各 434.7）
//     ★ 2026-11-28 更正：以前把 1360 当成「内容宽」写，多了两侧各 16 gutter。
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:whale_girl/data/fish_data.dart';
import 'package:whale_girl/features/fish_status.dart';
import 'package:whale_girl/features/ui_kit/ui_kit.dart';
import 'package:whale_girl/theme/whale_tokens.dart';

import 'status_fixture.dart';

/// 卡片外框（FishUiCard 就是卡片本体，标题在它身上）。
Finder card(String title) =>
    find.byWidgetPredicate((w) => w is FishUiCard && w.title == title);

/// 卡片内部的某个东西（同名文字在别处也出现时靠它定位）。
Finder inCard(String title, Finder matching) =>
    find.descendant(of: card(title), matching: matching);

Rect rectOf(WidgetTester tester, Finder f) {
  expect(f, findsOneWidget, reason: '找不到唯一的目标：$f');
  return tester.getRect(f);
}

/// 页面两侧 gutter（`fishPageBody` 的 SingleChildScrollView padding）。
const double kPageGutter = 16.0;

Future<void> pumpStatus(WidgetTester tester, Size size, {FishSnapshot? snapshot}) async {
  tester.view.physicalSize = size;
  tester.view.devicePixelRatio = 1.0;
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);
  FishWorld.debugOverride = snapshot ?? statusFixture();
  addTearDown(() => FishWorld.debugOverride = null);
  await tester.pumpWidget(MaterialApp(
    theme: buildWhaleDarkTheme(),
    home: const Scaffold(body: FishStatusPage()),
  ));
  await tester.pump(const Duration(milliseconds: 100));
}

void expectTrio(WidgetTester tester) {
  final physio = rectOf(tester, card('生理状态'));
  final mind = rectOf(tester, card('心理状态'));
  final notes = rectOf(tester, card('记得的事'));

  // ② 同排：三张的顶边在一条线上
  expect((physio.top - mind.top).abs(), lessThan(0.5), reason: '生理/心理不在同一行');
  expect((notes.top - physio.top).abs(), lessThan(0.5), reason: '记得的事没跟另两张同排');

  // ④ 等高 + 底边对齐（stretch 生效；没退化成 IntrinsicHeight 的各算各的）
  expect((physio.height - mind.height).abs(), lessThan(0.5), reason: '生理/心理不等高');
  expect((notes.height - physio.height).abs(), lessThan(0.5), reason: '记得的事高度没齐平');
  expect((physio.bottom - notes.bottom).abs(), lessThan(0.5), reason: '底边没对齐');

  // ① 并排：三张同宽、横向不重叠（不是「上下堆着但 top 碰巧一样」）
  expect((physio.width - mind.width).abs(), lessThan(0.5), reason: '三列不等宽');
  expect((mind.width - notes.width).abs(), lessThan(0.5), reason: '三列不等宽');
  expect(mind.left, greaterThan(physio.right), reason: '生理/心理横向重叠 ⇒ 没并排');
  expect(notes.left, greaterThan(mind.right), reason: '心理/记得的事横向重叠 ⇒ 没并排');
  expect(physio.left, greaterThanOrEqualTo(0), reason: '第一列跑到屏幕外');
}

/// 卡片内容区的左右内缩：FishUiCard 的 padding 16 + 描边 1 + AppCard 外层 1 ⇒ 18。
///
/// ★ 2026-11-30：FishUiCard 接上 hover 后，描边与位移改由外层 AppCard 画；
///   `tester.getRect(FishUiCard)` 与文字之间实测差 **18**（探针量出来的，不是算的）。
const double kCardContentInset = 18.0;

void main() {
  // Size = 页面区宽（本文件不给页面装侧栏），见文件头「宽度口径」。
  const cases = <String, Size>{
    '窗口 1200（页面区 960 / 内容 928）': Size(960, 900),
    '窗口 1600（页面区 1360 / 内容 1328）': Size(1360, 900),
  };

  for (final entry in cases.entries) {
    testWidgets('三列并排 + 等高 + 底边对齐 · ${entry.key}', (tester) async {
      await pumpStatus(tester, entry.value);
      expect(tester.takeException(), isNull, reason: '${entry.key} 渲染时抛异常');
      expectTrio(tester);

      final physio = rectOf(tester, card('生理状态'));
      // ① 一屏之内：三列这一行要落在首屏里（窗口可视高度 900）
      final notes = rectOf(tester, card('记得的事'));
      expect(notes.bottom, lessThanOrEqualTo(entry.value.height),
          reason: '三列这一行被挤到首屏之外了（底部 ${notes.bottom} > 窗口高 ${entry.value.height}）');
      // ⑦ 不挤：每列至少 260，否则 4 字标签 + 值就没地方站了
      expect(physio.width, greaterThanOrEqualTo(260),
          reason: '三列太挤：每列只有 ${physio.width}');

      // ★ 整行卡（心情 / 鱼的想法 / 最近记录）的宽度 = 内容宽（页面区 − 两侧 gutter）。
      //   这条同时把「1100 上限只在更宽的窗口才被突破」钉成可复核的数字：
      //   1200 窗口 928 < 1100（和改动前一样宽），1600 窗口 1328 > 1100（比原来的 1100 宽）。
      final contentWidth = entry.value.width - kPageGutter * 2;
      final mood = rectOf(tester, card('她此刻的心情'));
      expect(mood.width, closeTo(contentWidth, 0.5),
          reason: '整行卡宽 ${mood.width} ≠ 内容宽 $contentWidth（页面两侧各 $kPageGutter gutter）');
    });

    // ★ 本条是**防退化**，不是这次改动的证据：旧的「label 84 + 进度条 + value 固定 70」
    //   也是贴右的（值本来就靠右）。这轮真正改掉的是那条 2px 进度条 —— 只有截图看得出，
    //   所以这里补一条正反断言把它钉住（见下「进度条」）。
    testWidgets('value 贴卡片右边缘（防退化：旧布局也绿）· ${entry.key}', (tester) async {
      await pumpStatus(tester, entry.value);

      // 四个值两两不同，且都只出现在这张卡里 ⇒ 能定位到具体那一个 Text
      final checks = <String, ({String card, String value})>{
        '记录活跃': (card: '生理状态', value: '12 条'),
        '连续记录': (card: '生理状态', value: '5 天'),
        '成长进度': (card: '心理状态', value: '33%'),
        '知识库': (card: '心理状态', value: '3200 条'),
      };
      for (final e in checks.entries) {
        final k = e.key;
        final box = rectOf(tester, card(e.value.card));
        final v = rectOf(tester, inCard(e.value.card, find.text(e.value.value)));
        final edge = box.right - kCardContentInset;
        expect((v.right - edge).abs(), lessThan(1.0),
            reason: '「$k」的值没贴右边缘：值右 ${v.right}，卡片内容区右边 $edge');
        expect(v.right, greaterThan(box.center.dx), reason: '「$k」的值还在左半边');
        // label 在左边，两者不重叠
        final label = rectOf(tester, inCard(e.value.card, find.text(k)));
        expect(label.right, lessThan(v.left), reason: '「$k」的标签和值撞上了');
        // 不折行：标签是一行（Ahem 字宽 = 字号，12px × 4 字）
        expect(label.height, lessThan(24), reason: '「$k」的标签折行了');
      }

      // ⑤ 四条右边缘齐成一条线（等宽数字 + 同边距）
      final box = rectOf(tester, card('生理状态'));
      final a = rectOf(tester, inCard('生理状态', find.text('12 条')));
      final b = rectOf(tester, inCard('生理状态', find.text('5 天')));
      expect((a.right - b.right).abs(), lessThan(0.5), reason: '同一张卡里两个值的右边缘没对齐');
      expect(a.right, lessThanOrEqualTo(box.right - kCardContentInset + 1));

      // 进度条确实没了：生理 / 心理里不该再出现 FractionallySizedBox；
      // 而「最近记录」本来就用它画条形（阳性对照，证明这个匹配器找得到）。
      for (final t in ['生理状态', '心理状态']) {
        expect(find.descendant(of: card(t), matching: find.byType(FractionallySizedBox)), findsNothing,
            reason: '「$t」里还有进度条（FractionallySizedBox）');
      }
      expect(find.descendant(of: card('最近记录'), matching: find.byType(FractionallySizedBox)), findsWidgets,
          reason: '阳性对照失败：最近记录本来就该有条形，说明这个断言找错了目标');
    });

    testWidgets('记得的事：默认 2 条 + 展开全文 · ${entry.key}', (tester) async {
      await pumpStatus(tester, entry.value);

      expect(find.textContaining('规矩一'), findsOneWidget);
      expect(find.textContaining('规矩二'), findsOneWidget);
      expect(find.textContaining('规矩三'), findsNothing, reason: '默认应该只露 2 条');
      expect(find.textContaining('按天更新'), findsNothing,
          reason: '正文里的小标题跟卡名重复，不该再显示一遍');
      expect(find.text('展开全文'), findsOneWidget);

      // 卡内滚动要有滚动条（展开后能看出「下面还有」，不是只靠滚轮猜）
      expect(find.descendant(of: card('记得的事'), matching: find.byType(Scrollbar)), findsOneWidget,
          reason: '记得的事没有滚动条');

      // ★ 按钮「紧跟正文」，不许被压到卡底：内容只有 2 条时，
      //   按钮底边到卡底应该留着明显的空白（> 40px）。这条会抓住
      //   「又用回流式 Expanded 把按钮顶到最底下」那种回退。
      final notesBox = rectOf(tester, card('记得的事'));
      final btn = rectOf(tester, find.widgetWithText(TextButton, '展开全文'));
      expect(notesBox.bottom - btn.bottom, greaterThan(40),
          reason: '「展开全文」贴到卡底了（${notesBox.bottom - btn.bottom}px）：正文和按钮之间被撑开一大片空白');

      // 展开后高度不变（三列必须等高），条目都出来了
      final before = rectOf(tester, card('记得的事'));
      await tester.tap(find.text('展开全文'));
      await tester.pump(const Duration(milliseconds: 300));
      expect(find.textContaining('规矩三'), findsOneWidget);
      expect(find.text('收起'), findsOneWidget);
      final after = rectOf(tester, card('记得的事'));
      expect((after.height - before.height).abs(), lessThan(0.5),
          reason: '展开把这张卡撑高了 ⇒ 同一行另外两张会跟着变形');
      expectTrio(tester);
    });

    testWidgets('脚注比正文弱一档 · ${entry.key}', (tester) async {
      await pumpStatus(tester, entry.value);

      final muted = WhaleTokens.fishMutedFor(Brightness.dark);
      for (final foot in ['用记录活跃度代替传感器', '成长、记忆、知识、愿望都是可核对的量']) {
        final t = tester.widget<Text>(find.textContaining(foot));
        expect(t.style!.fontSize, WhaleTokens.fsSmall, reason: '脚注字号没收到 fsSmall');
        expect(t.style!.color, muted, reason: '脚注颜色没收到 55% muted');
      }
      // 正文（指标行标签）比脚注强：字号大一档、颜色不是 muted
      final label = tester.widget<Text>(find.text('记录活跃'));
      expect(label.style!.fontSize, greaterThan(WhaleTokens.fsSmall));
      expect(label.style!.color, isNot(muted), reason: '正文跟脚注同色 ⇒ 分不出「内容」和「解释」');
    });
  }

  // ⑦ 中间宽度：页面区 760 ⇒ 内容 728 ⇒ 三列各 234.7。
  //   这一档之前没验过（判据只跑了 928 / 1328），而它正好在「列宽 ≤ 260」的门槛下面。
  //   期望：仍然并排、不溢出、标签用省略号兜底不折行、值仍然贴右。
  testWidgets('中间宽度（页面区 760 / 内容 728）三列仍成立且不溢出', (tester) async {
    await pumpStatus(tester, const Size(760, 900));
    expect(tester.takeException(), isNull, reason: '页面区 760 溢出');
    expectTrio(tester);

    const contentWidth = 760 - kPageGutter * 2; // 728
    const colWidth = (contentWidth - 24) / 3; // 234.7
    final physio = rectOf(tester, card('生理状态'));
    expect(physio.width, closeTo(colWidth, 1.0), reason: '三列没有均分（实测 ${physio.width}，应约 $colWidth）');

    final v = rectOf(tester, inCard('生理状态', find.text('12 条')));
    final box = physio;
    expect((v.right - (box.right - kCardContentInset)).abs(), lessThan(1.0),
        reason: '中间宽度下值没贴右边缘');
    final label = rectOf(tester, inCard('生理状态', find.text('记录活跃')));
    expect(label.height, lessThan(24), reason: '中间宽度下标签折行了');
  });

  // 无条目标记的正文：整段算一条，但**不许把【记得的事·按天更新】那行标题再顶出来**
  // （卡名已经叫「记得的事」了 —— 标题重复是这一轮反复在修的那一类）。
  testWidgets('记得的事：正文没有 "- " 条目时整段显示，但不重复【…】标题', (tester) async {
    await pumpStatus(tester, const Size(1280, 900),
        snapshot: statusFixture(
          statusText: '【记得的事·按天更新】\n今天在把状态页排成三列，顺手把脚注压到底边。',
        ));

    expect(find.textContaining('按天更新'), findsNothing, reason: '正文把【…】小标题又显示了一遍');
    expect(find.textContaining('今天在把状态页排成三列'), findsOneWidget);
    expect(find.text('展开全文'), findsNothing, reason: '只有一条，不该出现展开入口');
  });

  testWidgets('窄屏（390）三列退回竖排，且三张仍然等高', (tester) async {
    await pumpStatus(tester, const Size(390, 844));

    // ★ 390 宽下 **hero 卡**本身会溢出（`_Mini` 那一行的 3 个数字，实测溢出 217px）。
    //   这是改动前就有的、且工单【五】明确说 hero 另开一条 ⇒ 本单不碰它。
    //   这里只把它的异常消费掉，并确认三列这一行自己的排布是对的。
    tester.takeException();

    final physio = rectOf(tester, card('生理状态'));
    final mind = rectOf(tester, card('心理状态'));
    final notes = rectOf(tester, card('记得的事'));
    // 竖排：三张各自占满整行、依次往下
    expect(physio.width, greaterThan(330), reason: '窄屏没退回单列（宽度 ${physio.width}）');
    expect(mind.top, greaterThanOrEqualTo(physio.bottom), reason: '窄屏还在并排');
    expect(notes.top, greaterThanOrEqualTo(mind.bottom), reason: '窄屏还在并排');
    // 竖排时三张仍然等高（同一行高）
    expect((physio.height - notes.height).abs(), lessThan(0.5));
    expect(physio.height, 250);
  });
}