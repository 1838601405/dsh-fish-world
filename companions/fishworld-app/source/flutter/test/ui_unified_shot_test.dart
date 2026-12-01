// UI 一致性收口（2026-11-29）· 截图脚本
//
//   cd flutter
//   $env:UISHOT=1; flutter test test/ui_unified_shot_test.dart
//
// 出图：仓库 docs/基准/UI一致性收口-20261129/
//   01-鱼的成长 / 02-鱼的设定 / 03-设置-数据卡 / 04-关于 / 05-鱼的请求 / 06-鱼与世界
//
// ★ 这是 widget 渲染器出的图（同一套树 + 微软雅黑），不是真机截屏；
//   真机还要看 hover 手感和字体发糊程度。
import 'dart:convert';
import 'dart:io';
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:whale_girl/data/fish_data.dart';
import 'package:whale_girl/main.dart';
import 'package:whale_girl/theme/whale_tokens.dart';

const String kOutDir = 'E:/WhaleGirl/docs/基准/UI一致性收口-20261129';

late FishSnapshot _snapshot;

File _snapshotFile() {
  for (final p in ['assets/data/fish_snapshot.json', '../assets/data/fish_snapshot.json']) {
    final f = File(p);
    if (f.existsSync()) return f;
  }
  throw StateError('找不到 fish_snapshot.json');
}

Future<void> _loadFonts() async {
  // ★ 用**单文件 TTF**：msyh.ttc 是字体集合，Flutter 只吃第一张脸，
  //   实测会出现「同一个字符串里有的字豆腐块、有的正常」（数字和「本」丢字）。
  final font = const ['C:/Windows/Fonts/simhei.ttf', 'C:/Windows/Fonts/simsun.ttc']
      .firstWhere((p) => File(p).existsSync(), orElse: () => 'C:/Windows/Fonts/msyh.ttc');
  final bytes = File(font).readAsBytesSync();
  for (final fam in ['Noto Sans SC', 'Segoe UI', 'Msyh', 'Roboto']) {
    final loader = FontLoader(fam);
    loader.addFont(Future<ByteData>.value(ByteData.view(bytes.buffer)));
    await loader.load();
  }
}

void main() {
  final only = Platform.environment['UISHOT'] == '1';

  setUpAll(() {
    _snapshot = FishSnapshot.fromJson(
        jsonDecode(_snapshotFile().readAsStringSync()) as Map<String, dynamic>);
  });

  testWidgets('五页 + 平台页', (tester) async {
    await _loadFonts();
    // ★ 2400 高：设置页很长，数据卡在最底部；不高一点它就不进视口、不 build。
    tester.view.physicalSize = const Size(1500, 2400);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    FishWorld.debugLoader = () async => _snapshot;
    await FishWorld.reload();

    final key = GlobalKey();
    await tester.pumpWidget(RepaintBoundary(key: key, child: const WhaleGirlApp()));
    await tester.pump();
    Directory(kOutDir).createSync(recursive: true);

    Future<void> shot(String name) async {
      for (var i = 0; i < 8; i++) {
        await tester.pump(const Duration(milliseconds: 80));
      }
      await tester.runAsync(() async {
        final b = key.currentContext!.findRenderObject() as RenderRepaintBoundary;
        final img = await b.toImage(pixelRatio: 1);
        final data = await img.toByteData(format: ui.ImageByteFormat.png);
        File('$kOutDir/$name.png').writeAsBytesSync(data!.buffer.asUint8List());
        img.dispose();
      });
    }

    for (final entry in const [
      ['01-鱼的成长', '鱼的成长'],
      ['02-鱼的设定', '鱼的设定'],
      ['03-设置-数据卡', '设置'],
      ['04-关于', '关于'],
      ['05-鱼的请求', '鱼的请求'],
      ['06-鱼与世界', '鱼与世界'],
    ]) {
      await tester.tap(find.text(entry[1]).first);
      await shot(entry[0]);
    }
    FishWorld.debugLoader = null;
    FishWorld.resetCache();
  }, skip: !only);
}
