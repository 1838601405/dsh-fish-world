// 切页不闪 / 不重拉（2026-11-29 工单）· 阶段一判据
//
// 判据 1：切回**已访问过**的页 → 首帧就是内容，不出骨架
// 判据 2：切页 5 次，真拉取次数 ≤ 1（节流）；reload() 不受节流限制（阳性对照）
// 判据 4：首帧耗时，有缓存 / 没缓存 两轮同机对比（只报数，不跟 CI 抖动作绝对值比较）
//
// ★ 为什么要「新 key 重建一次」来模拟切页：阶段一还没有保活（那是阶段二），
//   真实切页就是整棵 dispose + 重建。用新 key 强制重建 == 同一个现场。
import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:whale_girl/data/fish_data.dart';
import 'package:whale_girl/features/fish_collections.dart';
import 'package:whale_girl/features/fish_common.dart' show FishLoadingCard;
import 'package:whale_girl/features/fish_diary.dart';
import 'package:whale_girl/features/fish_growth.dart';
import 'package:whale_girl/features/fish_memory.dart';
import 'package:whale_girl/features/fish_overview.dart';
import 'package:whale_girl/features/fish_status.dart';
import 'package:whale_girl/features/fish_wishes.dart';
import 'package:whale_girl/features/ui_kit/ui_kit.dart';
import 'package:whale_girl/ui/card_kit.dart';

FishSnapshot? _snapshot;

File _snapshotFile() {
  for (final p in ['assets/data/fish_snapshot.json', '../assets/data/fish_snapshot.json']) {
    final f = File(p);
    if (f.existsSync()) return f;
  }
  throw StateError('找不到 assets/data/fish_snapshot.json');
}

const Size kWide = Size(1500, 1000);

/// 骨架的唯一把手：每个页面的 `_skeleton` 根都挂了 `page-skeleton` 这个 key
/// （阶段一顺手补的；不给把手，判据 1 就只能靠「某个字在不在」，很容易假绿）。
final Finder _skeleton = find.byKey(const ValueKey('page-skeleton'));
final Finder _loadingCard = find.byType(FishLoadingCard);

bool _hasContent(WidgetTester tester) =>
    find.byType(FishUiCard).evaluate().isNotEmpty ||
    find.byType(AppCard).evaluate().isNotEmpty ||
    find.byType(FishEmpty).evaluate().isNotEmpty;

/// 「内容真的出来了」= 没有骨架/加载卡，且有真卡。
/// ★ 只看 [_hasContent] 不够：FishLoadingCard 里面也包着一张 FishUiCard（实测踩过，
///   冷启动也会被判成「一帧就出内容」）。
bool _contentVisible(WidgetTester tester) =>
    _loadingGone(tester) && _hasContent(tester);

/// 骨架/加载卡都没了。
/// ★ 冷启动（没有缓存）最后可能落到「空态」而不是真卡 —— 那种情况也算「加载结束」，
///   所以判据 4 量的是这个，不是 [_contentVisible]。
bool _loadingGone(WidgetTester tester) =>
    _skeleton.evaluate().isEmpty && _loadingCard.evaluate().isEmpty;

int _seq = 0;

/// 用「新 key」pump 这个页面并**只等一帧**（首帧）。
Future<void> _pumpFirstFrame(WidgetTester tester, Widget Function() page) async {
  tester.view.physicalSize = kWide;
  tester.view.devicePixelRatio = 1.0;
  await tester.pumpWidget(MaterialApp(
    home: Scaffold(body: KeyedSubtree(key: ValueKey('page-${_seq++}'), child: page())),
  ));
}

