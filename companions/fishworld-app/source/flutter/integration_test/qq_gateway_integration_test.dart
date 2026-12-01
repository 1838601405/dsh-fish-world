import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import 'package:whale_girl/main.dart' as app;
import 'package:whale_girl/ui/fish_nav.dart';
import 'package:whale_girl/ui/sidebar.dart';

void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  testWidgets('桌面：已登录、开始接收', (tester) async {
    final cfg = File((Platform.environment['APPDATA'] ?? '.') + Platform.pathSeparator + '大肥鱼' + Platform.pathSeparator + 'qq_config.json');
    final backup = cfg.existsSync() ? cfg.readAsStringSync() : null;
    addTearDown(() {
      try {
        if (backup == null) { if (cfg.existsSync()) cfg.deleteSync(); }
        else cfg.writeAsStringSync(backup);
      } catch (_) {}
    });

    app.main();
    await tester.pumpAndSettle(const Duration(seconds: 2));
    FishNav.go(NavRoute.platforms);
    for (var i = 0; i < 12 && find.text('已登录').evaluate().isEmpty; i++) {
      await tester.pump(const Duration(milliseconds: 500));
    }
    expect(find.textContaining('已登录'), findsWidgets);

    await tester.tap(find.text('开始接收').first);
    for (var i = 0; i < 8 && find.textContaining('收发中').evaluate().isEmpty; i++) {
      await tester.pump(const Duration(milliseconds: 400));
    }
    expect(find.textContaining('收发中'), findsWidgets);

  });
}
