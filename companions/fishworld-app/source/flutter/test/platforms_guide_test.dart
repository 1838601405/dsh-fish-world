// 平台页收口（2026-11-28）· 引导条三态 + opener 机制
//
// 判据编号对齐工单【四】：
//   1 B站 页没有引导条
//   2 QQ·接入 有引导条；收起态卡片高度 ≤40
//   3 4/4 完成态不渲染
//   4 点 × 后消失（重 pump 仍消失）；设置页恢复入口点一下 → 回页面又出现
//   C opener 机制测试（主案：保留机制，断言 focus 能调起注册过的 opener）
import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:whale_girl/data/fish_data.dart';
import 'package:whale_girl/data/local_store_io.dart' as ls;
import 'package:whale_girl/features/ui_kit/setup_checklist.dart';
import 'package:whale_girl/main.dart';
import 'package:whale_girl/ui/pages.dart';

FishSnapshot? _snapshot;

/// 本用例的「机器」：一个空临时目录 = 新装一台机器。
///
/// ★ P2 起引导条那两个键是**落盘**的（local_store），所以每个用例必须换一个干净目录，
///   否则上一条留下的 hidden=1 会把下一条的引导条一起关掉（串味）。
Directory? _storeDir;

/// 模拟「重启程序」：清掉 local_store 的内存缓存，逼它**重新读一次盘**。
void _reloadFromDisk() => ls.useLocalStoreDirForTest(_storeDir!.path);

File _snapshotFile() {
  for (final p in ['assets/data/fish_snapshot.json', '../assets/data/fish_snapshot.json']) {
    final f = File(p);
    if (f.existsSync()) return f;
  }
  throw StateError('找不到 assets/data/fish_snapshot.json');
}

void _desktop(WidgetTester tester, {double width = 1500}) {
  tester.view.physicalSize = Size(width, 1000);
  tester.view.devicePixelRatio = 1.0;
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);
}

/// 页面区（RoutePage 之内，不含侧栏）里某段文字出现的次数。
Finder _inPage(String text) =>
    find.descendant(of: find.byType(RoutePage), matching: find.text(text));

Future<void> _open(WidgetTester tester, String label) async {
  await tester.tap(find.text(label).first);
  await tester.pump();
  await tester.pump(const Duration(milliseconds: 50));
}

/// 让 setup_checklist 的 _loadDesktop 跑完（桥会失败，但要等它 setState）
Future<void> _settle(WidgetTester tester) async {
  for (var i = 0; i < 10; i++) {
    await tester.pump(const Duration(milliseconds: 50));
  }
}

/// 保证停在 QQ·接入。
///
/// ★ 为什么需要：一级/二级 tab 的选择是全局状态，上一条测试停在 B站 时
///   下一条 `_open('鱼与世界')` 打开的就是 B站 页 —— 引导条当然找不到。
///   （踩过：判据 1 通过、判据 2 却找不到，就是这条污染。）
Future<void> _ensureQqAccess(WidgetTester tester) async {
  // ★ 2026-11-29：B站 现在也有二级了，「鱼与 B站」那张大卡标题已不存在。
  //   改用 B站·账号 页独有的 KPI 标签当「我在 B站」的标记。
  if (_inPage('账号 mid').evaluate().isNotEmpty) {
    await tester.tap(find.text('QQ').first);
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));
  }
  await _settle(tester);
}

int _pumpSeq = 0;

/// 单独 pump 引导条（用 debugSteps 造状态，不依赖桥）
///
/// ★ 每次给新 key：同类型 widget 复用 State 时 initState 不重跑，
///   `_steps` 还停在上一份 —— 判据 3 会因此假绿/假红。
Future<void> _pumpChecklist(
  WidgetTester tester, {
  required List<({String title, String desc, bool done})> steps,
}) async {
  await tester.pumpWidget(MaterialApp(
    home: Scaffold(
      body: SingleChildScrollView(
        child: FishSetupChecklist(key: ValueKey('cl-${_pumpSeq++}'), debugSteps: steps),
      ),
    ),
  ));
  await tester.pump();
}

List<({String title, String desc, bool done})> _steps(int doneCount, int total) => [
      for (var i = 0; i < total; i++)
        (title: '步骤${i + 1}', desc: '说明${i + 1}', done: i < doneCount),
    ];

