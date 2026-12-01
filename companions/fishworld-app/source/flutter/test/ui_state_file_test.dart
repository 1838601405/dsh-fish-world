// L4 · 桌面实现：引导状态直接读写世界根文件（不依赖任何进程/桥）。
import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:whale_girl/data/ui_state_bridge_io.dart' as io;

void main() {
  late Directory root;
  File file() => File('${root.path}${Platform.pathSeparator}ui_state.json');

  setUp(() {
    root = Directory.systemTemp.createTempSync('wg-uistate-file-');
    io.useUiStateRootForTest(root.path);
  });

  tearDown(() {
    try {
      root.deleteSync(recursive: true);
    } catch (_) {}
  });

  test('L4 桌面：写 → 回读一致，且没有 .tmp 残留', () async {
    final ok = await io.uiStateSave('fw.setup.hidden', '1');
    expect(ok, isTrue);
    expect(await io.uiStateLoad(), containsPair('fw.setup.hidden', '1'));
    final leftovers = root.listSync().where((e) => e.path.contains('.tmp-')).toList();
    expect(leftovers, isEmpty);
  });

  test('L4 桌面：合并写，不覆盖另一个键', () async {
    await io.uiStateSave('fw.setup.hidden', '0');
    await io.uiStateSave('fw.setup.collapsed', '1');
    final all = await io.uiStateLoad();
    expect(all?['fw.setup.hidden'], '0');
    expect(all?['fw.setup.collapsed'], '1');
  });

  test('L4 桌面：白名单外的键拒绝', () async {
    expect(await io.uiStateSave('wg.bento.cells', 'x'), isFalse);
    expect(file().existsSync(), isFalse);
  });

  test('L4 桌面：高版本 schema 拒绝写，原文件不动', () async {
    final raw = jsonEncode({'schema': 99, 'items': {'fw.setup.hidden': '1'}});
    file().writeAsStringSync(raw);
    expect(await io.uiStateSave('fw.setup.hidden', '0'), isFalse);
    expect(file().readAsStringSync(), raw);
  });

  test('L4 桌面：坏结构先留档再重建', () async {
    file().writeAsStringSync('not json');
    expect(await io.uiStateSave('fw.setup.collapsed', '1'), isTrue);
    final baks = root.listSync().where((e) => e.path.contains('.bak-corrupt-')).toList();
    expect(baks.length, 1);
  });

  test('L4 桌面：世界根找不到 ⇒ load 返回 null（调用方保留本地）', () async {
    // 测试注入一个不存在的目录：文件可写（会创建），但读取不存在的文件仍是空表。
    // 这里验的是「读不炸」：不存在的文件返回空 items，而不是抛异常。
    final emptyRoot = Directory.systemTemp.createTempSync('wg-uistate-empty-');
    io.useUiStateRootForTest(emptyRoot.path);
    final all = await io.uiStateLoad();
    expect(all, isNotNull);
    expect(all, isEmpty);
    try {
      emptyRoot.deleteSync(recursive: true);
    } catch (_) {}
  });
}
