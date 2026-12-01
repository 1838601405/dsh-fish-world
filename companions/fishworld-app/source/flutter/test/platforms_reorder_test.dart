// 平台页重排（2026-11-29 工单）· 判据
//
// 判据 1：B站 三个二级；切换只显示该级；每级首屏紧接 KPI 就有内容（空白带 ≤200）
// 判据 2：QQ 四个二级；「接入」不再出现允许名单（原来一卡五段）
// 判据 3：每个二级首屏 4 张 KPI：等宽、数字字号 == fsPage(20)、基线一致
// 判据 4：行卡同段行高极差 ≤1；右端操作右沿对齐；纯展示行不挂手势
// 判据 5：数字输入框 ≤320；开关距标签 ≤560；单列文字 ≤760
// 判据 6：能力开关默认只露 N=6，点「显示其余」全出，搜索有效
// 增补·复用：lib 没有新增 _StatRow / _PropertyRow / _overviewStat 私有副本
//
// ★ 空白带的量法（本单口径，写清楚免得下个人改错）：
//   量「KPI 行底边 → 该页第一段内容的顶边」这段空档，≤200 算过。
//   页面底部剩多少不判 —— 滚动页本来就该按内容长短留白，硬填就是编内容。
//   （底部余量作为数字打印出来，交付单里报。）
import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:whale_girl/data/fish_data.dart';
import 'package:whale_girl/features/ui_kit/layout_kit.dart';
import 'package:whale_girl/features/ui_kit/ui_kit.dart';
import 'package:whale_girl/main.dart';
import 'package:whale_girl/theme/whale_tokens.dart';
import 'package:whale_girl/ui/pages.dart';

FishSnapshot? _snapshot;

File _snapshotFile() {
  for (final p in ['assets/data/fish_snapshot.json', '../assets/data/snapshot.json']) {
    final f = File(p);
    if (f.existsSync() && p.contains('fish_snapshot')) return f;
  }
  for (final p in ['assets/data/fish_snapshot.json', '../assets/data/fish_snapshot.json']) {
    final f = File(p);
    if (f.existsSync()) return f;
  }
  throw StateError('找不到 assets/data/fish_snapshot.json');
}

Finder _inPage(String text) =>
    find.descendant(of: find.byType(RoutePage), matching: find.text(text));

Future<void> _settle(WidgetTester tester) async {
  for (var i = 0; i < 8; i++) {
    await tester.pump(const Duration(milliseconds: 60));
  }
}

/// 进平台页并**明确停在 QQ**（平台选择是全局状态，上一条用例可能停在 B站）。
Future<void> _boot(WidgetTester tester) async {
  tester.view.physicalSize = const Size(1500, 1000);
  tester.view.devicePixelRatio = 1.0;
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);
  await tester.pumpWidget(const WhaleGirlApp());
  await tester.pump();
  await tester.tap(find.text('鱼与世界').first);
  await tester.pump();
  await _settle(tester);
  await _platform(tester, 'QQ');
  // ★ 二级选择也是全局记忆：上一条用例可能停在「规则」⇒ 这里显式回到「接入」。
  await _sub(tester, '接入');
}

Future<void> _platform(WidgetTester tester, String label) async {
  await tester.tap(_inPage(label).first);
  await _settle(tester);
}

Future<void> _sub(WidgetTester tester, String label) async {
  await tester.tap(_inPage(label).first);
  await _settle(tester);
}

Finder _kpis() => find.descendant(of: find.byType(RoutePage), matching: find.byType(FishKpiCard));

