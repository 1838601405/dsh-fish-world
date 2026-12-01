// L1 离线入口判据（2026-11-30）
//
// 判据：
//   1. 快照带 offline.missed → FishSnapshot.offlineMissed 读出来
//   2. missed == 0 时鱼的状态页不出现「离线期间有」卡（不污染正常布局）
//   3. missed > 0 时出现（源码级断言：卡片 id/文案存在）
import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:whale_girl/data/fish_data.dart';

Map<String, dynamic> _base() {
  for (final p in ['assets/data/fish_snapshot.v1.json', 'flutter/assets/data/fish_snapshot.v1.json']) {
    final f = File(p);
    if (f.existsSync()) return jsonDecode(f.readAsStringSync()) as Map<String, dynamic>;
  }
  throw StateError('缺 v1 样本');
}

void main() {
  test('判据1：offline.missed 解析', () {
    final raw = _base()..['offline'] = {'missed': 7, 'at': '2026-11-30T07:00:00.000Z'};
    final snap = FishSnapshot.fromJson(raw);
    // ignore: avoid_print
    print('[离线] missed=${snap.offlineMissed} at=${snap.offlineAt}');
    expect(snap.offlineMissed, 7);
    expect(snap.offlineAt, contains('2026-11-30'));
  });

  test('判据2：没有 offline 字段时按 0（不影响既有页面）', () {
    final snap = FishSnapshot.fromJson(_base());
    expect(snap.offlineMissed, 0);
    expect(snap.offlineAt, '');
  });

  test('判据3：状态页有离线卡（源码级，删掉必红）', () {
    final src = File('lib/features/fish_status.dart').readAsStringSync();
    expect(src, contains("id: 'status-offline'"));
    expect(src, contains('离线期间有'));
  });
}
