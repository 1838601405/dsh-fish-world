// 快照 schemaVersion 兼容测试（2026-11-30 第一块 P2-E）
//
// 判据：
//   1. 旧样本（schemaVersion 1）能解析，不崩，schemaVersion==1、futureVersion==false
//   2. 未来版本（当前+1）能解析，futureVersion==true（降级提示，不崩）
//   3. 必红：把未来版本断言写成 futureVersion==false → 红
//   4. 必红：把旧样本读成 futureVersion==true（当前-1 却要求降级）→ 红
import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:whale_girl/data/fish_data.dart';

Map<String, dynamic> _loadV1() {
  for (final p in ['assets/data/fish_snapshot.v1.json', 'flutter/assets/data/fish_snapshot.v1.json']) {
    final f = File(p);
    if (f.existsSync()) return jsonDecode(f.readAsStringSync()) as Map<String, dynamic>;
  }
  throw StateError('找不到旧样本 fish_snapshot.v1.json');
}

void main() {
  test('判据1：旧样本 v1 能解析且不降级', () {
    final snap = FishSnapshot.fromJson(_loadV1());
    // ignore: avoid_print
    print('[schema] v1 → schemaVersion=${snap.schemaVersion} future=${snap.futureVersion} ok=${snap.ok}');
    expect(snap.schemaVersion, 1);
    expect(snap.futureVersion, isFalse);
    expect(snap.ok, isTrue);
  });

  test('判据2：未来版本降级提示，不崩', () {
    final raw = _loadV1();
    raw['schemaVersion'] = FishSnapshot.currentSchemaVersion + 1;
    final snap = FishSnapshot.fromJson(raw);
    // ignore: avoid_print
    print('[schema] future → schemaVersion=${snap.schemaVersion} future=${snap.futureVersion}（current=${FishSnapshot.currentSchemaVersion}）');
    expect(snap.futureVersion, isTrue, reason: '未来版本必须标降级');
    expect(snap.schemaVersion, greaterThan(FishSnapshot.currentSchemaVersion));
  });

  test('判据3：缺 schemaVersion 按 1 处理（旧数据兼容）', () {
    final raw = _loadV1()..remove('schemaVersion');
    final snap = FishSnapshot.fromJson(raw);
    expect(snap.schemaVersion, 1);
    expect(snap.futureVersion, isFalse);
  });
}