void main() {
  final pages = <String, Widget Function()>{
    '总览': () => const FishOverviewPage(),
    '鱼的日记': () => const FishDiaryPage(),
    '鱼的请求': () => const FishWishesPage(),
    '鱼的成长': () => const FishGrowthPage(),
    '鱼的记忆': () => const FishMemoryPage(),
    '鱼的状态': () => const FishStatusPage(),
    '鱼的收藏': () => const FishCollectionsPage(),
  };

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
  for (final entry in pages.entries) {
    testWidgets('判据1（${entry.key}）：切回已访问页，首帧是内容不是骨架', (tester) async {
      // 「之前访问过」= 缓存里已经有快照（firstFrame 的同步来源）。
      // ★ 不能用 debugOverride 预热：那条路直接返回、根本不写缓存（实测 cached 恒 null）。
      FishWorld.debugOverride = null;
      FishWorld.resetCache();
      FishWorld.seedCacheForTest(_snapshot!);
      expect(FishWorld.firstFrame, isNotNull, reason: '前置：同步缓存必须在位');

      // 新页从零建 == 真实切页（旧页 dispose、新页 initState 重跑），只看首帧
      await _pumpFirstFrame(tester, () => entry.value());

      expect(_skeleton, findsNothing, reason: '★ ${entry.key} 首帧还在画骨架（缓存命中却先闪一下）');
      expect(_loadingCard, findsNothing, reason: '★ ${entry.key} 首帧还在画 FishLoadingCard');
      expect(_hasContent(tester), isTrue, reason: '★ ${entry.key} 首帧没有任何内容（卡/空态都没有）');
    });
  }

  // ───────────── 判据 2 ─────────────
  testWidgets('判据2：切页 5 次，真拉取次数 ≤ 1（30s 节流）', (tester) async {
    // 不用 debugOverride：那条路不会进 load 的拉取分支，计数会恒 0（假绿）。
    // 用一个**立刻完成**的 loader：真拉取在假时钟下不回来，_pending 一直不空 ⇒
    // 第二次以后的切页会被「已有在途请求」挡掉，节流拿掉也数不出多次（实测过）。
    FishWorld.debugOverride = null;
    FishWorld.resetCache();
    FishWorld.debugLoader = () async => _snapshot!;
    FishWorld.seedCacheForTest(_snapshot!);
    expect(FishWorld.debugPullCount, 0);

    final order = ['总览', '鱼的日记', '鱼的请求', '鱼的成长', '鱼的记忆'];
    for (var i = 0; i < order.length; i++) {
      await _pumpFirstFrame(tester, pages[order[i]]!);
      // 让 loader 的 future 完成、_pending 清空（否则下一次切页被合并掉）
      await tester.pump(const Duration(milliseconds: 50));
      await tester.pump(const Duration(milliseconds: 50));
    }
    final total = FishWorld.debugPullCount;
    // ignore: avoid_print
    print('[判据2] 切 5 页：pulls=$total（节流 30s，应 ≤1）');
    expect(total, lessThanOrEqualTo(1), reason: '★ 切页顺手重拉了 $total 次（应 ≤1）');

    // 阳性对照：reload()（写操作后的强制刷）**不许**被节流挡住。
    // ★ 只断言「它立刻起了一次拉取」—— 不 await：真拉取在假时钟下不回来。
    final before = FishWorld.debugPullCount;
    FishWorld.reload();
    // ignore: avoid_print
    print('[判据2·对照] reload 之后 pulls=${FishWorld.debugPullCount}（前 $before）');
    expect(FishWorld.debugPullCount, greaterThan(before), reason: '★ reload 被节流挡住了 —— 写操作后页面会不更新');
    FishWorld.debugLoader = null;
  });

  // ───────────── 判据 4 ─────────────
  //
  // ★ 量的口径：**首帧能不能直接看到内容**（帧数）+ 那一帧的构建耗时。
  //   · 不能只量「有缓存那一帧的构建耗时」：骨架比内容便宜（块少），单帧比下来
  //     有缓存反而更慢（实测 25.2ms vs 11.2ms），那是误导；
  //   · 也不能在测试里等冷启动跑完：假时钟下 asset 那条路不来（实测 40 帧还没完），
  //     所以「无缓存」只断言**首帧是骨架**（这正好是判据 5 里「撤掉 cached 首帧」的必红姿势）。
  testWidgets('判据4：有缓存一帧出内容；撤掉缓存首帧是骨架', (tester) async {
    tester.view.physicalSize = kWide;
    tester.view.devicePixelRatio = 1.0;

    Future<int> warmFrameMicros() async {
      FishWorld.debugOverride = null;
      await tester.pumpWidget(const MaterialApp(home: Scaffold(body: SizedBox())));
      await tester.pump(const Duration(milliseconds: 300));
      FishWorld.resetCache();
      FishWorld.seedCacheForTest(_snapshot!);
      final sw = Stopwatch()..start();
      await tester.pumpWidget(MaterialApp(
        home: Scaffold(body: KeyedSubtree(key: ValueKey('w-${_seq++}'), child: const FishStatusPage())),
      ));
      sw.stop();
      expect(_loadingGone(tester), isTrue, reason: '★ 有缓存却还在骨架（一帧都没顶住）');
      expect(_hasContent(tester), isTrue, reason: '★ 有缓存首帧没有真卡');
      return sw.elapsedMicroseconds;
    }

    Future<int> coldFrameMicros() async {
      FishWorld.debugOverride = null;
      await tester.pumpWidget(const MaterialApp(home: Scaffold(body: SizedBox())));
      await tester.pump(const Duration(milliseconds: 300));
      FishWorld.resetCache();
      final sw = Stopwatch()..start();
      await tester.pumpWidget(MaterialApp(
        home: Scaffold(body: KeyedSubtree(key: ValueKey('c-${_seq++}'), child: const FishStatusPage())),
      ));
      sw.stop();
      expect(_loadingGone(tester), isFalse, reason: '★ 没缓存首帧竟然没骨架 —— 那这条判据没在量东西');
      return sw.elapsedMicroseconds;
    }

    final warm = await warmFrameMicros();
    final cold = await coldFrameMicros();
    // ignore: avoid_print
    print('[判据4] 状态页首帧：有缓存 ${warm}µs（1 帧出内容）· 无缓存 ${cold}µs（首帧骨架）');
    FishWorld.resetCache();
  });
}
