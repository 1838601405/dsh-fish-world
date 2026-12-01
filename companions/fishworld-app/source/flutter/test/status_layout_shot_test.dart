// 鱼的状页布局的**截图**脚本（2026-11-28 工单【六、交差】：两个窗宽各一张）。
//
// 只在点名要图时跑，全量 `flutter test` 时跳过（截图会写盘、还慢）。
//
//   cd flutter
//   $env:STATUS_SHOT=1; flutter test test/status_layout_shot_test.dart
//
// ★ 为什么用**运行时环境变量**而不是 `--dart-define` + `bool.fromEnvironment`：
//   实测全量 `flutter test` 时这两个用例**还是跑了**（盘上的 png 被重写）——
//   dart-define 是编译期常量，前面用 `--dart-define` 编过的内核被增量复用了，
//   于是「跳过」形同虚设。环境变量是运行时读的，全量跑时一定读不到，skip 才真。
//
// 出图：仓库 docs/基准/状态页布局-20261128/ 下
//   窗口1200x900.png / 窗口1600x900.png
//
// 说明：这是 widget 渲染器出图（同一套 Widget 树 + 本机微软雅黑），不是抓真机窗口；
// 但它**带侧栏**（240，见 app_shell.dart），所以图宽 = 窗宽，画面就是窗口里那一块。
import 'dart:io';
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:whale_girl/data/fish_data.dart';
import 'package:whale_girl/features/fish_status.dart';
import 'package:whale_girl/theme/whale_tokens.dart';
import 'package:whale_girl/ui/sidebar.dart';

import 'status_fixture.dart';

const String kOutDir = 'E:/WhaleGirl/docs/基准/状态页布局-20261128';

Future<void> loadFonts() async {
  final loader = FontLoader('Msyh');
  final bytes = File('C:/Windows/Fonts/msyh.ttc').readAsBytesSync();
  loader.addFont(Future<ByteData>.value(ByteData.view(bytes.buffer)));
  await loader.load();
  // 图标字体也要显式加载，否则侧栏和卡片右上角全是「豆腐块」（测试环境没有系统图标字体）。
  const iconFont = 'E:/tools/flutter/bin/cache/artifacts/material_fonts/materialicons-regular.otf';
  if (File(iconFont).existsSync()) {
    final icons = FontLoader('MaterialIcons');
    final ib = File(iconFont).readAsBytesSync();
    icons.addFont(Future<ByteData>.value(ByteData.view(ib.buffer)));
    await icons.load();
  }
}

/// 让全站文字都落到微软雅黑上（主题里那 8 档字号不带 fontFamily）。
///
/// 两处要单独补：主题的 textTheme（正文/标题）与**按钮**的 ButtonStyle.textStyle —
/// 按钮那层是绝对样式，不继承 textTheme，不补的话「展开全文」会渲染成三个豆腐块。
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
      style: (base.textButtonTheme.style ?? const ButtonStyle()).copyWith(textStyle: btnText),
    ),
    filledButtonTheme: FilledButtonThemeData(
      style: (base.filledButtonTheme.style ?? const ButtonStyle()).copyWith(textStyle: btnText),
    ),
  );
}

Future<void> shot(WidgetTester tester, String name, Size size) async {
  tester.view.physicalSize = size;
  tester.view.devicePixelRatio = 1.0;
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);

  final key = GlobalKey();
  FishWorld.debugOverride = statusFixture();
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
            Sidebar(width: 240, selected: NavRoute.status),
            Expanded(child: FishStatusPage()),
          ],
        ),
      ),
    ),
  ));
  await tester.pump(const Duration(milliseconds: 120));

  // 头像走的是 AssetImage，pump 不等图片解码 —— 不先 precache 的话
  // 1200 那张会拍到「一个空蓝色的圈」。precache 必须在 runAsync 里做（真实异步）。
  await tester.runAsync(() async {
    try {
      await precacheImage(const AssetImage('assets/avatar.png'), tester.element(find.byType(FishStatusPage)));
    } catch (_) {
      // 图片不在也算能拍（hero 会退成纯色圆），不要让截图任务挂掉
    }
  });
  await tester.pump(const Duration(milliseconds: 60));

  // ★ toImage 必须放进 runAsync：在 testWidgets 的假时钟 zone 里直接 await 它，
  //   图能出来（png 字节都拿到了），但**这个测试永远不算完** ——
  //   实测 `flutter test` 会卡在「did not complete」直到进程被强杀。
  //   （owner_card_shot_test 那条「toImage 会让套件挂住」的注释，根因就是这个。）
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
  // 运行时读环境变量（不是编译期常量）：全量 `flutter test` 时一定读不到 ⇒ 真跳过。
  final only = Platform.environment['STATUS_SHOT'] == '1';

  testWidgets('1200×900', (tester) async {
    await loadFonts();
    await shot(tester, '窗口1200x900.png', const Size(1200, 900));
  }, skip: !only);

  testWidgets('1600×900', (tester) async {
    await loadFonts();
    await shot(tester, '窗口1600x900.png', const Size(1600, 900));
  }, skip: !only);
}