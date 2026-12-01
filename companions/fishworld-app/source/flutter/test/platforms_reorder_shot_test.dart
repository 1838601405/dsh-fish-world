// 平台页重排（2026-11-29 工单）· 截图脚本
//
//   cd flutter
//   $env:PLATFORMS_SHOT=1; flutter test test/platforms_reorder_shot_test.dart
//
// 出图：仓库 docs/基准/平台页重排-20261129/
//   1500 窗：qq-接入 / qq-名单 / qq-空间 / qq-规则 / bili-账号 / bili-状态 / bili-能力开关
//   1200 · 1600 各一组：qq-接入 / bili-能力开关
//
// ★ 二级是靠 UiStore 里的「平台 / 二级」键选的（页面 initState 读它），所以这里先写键再 pump。
import 'dart:convert';
import 'dart:io';
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:whale_girl/data/fish_data.dart';
import 'package:whale_girl/data/ui_store.dart';
import 'package:whale_girl/features/qq/fish_qq.dart';
import 'package:whale_girl/theme/whale_tokens.dart';
import 'package:whale_girl/ui/sidebar.dart';

const String kOutDir = 'E:/WhaleGirl/docs/基准/平台页重排-20261129';

late FishSnapshot _snapshot;

File _snapshotFile() {
  for (final p in ['assets/data/fish_snapshot.json', '../assets/data/fish_snapshot.json']) {
    final f = File(p);
    if (f.existsSync()) return f;
  }
  throw StateError('找不到 fish_snapshot.json');
}

Future<void> _loadFonts() async {
  final loader = FontLoader('Msyh');
  final bytes = File('C:/Windows/Fonts/msyh.ttc').readAsBytesSync();
  loader.addFont(Future<ByteData>.value(ByteData.view(bytes.buffer)));
  await loader.load();
  const iconFont = 'E:/tools/flutter/bin/cache/artifacts/material_fonts/materialicons-regular.otf';
  if (File(iconFont).existsSync()) {
    final icons = FontLoader('MaterialIcons');
    final ib = File(iconFont).readAsBytesSync();
    icons.addFont(Future<ByteData>.value(ByteData.view(ib.buffer)));
    await icons.load();
  }
}

ThemeData _cjkTheme() {
  final base = buildWhaleDarkTheme();
  TextStyle? cjk(TextStyle? s) => (s ?? const TextStyle()).copyWith(fontFamily: 'Msyh');
  final btnText = WidgetStatePropertyAll<TextStyle?>(cjk(const TextStyle(fontSize: WhaleTokens.fsLabel)));
  return base.copyWith(
    textTheme: base.textTheme.apply(fontFamily: 'Msyh'),
    primaryTextTheme: base.primaryTextTheme.apply(fontFamily: 'Msyh'),
    textButtonTheme: TextButtonThemeData(
        style: (base.textButtonTheme.style ?? const ButtonStyle()).copyWith(textStyle: btnText)),
    filledButtonTheme: FilledButtonThemeData(
        style: (base.filledButtonTheme.style ?? const ButtonStyle()).copyWith(textStyle: btnText)),
  );
}

Future<void> _shot(
  WidgetTester tester,
  String name, {
  required int platform,
  int qqTab = 0,
  int biliTab = 0,
  Size size = const Size(1500, 1000),
}) async {
  tester.view.physicalSize = size;
  tester.view.devicePixelRatio = 1.0;
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);

  UiStore.set('fw.platforms.platform', platform.toString());
  UiStore.set('fw.platforms.qqtab', qqTab.toString());
  UiStore.set('fw.platforms.qqtab.v', '2');
  UiStore.set('fw.platforms.bilitab', biliTab.toString());

  final key = GlobalKey();
  FishWorld.debugOverride = _snapshot;
  addTearDown(() => FishWorld.debugOverride = null);

  await tester.pumpWidget(MaterialApp(
    theme: _cjkTheme(),
    home: Scaffold(
      backgroundColor: WhaleTokens.fishCanvasDark,
      body: RepaintBoundary(
        key: key,
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            const Sidebar(width: 240, selected: NavRoute.platforms),
            Expanded(child: const FishPlatformsPage(key: ValueKey('shot-page'))),
          ],
        ),
      ),
    ),
  ));
  await tester.pump(const Duration(milliseconds: 200));
  await tester.runAsync(() async {
    try {
      await precacheImage(const AssetImage('assets/avatar.png'),
          tester.element(find.byType(FishPlatformsPage)));
    } catch (_) {}
  });
  await tester.pump(const Duration(milliseconds: 120));

  await tester.runAsync(() async {
    final boundary = key.currentContext!.findRenderObject() as RenderRepaintBoundary;
    final img = await boundary.toImage(pixelRatio: 1);
    final data = await img.toByteData(format: ui.ImageByteFormat.png);
    Directory(kOutDir).createSync(recursive: true);
    File('$kOutDir/$name.png').writeAsBytesSync(data!.buffer.asUint8List());
    img.dispose();
  });
}

void main() {
  final only = Platform.environment['PLATFORMS_SHOT'] == '1';

  setUpAll(() {
    _snapshot = FishSnapshot.fromJson(
        jsonDecode(_snapshotFile().readAsStringSync()) as Map<String, dynamic>);
  });

  testWidgets('1500 · QQ 四个二级 + B站 三个二级', (tester) async {
    await _loadFonts();
    await _shot(tester, '1500-qq-接入', platform: 0, qqTab: 0);
    await _shot(tester, '1500-qq-名单', platform: 0, qqTab: 1);
    await _shot(tester, '1500-qq-空间', platform: 0, qqTab: 2);
    await _shot(tester, '1500-qq-规则', platform: 0, qqTab: 3);
    await _shot(tester, '1500-bili-账号', platform: 1, biliTab: 0);
    await _shot(tester, '1500-bili-状态', platform: 1, biliTab: 1);
    await _shot(tester, '1500-bili-能力开关', platform: 1, biliTab: 2);
  }, skip: !only);

  testWidgets('1200 / 1600 · QQ 接入 + B站 能力开关', (tester) async {
    await _loadFonts();
    await _shot(tester, '1200-qq-接入', platform: 0, qqTab: 0, size: const Size(1200, 1000));
    await _shot(tester, '1200-bili-能力开关', platform: 1, biliTab: 2, size: const Size(1200, 1000));
    await _shot(tester, '1600-qq-接入', platform: 0, qqTab: 0, size: const Size(1600, 1000));
    await _shot(tester, '1600-bili-能力开关', platform: 1, biliTab: 2, size: const Size(1600, 1000));
  }, skip: !only);
}