/// KPI 行底边 → 第一段**非 KPI** 内容顶边 的空档（判据 1 的口径）。
double _gapAfterKpi(WidgetTester tester) {
  final k = _kpis();
  if (k.evaluate().isEmpty) return 9999;
  var kpiBottom = 0.0;
  for (var i = 0; i < k.evaluate().length; i++) {
    final b = tester.getRect(k.at(i)).bottom;
    if (b > kpiBottom) kpiBottom = b;
  }
  final next = <double>[];
  for (final f in [find.byType(FishRowCard), find.byType(FishSection), find.byType(FishUiCard)]) {
    for (final e in find.descendant(of: find.byType(RoutePage), matching: f).evaluate()) {
      final rb = e.renderObject;
      if (rb is! RenderBox || !rb.hasSize) continue;
      final dy = rb.localToGlobal(Offset.zero).dy;
      if (dy <= kpiBottom + 2) continue;
      // 跳过 KPI 卡自己（它们也是 FishUiCard）
      final isKpi = e.findAncestorWidgetOfExactType<FishKpiCard>() != null;
      if (isKpi) continue;
      next.add(dy);
    }
  }
  if (next.isEmpty) return 9999;
  return next.reduce((a, b) => a < b ? a : b) - kpiBottom;
}

/// 页面底部余量（只报数，不判）。
double _bottomSlack(WidgetTester tester) {
  final page = tester.getRect(find.byType(RoutePage));
  var maxBottom = page.top;
  for (final f in [find.byType(FishUiCard), find.byType(FishRowCard)]) {
    for (final e in find.descendant(of: find.byType(RoutePage), matching: f).evaluate()) {
      final rb = e.renderObject;
      if (rb is! RenderBox || !rb.hasSize) continue;
      final b = rb.localToGlobal(Offset.zero).dy + rb.size.height;
      if (b > maxBottom) maxBottom = b;
    }
  }
  return page.bottom - maxBottom;
}

/// 一张 KPI 卡里的数值文本（按卡取，不按文字内容取 —— 按内容取会串卡）。
String _kpiValue(WidgetTester tester, int i) {
  final card = _kpis().at(i);
  final texts = find.descendant(of: card, matching: find.byType(Text));
  for (var j = 0; j < texts.evaluate().length; j++) {
    final t = tester.widget<Text>(texts.at(j)).style?.fontSize;
    if (t == WhaleTokens.fsPage) return tester.widget<Text>(texts.at(j)).data ?? '';
  }
  return '';
}

