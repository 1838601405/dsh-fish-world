// L4 · 引导状态持久化（桥侧 ui_state.json）
//
// 判据（对应台账 L4 的四条）：
//   1 桌面优先桥：桥有值 ⇒ 覆盖本地镜像（桌面）；Web 只在内存里用
//   2 断桥不崩不重置：桥读不到 ⇒ 返回 null，本地值原样保留
//   3 写穿：桌面本地立即生效（断桥也能用），再推桥；桥写失败不回滚
//   4 桥说 hidden=1 ⇒ 引导条不渲染；桥说 collapsed=1 ⇒ 收起条
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:whale_girl/data/local_store_io.dart' as ls;
import 'package:whale_girl/data/ui_state_sync.dart';
import 'package:whale_girl/features/ui_kit/setup_checklist.dart';

void main() {
  late Directory dir;
  final origLoad = uiStateLoadImpl;
  final origSave = uiStateSaveImpl;

  setUp(() {
    dir = Directory.systemTemp.createTempSync('wg-uistate-');
    ls.useLocalStoreDirForTest(dir.path);
  });

  tearDown(() {
    uiStateLoadImpl = origLoad;
    uiStateSaveImpl = origSave;
    try {
      dir.deleteSync(recursive: true);
    } catch (_) {}
  });

  test('判据1：桌面优先桥 —— 桥有值就覆盖本地镜像', () async {
    ls.writeLocal('fw.setup.hidden', '0');
    uiStateLoadImpl = () async => {'fw.setup.hidden': '1', 'fw.setup.collapsed': '1'};

    final remote = await uiStateLoadPreferred();

    expect(remote?['fw.setup.hidden'], '1');
    expect(ls.readLocal('fw.setup.hidden'), '1', reason: '桌面要把桥的值镜像进本地（断桥后还有得用）');
    expect(ls.readLocal('fw.setup.collapsed'), '1');
  });

  test('判据2：断桥不崩不重置 —— 桥读不到就保留本地', () async {
    ls.writeLocal('fw.setup.hidden', '1');
    uiStateLoadImpl = () async => null;

    final remote = await uiStateLoadPreferred();

    expect(remote, isNull);
    expect(ls.readLocal('fw.setup.hidden'), '1', reason: '断桥不许把本地的「已关闭」重置回显示');
  });

  test('判据1b：迁移 —— 桥缺的键用本地补种，桥已有的不覆盖', () async {
    ls.writeLocal('fw.setup.hidden', '1');
    ls.writeLocal('fw.setup.collapsed', '0');
    final saved = <String, String>{};
    uiStateSaveImpl = (k, v) async {
      saved[k] = v;
      return true;
    };

    await uiStateSeedMissingBridge({'fw.setup.collapsed': '1'});

    expect(saved, {'fw.setup.hidden': '1'},
        reason: '桥已有 collapsed=1，不能被本地 0 覆盖；只补桥缺的 hidden');
  });

  test('判据2b：桥抛异常也不崩', () async {    uiStateLoadImpl = () async => throw StateError('bridge boom');
    final remote = await uiStateLoadPreferred();
    expect(remote, isNull);
  });

  test('判据3：写穿 —— 本地立即生效 + 推桥；桥失败不回滚', () async {
    final calls = <String>[];
    uiStateSaveImpl = (k, v) async {
      calls.add('$k=$v');
      return false; // 桥写失败
    };

    final ok = await uiStateWriteThrough('fw.setup.hidden', '1');

    expect(ok, isFalse);
    expect(ls.readLocal('fw.setup.hidden'), '1', reason: '桥失败也要保留本地写入（断桥可用）');
    expect(calls, ['fw.setup.hidden=1']);
  });

  Future<void> pumpChecklist(WidgetTester tester, Map<String, String>? state) async {
    await tester.pumpWidget(MaterialApp(
      home: Scaffold(
        body: SingleChildScrollView(
          child: FishSetupChecklist(
            debugSteps: const [
              (title: '第一步', desc: '说明', done: false),
              (title: '第二步', desc: '说明', done: false),
            ],
            debugUiState: state,
          ),
        ),
      ),
    ));
    await tester.pump();
  }

  testWidgets('判据4：桥说 hidden=1 ⇒ 引导条不渲染', (tester) async {
    await pumpChecklist(tester, {'fw.setup.hidden': '1', 'fw.setup.collapsed': '0'});
    expect(find.byKey(const ValueKey('setup-guide')), findsNothing);
    expect(find.byKey(const ValueKey('setup-guide-collapsed')), findsNothing);
  });

  testWidgets('判据4b：桥说 collapsed=1 ⇒ 只留收起条', (tester) async {
    await pumpChecklist(tester, {'fw.setup.hidden': '0', 'fw.setup.collapsed': '1'});
    expect(find.byKey(const ValueKey('setup-guide-collapsed')), findsOneWidget);
    expect(find.byKey(const ValueKey('setup-guide')), findsNothing);
  });

  testWidgets('判据4c：桥什么都没说 ⇒ 正常展开（回退本地默认）', (tester) async {
    await pumpChecklist(tester, null);
    expect(find.byKey(const ValueKey('setup-guide')), findsOneWidget);
  });
}
