// 「鱼与世界」页 tab 分层的**截图**脚本（2026-11-28 工单【七、交差】：
// 附一级/二级切换的两张截图）。
//
// 只在点名要图时跑，全量 `flutter test` 时跳过（写盘 + 慢）：
//   cd flutter
//   $env:PLATFORMS_SHOT=1; flutter test test/platforms_tabs_shot_test.dart
//
// 出图：仓库 docs/基准/平台tab分层-20261128/
//   一级QQ选中-二级接入.png   （QQ 一级选中 → 二级 接入·空间·规则）
//   一级B站选中-无QQ二级.png  （B站 一级选中 → 不再显示 QQ 的二级）
import 'dart:convert';
import 'dart:io';
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:whale_girl/data/fish_data.dart';
import 'package:whale_girl/data/ui_store.dart';
import 'package:whale_girl/theme/whale_tokens.dart';
import 'package:whale_girl/ui/pages.dart';
import 'package:whale_girl/ui/sidebar.dart';

const String kOutDir = 'E:/WhaleGirl/docs/基准/平台tab分层-20261128';

late FishSnapshot _snapshot;

File _snapshotFile() {
  for (final path in const [
    'assets/data/fish_snapshot.json',
    'flutter/assets/data/fish_snapshot.json',
  ]) {
    final f = File(path);
    if (f.existsSync()) return f;
  }
  throw StateError('找不到 fish_snapshot.json（cwd=${Directory.current.path}）');
}

Future<void> loadFonts() async {
  final loader = FontLoader('Msyh');
  final bytes = File('C:/Windows/Fonts/msyh.ttc').readAsBytesSync();
  loader.addFont(Future<ByteData>.value(ByteData.view(bytes.buffer)));
  await loader.load();
  const iconFont =
      'E:/tools/flutter/bin/cache/artifacts/material_fonts/materialicons-regular.otf';
  if (File(iconFont).existsSync()) {
    final icons = FontLoader('MaterialIcons');
    final ib = File(iconFont).readAsBytesSync();
    icons.addFont(Future<ByteData>.value(ByteData.view(ib.buffer)));
    await icons.load();
  }
}

ThemeData cjkTheme() {
  final base = buildWhaleDarkTheme();
  TextStyle? cjk(TextStyle? s) => (s ?? const TextStyle()).copyWith(fontFamily: 'Msyh');
  final btnText = WidgetStatePropertyAll<TextStyle?>(
    cjk(const TextStyle(fontSize: WhaleTokens.fsLabel)),
  );
  return base.copyWith(
    textTheme: base.textTheme.apply(fontFamily: 'Msyh'),
    primaryTextTheme: base.primaryTextTheme.apply(fontFamily: 'Msyh'),
    textButtonTheme: TextButtonThemeData(
      style: (base.textButtonTheme.style ?? const ButtonStyle())
          .copyWith(textStyle: btnText),
    ),
    filledButtonTheme: FilledButtonThemeData(
      style: (base.filledButtonTheme.style ?? const ButtonStyle())
          .copyWith(textStyle: btnText),
    ),
  );
}

Future<void> _pumpPage(WidgetTester tester, GlobalKey key) async {
  tester.view.physicalSize = const Size(1500, 950);
  tester.view.devicePixelRatio = 1.0;
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);

  FishWorld.debugOverride = _snapshot;
  addTearDown(() => FishWorld.debugOverride = null);

  await tester.pumpWidget(MaterialApp(
    theme: cjkTheme(),
    home: Scaffold(
      backgroundColor: WhaleTokens.fishCanvasDark,
      body: RepaintBoundary(
        key: key,
        child: const Row(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Sidebar(width: 240, selected: NavRoute.platforms),
            Expanded(child: RoutePage(route: NavRoute.platforms)),
          ],
        ),
      ),
    ),
  ));
  await tester.pump(const Duration(milliseconds: 200));
}

Future<void> _capture(WidgetTester tester, GlobalKey key, String name) async {
  await tester.runAsync(() async {
    final boundary = key.currentContext!.findRenderObject() as RenderRepaintBoundary;
    final img = await boundary.toImage(pixelRatio: 1);
    final data = await img.toByteData(format: ui.ImageByteFormat.png);
    Directory(kOutDir).createSync(recursive: true);
    File('$kOutDir/$name').writeAsBytesSync(data!.buffer.asUint8List());
    img.dispose();
  });
}

void main() {
  final only = Platform.environment['PLATFORMS_SHOT'] == '1';

  setUpAll(() {
    _snapshot = FishSnapshot.fromJson(
        jsonDecode(_snapshotFile().readAsStringSync()) as Map<String, dynamic>);
  });

  testWidgets('一级 QQ 选中 · 二级 接入', (tester) async {
    await loadFonts();
    // 强制从 QQ·接入 起（不受上次停留影响）
    UiStore.set('fw.platforms.platform', '0');
    UiStore.set('fw.platforms.qqtab', '0');
    final key = GlobalKey();
    await _pumpPage(tester, key);
    await _capture(tester, key, '一级QQ选中-二级接入.png');
    await tester.pumpWidget(const SizedBox());
    await tester.pump(const Duration(milliseconds: 50));
  }, skip: !only);

  testWidgets('一级 B站 选中 · 无 QQ 二级', (tester) async {
    await loadFonts();
    UiStore.set('fw.platforms.platform', '0');
    UiStore.set('fw.platforms.qqtab', '0');
    final key = GlobalKey();
    await _pumpPage(tester, key);
    // 点一级「B站」，切过去再拍
    await tester.tap(find.text('B站'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 150));
    await _capture(tester, key, '一级B站选中-无QQ二级.png');
    await tester.pumpWidget(const SizedBox());
    await tester.pump(const Duration(milliseconds: 50));
  }, skip: !only);
}