void main() {
  setUpAll(() {
    _snapshot = FishSnapshot.fromJson(
        jsonDecode(_snapshotFile().readAsStringSync()) as Map<String, dynamic>);
  });

  setUp(() {
    FishWorld.resetCache();
    FishWorld.debugOverride = _snapshot;
  });

  tearDown(() {
    FishWorld.debugOverride = null;
    FishWorld.resetCache();
  });

  // ───────────── 判据 1 ─────────────
  testWidgets('判据1：B站 三个二级，切换只显示该级，首屏紧接 KPI 就有内容', (tester) async {
    await _boot(tester);
    await _platform(tester, 'B站');

    expect(_inPage('账号'), findsWidgets, reason: '★ B站 缺「账号」二级');
    expect(_inPage('状态'), findsOneWidget, reason: '★ B站 缺「状态」二级');
    expect(_inPage('能力开关'), findsOneWidget, reason: '★ B站 缺「能力开关」二级');

    final rows = <String, List<double>>{};
    rows['账号'] = [_gapAfterKpi(tester), _bottomSlack(tester)];
    expect(_inPage('账号 mid'), findsOneWidget);

    await _sub(tester, '状态');
    expect(_inPage('账号 mid'), findsNothing, reason: '★ 切到状态还留着账号页');
    expect(_inPage('状态明细'), findsOneWidget);
    rows['状态'] = [_gapAfterKpi(tester), _bottomSlack(tester)];

    await _sub(tester, '能力开关');
    expect(_inPage('状态明细'), findsNothing, reason: '★ 切到能力开关还留着状态页');
    expect(_inPage('只看已开'), findsOneWidget);
    rows['能力开关'] = [_gapAfterKpi(tester), _bottomSlack(tester)];

    for (final e in rows.entries) {
      // ignore: avoid_print
      print('[判据1] B站·${e.key}：KPI→首段空档 ${e.value[0].toStringAsFixed(0)}px · 页面底部余量 ${e.value[1].toStringAsFixed(0)}px');
      expect(e.value[0], lessThanOrEqualTo(200), reason: '★ ${e.key} KPI 之后空了 ${e.value[0]}px');
    }
  });

  // ───────────── 判据 2 ─────────────
  testWidgets('判据2：QQ 四个二级；接入页不再出现允许名单', (tester) async {
    await _boot(tester);
    for (final t in ['接入', '名单', '空间', '规则']) {
      expect(_inPage(t), findsWidgets, reason: '★ QQ 缺「$t」二级');
    }
    expect(_inPage('协议端配置'), findsOneWidget);
    expect(_inPage('允许名单'), findsNothing, reason: '★ 接入页还挂着允许名单');
    await _sub(tester, '名单');
    expect(_inPage('允许名单'), findsOneWidget);
    expect(_inPage('协议端配置'), findsNothing, reason: '★ 名单页还挂着协议端配置');
  });

  // ───────────── 判据 3 ─────────────
  testWidgets('判据3：每个二级 4 张 KPI（等宽 · 字号==fsPage · 同基线）', (tester) async {
    await _boot(tester);
    final all = <String, Future<void> Function()>{
      'QQ·接入': () async {},
      'QQ·名单': () => _sub(tester, '名单'),
      'QQ·空间': () => _sub(tester, '空间'),
      'QQ·规则': () => _sub(tester, '规则'),
    };
    for (final e in all.entries) {
      await e.value();
      await _settle(tester);
      _checkKpi(tester, e.key);
    }
    await _platform(tester, 'B站');
    for (final t in ['账号', '状态', '能力开关']) {
      await _sub(tester, t);
      _checkKpi(tester, 'B站·$t');
    }
  });

  // ───────────── 判据 4 ─────────────
  testWidgets('判据4：行卡同段同高 · 右端操作右沿对齐 · 纯展示行不挂手势', (tester) async {
    await _boot(tester);
    await _platform(tester, 'B站');
    await _sub(tester, '状态');

    final rows = find.descendant(of: find.byType(RoutePage), matching: find.byType(FishRowCard));
    final n = rows.evaluate().length;
    expect(n, greaterThanOrEqualTo(3));
    final hs = [for (var i = 0; i < n; i++) tester.getSize(rows.at(i)).height];
    final diff = hs.reduce((a, b) => a > b ? a : b) - hs.reduce((a, b) => a < b ? a : b);
    // ignore: avoid_print
    print('[判据4] 行卡 $n 张，行高 ${hs.map((e) => e.toStringAsFixed(0)).join("/")}，极差 ${diff.toStringAsFixed(1)}');
    expect(diff, lessThanOrEqualTo(1), reason: '★ 同段行高不齐');

    // 右沿：只看**有 trailing** 的行（没 trailing 的行，最后一个 Icon 是标题图标，会量错）
    final rights = <double>[];
    for (var i = 0; i < n; i++) {
      final w = tester.widget<FishRowCard>(rows.at(i));
      if (w.trailing == null) continue;
      final trail = find.descendant(of: rows.at(i), matching: find.byWidget(w.trailing!));
      if (trail.evaluate().isEmpty) continue;
      rights.add(tester.getRect(trail.first).right);
    }
    if (rights.length > 1) {
      final d = rights.reduce((a, b) => a > b ? a : b) - rights.reduce((a, b) => a < b ? a : b);
      // ignore: avoid_print
      print('[判据4] 有操作的行 ${rights.length} 张，右沿 ${rights.map((e) => e.toStringAsFixed(1)).join("/")}，极差 ${d.toStringAsFixed(1)}');
      expect(d, lessThanOrEqualTo(1), reason: '★ 右端操作右沿没对齐');
    }

    // 纯展示行（状态页四行都没有 onTap）不许挂手势
    for (var i = 0; i < n; i++) {
      if (tester.widget<FishRowCard>(rows.at(i)).onTap == null) {
        expect(find.descendant(of: rows.at(i), matching: find.byType(GestureDetector)), findsNothing,
            reason: '★ 纯展示行挂了手势 = 假可点');
      }
    }
  });

  // ───────────── 判据 5 ─────────────
  testWidgets('判据5：输入框 ≤320 · 开关距标签 ≤560 · 单列文字 ≤760', (tester) async {
    await _boot(tester);
    final f1 = find.descendant(of: find.byType(RoutePage), matching: find.byType(TextField));
    expect(f1.evaluate(), isNotEmpty);
    final w1 = tester.getSize(f1.first).width;
    // ignore: avoid_print
    print('[判据5] 接入页协议端地址输入框 ${w1.toStringAsFixed(1)}px');
    expect(w1, lessThanOrEqualTo(320), reason: '★ 输入框拉满：$w1');

    await _sub(tester, '名单');
    // ★ 区分两类输入框：号码输入框（群号/QQ号）≤320；搜索框属于「单列文字」≤760。
    //   一刀切按 320 判会把搜索框判错（它的宽度就是 760 单列口径）。
    final f2 = find.descendant(of: find.byType(RoutePage), matching: find.byType(TextField));
    var numberFields = 0;
    for (var i = 0; i < f2.evaluate().length; i++) {
      final w = tester.getSize(f2.at(i)).width;
      final hint = tester.widget<TextField>(f2.at(i)).decoration?.hintText ?? '';
      final isNumber = hint.startsWith('群号（') || hint.startsWith('QQ 号（');
      if (isNumber) {
        numberFields++;
        expect(w, lessThanOrEqualTo(320), reason: '★ 名单页号码输入框（$hint）$w > 320');
      } else {
        expect(w, lessThanOrEqualTo(760), reason: '★ 名单页搜索框 $w > 760（单列口径）');
      }
    }
    // ignore: avoid_print
    print('[判据5] 名单页：号码输入框 $numberFields 个（≤320）· 搜索框 ≤760');
    expect(numberFields, greaterThanOrEqualTo(2), reason: '群/好友两行号码输入框要都在');

    await _platform(tester, 'B站');
    await _sub(tester, '能力开关');
    // ★ 不能直接取「第一个 FishSwitch」——筛选行的「只看已开」也是开关，但它不在行卡里。
    //   要的是**行卡里**的那个开关。
    final capRow = find.descendant(of: find.byType(RoutePage), matching: find.byType(FishRowCard)).first;
    final sw = find.descendant(of: capRow, matching: find.byType(FishSwitch)).first;
    final dx = tester.getTopLeft(sw).dx - tester.getTopLeft(capRow).dx;
    // ignore: avoid_print
    print('[判据5] 开关距行左沿 ${dx.toStringAsFixed(1)}px（≤560）');
    expect(dx, lessThanOrEqualTo(560), reason: '★ 开关太靠右：$dx');

    await _platform(tester, 'QQ');
    await _sub(tester, '规则');
    final body = find.descendant(of: find.byType(RoutePage), matching: find.textContaining('QQ / B站默认不启用'));
    final tw = tester.getSize(body).width;
    // ignore: avoid_print
    print('[判据5] 规则正文 ${tw.toStringAsFixed(1)}px（≤760）');
    expect(tw, lessThanOrEqualTo(760), reason: '★ 单列文字拉满：$tw');
  });

  // ───────────── 判据 6 ─────────────
  testWidgets('判据6：能力开关默认露 N=6，点「显示其余」全出，搜索有效', (tester) async {
    await _boot(tester);
    await _platform(tester, 'B站');
    await _sub(tester, '能力开关');

    int caps() => find
        .byWidgetPredicate((w) =>
            w.key is ValueKey && (w.key as ValueKey).value.toString().startsWith('bili-cap-'))
        .evaluate()
        .length;

    final first = caps();
    // ignore: avoid_print
    print('[判据6] 默认显示 $first 行（N=6；总数见 KPI「能力项」）');
    expect(first, lessThanOrEqualTo(6), reason: '★ 默认露出 >6 行');

    final more = find.descendant(of: find.byType(RoutePage), matching: find.textContaining('显示其余'));
    expect(more, findsOneWidget, reason: '★ 没有「显示其余 N 个」入口（说明总数 ≤6 或没实现）');
    await tester.tap(more);
    await _settle(tester);
    final expanded = caps();
    // ignore: avoid_print
    print('[判据6] 展开后 $expanded 行');
    expect(expanded, greaterThan(first), reason: '★ 点了没多出行');

    final box = find.descendant(of: find.byType(RoutePage), matching: find.byType(TextField)).first;
    await tester.enterText(box, 'zzz-不存在-zzz');
    await _settle(tester);
    // ignore: avoid_print
    print('[判据6] 搜索无匹配后 ${caps()} 行');
    expect(caps(), 0, reason: '★ 搜索没生效');
  });

  // ───────────── 增补·复用 ─────────────
  test('增补·复用：lib 没有新增 _StatRow / _PropertyRow / _overviewStat 私有副本', () {
    int count(String pattern) {
      var n = 0;
      for (final f in Directory('lib').listSync(recursive: true).whereType<File>()) {
        if (!f.path.endsWith('.dart') || f.path.contains('.bak-')) continue;
        n += RegExp(pattern).allMatches(f.readAsStringSync()).length;
      }
      return n;
    }

    final statRow = count(r'class _StatRow\b');
    final propRow = count(r'class _PropertyRow\b');
    final overview = count(r'Widget _overviewStat\(');
    // ignore: avoid_print
    print('[复用] _StatRow=$statRow（基线 2）· _PropertyRow=$propRow（基线 1）· _overviewStat=$overview（基线 1）· FishRowCard=${count(r"class FishRowCard\b")}');
    expect(statRow, lessThanOrEqualTo(2), reason: '★ 又造了一份 _StatRow');
    expect(propRow, lessThanOrEqualTo(1), reason: '★ 又造了一份 _PropertyRow');
    expect(overview, lessThanOrEqualTo(1), reason: '★ 又造了一份 _overviewStat');
    expect(count(r'class FishRowCard\b'), 1);
  });
}