void main() {
  setUpAll(() {
    _snapshot = FishSnapshot.fromJson(
        jsonDecode(_snapshotFile().readAsStringSync()) as Map<String, dynamic>);
  });

  setUp(() {
    FishWorld.debugOverride = _snapshot;
    // 引导条两个键已落盘（P2）⇒ 每条一个空的临时 store 目录，等价「新机器」
    _storeDir = Directory.systemTemp.createTempSync('wg-guide-');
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

  // ─────────── 判据 1 ───────────
  testWidgets('判据1：B站 页没有「开始使用鱼的世界」', (tester) async {
    _desktop(tester);
    await tester.pumpWidget(const WhaleGirlApp());
    await tester.pump();
    await _open(tester, '鱼与世界');
    await _ensureQqAccess(tester);

    // 接入页先确认它确实渲染了（否则下面 B站 的 findsNothing 是假绿）
    expect(_inPage('开始使用鱼的世界'), findsOneWidget, reason: 'QQ·接入 下应该有引导条');

    await tester.tap(find.text('B站'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));
    await _settle(tester);

    expect(_inPage('账号 mid'), findsOneWidget, reason: '确实切到了 B站（账号二级的 KPI）');
    expect(_inPage('开始使用鱼的世界'), findsNothing, reason: '★ B站 下不许有引导条');
  });

  // ─────────── 判据 2 ───────────
  testWidgets('判据2：QQ·接入 有引导条；收起态卡片高度 ≤40', (tester) async {
    _desktop(tester);
    await tester.pumpWidget(const WhaleGirlApp());
    await tester.pump();
    await _open(tester, '鱼与世界');
    await _ensureQqAccess(tester);
    expect(_inPage('开始使用鱼的世界'), findsOneWidget);

    // 收起态：用 debugSteps 单独造（真实页面的收起要经过点按，判据 4 覆盖）
    ls.writeLocal('fw.setup.collapsed', '1');
    await _pumpChecklist(tester, steps: _steps(4, 6));

    final bar = find.byKey(const ValueKey('setup-guide-collapsed'));
    expect(bar, findsOneWidget, reason: '收起态要渲染成一行');
    final h = tester.getSize(bar).height;
    expect(h, lessThanOrEqualTo(40), reason: '★ 收起态卡片高度 $h 超过 40');
    // 收起态要写清进度
    expect(find.text('开始使用鱼的世界 · 4/6'), findsOneWidget);
  });

  // ─────────── 判据 3 ───────────
  testWidgets('判据3：4/4 全部完成 → 不渲染（不是收成一条）', (tester) async {
    _desktop(tester);

    // 先确认同一组件在未完成时是会渲染的（防假绿）
    await _pumpChecklist(tester, steps: _steps(3, 4));
    expect(find.text('开始使用鱼的世界'), findsOneWidget);

    // 4/4
    await _pumpChecklist(tester, steps: _steps(4, 4));
    expect(find.text('开始使用鱼的世界'), findsNothing, reason: '★ 全部完成就该消失');
    expect(find.text('已就绪 · 收起看详情'), findsNothing, reason: '★ 也不许收成一条');

    // web 那种 6/6 同理
    await _pumpChecklist(tester, steps: _steps(6, 6));
    expect(find.text('开始使用鱼的世界'), findsNothing);
  });

  // ─────────── 判据 4 ───────────
  testWidgets('判据4：点 × 后消失；重 pump 仍消失；设置页恢复后又出现', (tester) async {
    _desktop(tester);
    await tester.pumpWidget(const WhaleGirlApp());
    await tester.pump();
    await _open(tester, '鱼与世界');
    await _ensureQqAccess(tester);
    expect(_inPage('开始使用鱼的世界'), findsOneWidget);

    // 点 ×
    await tester.tap(find.byTooltip('不再显示（设置页可以恢复）'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));
    expect(_inPage('开始使用鱼的世界'), findsNothing, reason: '★ 点 × 后要消失');

    // 重建整个 app（同进程 re-pump）——★ 这只证明「进程内还记得」，
    // 真·重启（新一次读盘）由判据 P2-2 单独证明。
    await tester.pumpWidget(const SizedBox());
    await tester.pumpWidget(const WhaleGirlApp());
    await tester.pump();
    await _open(tester, '鱼与世界');
    await _ensureQqAccess(tester);
    expect(_inPage('开始使用鱼的世界'), findsNothing, reason: '★ 重 pump 之后也不许回来');

    // 去设置页点「重新显示首次引导」
    await _open(tester, '设置');
    await tester.pump(const Duration(milliseconds: 100));
    final restore = find.text('重新显示首次引导');
    // 设置页是 ListView(children:) —— 懒构建，入口在视口外时还没 build，
    // 所以要顺着设置页自己的 Scrollable 滚过去（不能直接 ensureVisible）。
    await tester.scrollUntilVisible(
      restore,
      300,
      scrollable: find.descendant(of: find.byType(SettingsBody), matching: find.byType(Scrollable)).first,
    );
    expect(restore, findsOneWidget, reason: '设置页要有恢复入口');
    await tester.tap(restore);
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));

    // 回鱼与世界 → 引导条回来
    await _open(tester, '鱼与世界');
    await _settle(tester);
    expect(_inPage('开始使用鱼的世界'), findsOneWidget, reason: '★ 恢复入口点过之后要能再看到');
  });

  // ─────────── 判据 P2-2：真的落盘（重启后仍关着）───────────
  //
  // 为什么单列一条：判据 4 的「重 pump」是**同进程**，UiStore 那种内存表也能过，
  // 所以它证明不了持久化。这里换成「清掉内存缓存 + 重新读盘」= 真重启。
  testWidgets('判据P2-2：点 × 之后重新读盘仍然是关的（桌面版重启不回来）', (tester) async {
    _desktop(tester);
    await _pumpChecklist(tester, steps: _steps(1, 4));
    expect(find.text('开始使用鱼的世界'), findsOneWidget, reason: '先确认它本来在（否则下面 findsNothing 假绿）');

    await tester.tap(find.byTooltip('不再显示（设置页可以恢复）'));
    await tester.pump();
    expect(find.text('开始使用鱼的世界'), findsNothing);

    // 落盘证据：文件里真有这个键
    final f = File(_storeDir!.path + Platform.pathSeparator + 'local_store.json');
    expect(f.existsSync(), isTrue, reason: '★ 必须写文件，不能只在内存里');
    expect(f.readAsStringSync().contains('fw.setup.hidden'), isTrue,
        reason: '★ 文件里要有 fw.setup.hidden');

    // 模拟重启
    _reloadFromDisk();
    expect(ls.readLocal('fw.setup.hidden'), '1', reason: '★ 重新读盘后它还是 1');

    await _pumpChecklist(tester, steps: _steps(1, 4));
    expect(find.text('开始使用鱼的世界'), findsNothing, reason: '★ 重启之后不许自己回来');
  });

  testWidgets('判据P2-3：点过 × 之后设置页「重新显示首次引导」能把它清回来', (tester) async {
    _desktop(tester);
    ls.writeLocal('fw.setup.hidden', '1');
    ls.writeLocal('fw.setup.collapsed', '1');
    await _pumpChecklist(tester, steps: _steps(1, 4));
    expect(find.text('开始使用鱼的世界'), findsNothing, reason: 'hidden=1 时本来就不该出现');

    // 设置页做的那两下（同一个存储，不是 UiStore）
    ls.writeLocal('fw.setup.hidden', '0');
    ls.writeLocal('fw.setup.collapsed', '0');
    _reloadFromDisk();
    await _pumpChecklist(tester, steps: _steps(1, 4));
    expect(find.text('开始使用鱼的世界'), findsOneWidget, reason: '★ 清完两键要重新出现');
  });

  // ─────────── 判据 P2-4：收起态行尾有 ×，点一下整块消失 ───────────
  testWidgets('判据P2-4：收起态行尾有 ×，点它整块消失（不用先展开）', (tester) async {
    _desktop(tester);
    ls.writeLocal('fw.setup.collapsed', '1');
    await _pumpChecklist(tester, steps: _steps(1, 4));

    final bar = find.byKey(const ValueKey('setup-guide-collapsed'));
    expect(bar, findsOneWidget);
    // 行高判据 2 已量过；这里只要它还是 ≤40（加了 × 不许把它顶高）
    expect(tester.getSize(bar).height, lessThanOrEqualTo(40), reason: '★ 加 × 之后收起态高度不许超 40');
    // × 在行尾：x 比展开箭头更靠右
    final close = find.descendant(of: bar, matching: find.byTooltip('不再显示（设置页可以恢复）'));
    expect(close, findsOneWidget, reason: '★ 收起态行尾要有 ×');
    expect(tester.getCenter(close).dx, greaterThan(tester.getCenter(bar).dx),
        reason: '★ × 在行尾（右半边）');
    // ★ 2026-11-29 复核补的判据：点击区不许只剩 24×24（内边距 8 ⇒ 32×32）
    final hit = tester.getSize(close);
    expect(hit.width, greaterThanOrEqualTo(32), reason: '★ × 点击区宽 ${hit.width} 太小');
    expect(hit.height, greaterThanOrEqualTo(32), reason: '★ × 点击区高 ${hit.height} 太小');

    await tester.tap(close);
    await tester.pump();
    expect(bar, findsNothing, reason: '★ 收起态点 × 要整块消失');
    expect(find.text('开始使用鱼的世界 · 1/4'), findsNothing);
    _reloadFromDisk();
    expect(ls.readLocal('fw.setup.hidden'), '1', reason: '★ 收起态点 × 也要落盘');
  });

}
