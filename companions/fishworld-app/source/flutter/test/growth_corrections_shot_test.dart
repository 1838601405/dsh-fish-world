import 'dart:io';
import 'dart:typed_data';
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:whale_girl/data/fish_data.dart';
import 'package:whale_girl/features/fish_growth_corrections.dart';

// 成长页 ④ 改口记录卡的截图（2026-11-21 主人要求六条验收里的 b/c/d/e）。
//
// ★ 只渲染这一张卡，不跑整页 —— 整页首帧会拉真实 IO，widget 测试会挂住
//   （fish_profile 那边实测过三次）。
//
// 用法（每次只跑一个场景，toImage 跨用例会挂）：
//   flutter test test/growth_corrections_shot_test.dart \
//     --dart-define=GROWTH_SHOT=true --plain-name 'b 三加二'
Future<void> shot(WidgetTester tester, String name,
    {required Widget child,
    double width = 420,
    double height = 420,
    Brightness brightness = Brightness.dark}) async {
  tester.view.physicalSize = Size(width, height);
  tester.view.devicePixelRatio = 1.0;
  addTearDown(tester.view.resetPhysicalSize);

  final key = GlobalKey();
  await tester.pumpWidget(MaterialApp(
    theme: ThemeData(
        brightness: brightness, useMaterial3: true, fontFamily: 'Msyh'),
    home: RepaintBoundary(
      key: key,
      child: Material(
        color: brightness == Brightness.dark
            ? const Color(0xFF0D111A)
            : const Color(0xFFF6F7F9),
        child: Padding(padding: const EdgeInsets.all(16), child: child),
      ),
    ),
  ));
  await tester.pump(const Duration(milliseconds: 80));
  final boundary = key.currentContext!.findRenderObject() as RenderRepaintBoundary;
  final img = await boundary.toImage(pixelRatio: 1);
  final data = await img.toByteData(format: ui.ImageByteFormat.png);
  final dir = 'E:/WhaleGirl/docs/基准/成长页-20261121';
  Directory(dir).createSync(recursive: true);
  File('$dir/$name').writeAsBytesSync(data!.buffer.asUint8List());
}

Future<void> loadFonts() async {
  final loader = FontLoader('Msyh');
  final bytes = File('C:/Windows/Fonts/msyh.ttc').readAsBytesSync();
  loader.addFont(Future<ByteData>.value(ByteData.view(bytes.buffer)));
  await loader.load();
}

/// 3 条成长 + 2 条纠正（其中 1 条第 3 次 → 已升级）
FishCorrections sample({bool withPromoted = true}) => FishCorrections(
      total: 2,
      upgraded: withPromoted ? 1 : 0,
      promoted: withPromoted ? 1 : 0,
      promoteAt: 3,
      items: [
        const FishCorrection(
          id: 'c1',
          scene: '被夸的时候',
          sayInstead: '直接说谢谢就行，别解释自己没那么好',
          saidWrong: '没有没有，我哪有那么好',
          sourceQuote: '你谦虚什么，夸你就是夸你',
          count: 3,
          promoted: true,
          lastAt: '2026-11-21T09:12:00+08:00',
        ),
        const FishCorrection(
          id: 'c2',
          scene: '被安慰的时候',
          sayInstead: '说一句「知道了」就好，别反过来安慰对方',
          saidWrong: '你也别太难过',
          sourceQuote: '我难过不用你来哄',
          count: 1,
          promoted: false,
          lastAt: '2026-11-20T21:40:00+08:00',
        ),
      ],
    );

/// 空态
FishCorrections empty() => const FishCorrections(total: 0, promoteAt: 3);

void main() {
  final only = const bool.fromEnvironment('GROWTH_SHOT');

  testWidgets('b 三加二', (tester) async {
    if (!only) return;
    await loadFonts();
    await shot(tester, 'b-3growth-2corrections-dark.png',
        child: CorrectionPanel(corrections: sample()));
  }, skip: !only);

  testWidgets('c 第3次已升级', (tester) async {
    if (!only) return;
    await loadFonts();
    // 用「想通了」tab 才看得到已升级那条（默认在「被纠正」）
    await shot(tester, 'c-promoted-3rd.png',
        child: CorrectionPanel(
          initialTab: 0,
          corrections: FishCorrections(
            total: 1,
            upgraded: 1,
            promoted: 1,
            promoteAt: 3,
            items: [sample().items.first],
          ),
        ),
        height: 260);
  }, skip: !only);

  testWidgets('d 窄窗口 800', (tester) async {
    if (!only) return;
    await loadFonts();
    await shot(tester, 'd-narrow-800.png',
        child: CorrectionPanel(corrections: sample()),
        width: 300); // 800 宽时 ④ 占 1/3，约 260-300
  }, skip: !only);

  testWidgets('e 浅色主题', (tester) async {
    if (!only) return;
    await loadFonts();
    await shot(tester, 'e-light-theme.png',
        child: CorrectionPanel(corrections: sample()),
        brightness: Brightness.light);
  }, skip: !only);

  testWidgets('a 空态', (tester) async {
    if (!only) return;
    await loadFonts();
    await shot(tester, 'a-empty.png',
        child: CorrectionPanel(corrections: empty()), height: 220);
  }, skip: !only);
}