/// KPI 四项检查（判据 3）。
void _checkKpi(WidgetTester tester, String tag) {
  final k = _kpis();
  expect(k, findsNWidgets(4), reason: '★ $tag 首屏不是 4 张 KPI');
  final widths = [for (var i = 0; i < 4; i++) tester.getSize(k.at(i)).width];
  final wd = widths.reduce((a, b) => a > b ? a : b) - widths.reduce((a, b) => a < b ? a : b);
  final vals = [for (var i = 0; i < 4; i++) _kpiValue(tester, i)];
  final ys = <double>[];
  for (var i = 0; i < 4; i++) {
    final card = k.at(i);
    final t = find.descendant(of: card, matching: find.text(vals[i]));
    if (vals[i].isNotEmpty && t.evaluate().isNotEmpty) ys.add(tester.getTopLeft(t.first).dy);
  }
  final yd = ys.length > 1 ? ys.reduce((a, b) => a > b ? a : b) - ys.reduce((a, b) => a < b ? a : b) : 0.0;
  // ignore: avoid_print
  print('[判据3] $tag：4 张 · 宽 ${widths.first.toStringAsFixed(0)}（极差 ${wd.toStringAsFixed(1)}）· 值 ${vals.join("/")} · 基线极差 ${yd.toStringAsFixed(1)}');
  expect(wd, lessThanOrEqualTo(1), reason: '★ $tag 四张 KPI 不等宽');
  expect(vals.every((v) => v.isNotEmpty), isTrue, reason: '★ $tag 有 KPI 卡的数字不是 fsPage');
  expect(yd, lessThanOrEqualTo(1), reason: '★ $tag KPI 数字不在同一基线');
}

/// 探针类型：占位（判据 1 的内容查找用不到它，保留给后续扩展）。
class FishToggleCardProbe extends StatelessWidget {
  const FishToggleCardProbe({super.key});
  @override
  Widget build(BuildContext context) => const SizedBox();
}
