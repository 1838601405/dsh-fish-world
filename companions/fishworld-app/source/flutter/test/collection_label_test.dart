// G 类判据（2026-11-28 全站排查）：内部标识不许糊给用户。
//
// 覆盖两层：
//   ① 四种形态的单测：stk_ / 32 位哈希 / 32 位哈希+扩展名 / 正常名；
//   ② 真实快照核对：快照里 displayName 就是内部键的那几条，标签必须都是「未命名图片」。
//      （报告 G 类点名 5 条；这条用真数据，避免单测只测到我造的字符串。）
import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:whale_girl/data/fish_data.dart';
import 'package:whale_girl/features/fish_collections.dart';

File _snapshotFile() {
  for (final p in ['assets/data/fish_snapshot.json', '../assets/data/fish_snapshot.json']) {
    final f = File(p);
    if (f.existsSync()) return f;
  }
  throw StateError('找不到 assets/data/fish_snapshot.json');
}

bool _looksInternal(String s) =>
    s.startsWith('stk_') ||
    RegExp(r'^[0-9a-fA-F]{32}$').hasMatch(s) ||
    RegExp(r'^[0-9a-fA-F]{32}\.[A-Za-z0-9]+$').hasMatch(s);

void main() {
  group('collectionLabel 四种形态', () {
    test('stk_ 前缀 → 未命名图片', () {
      expect(collectionLabel(const FishCollectionItem(name: 'stk_mvun7g73_hky0hb.jpg', displayName: 'stk_mvun7g73_hky0hb')), '未命名图片');
      // displayName 空、退回 name 的类型：也要兜（name 带扩展名）
      expect(collectionLabel(const FishCollectionItem(name: 'stk_mvun7g73_hky0hb.jpg')), '未命名图片');
    });

    test('32 位哈希 → 未命名图片', () {
      expect(collectionLabel(const FishCollectionItem(name: 'x.jpg', displayName: 'acc4a7041ee0bbaba5490435e9395482')), '未命名图片');
    });

    test('32 位哈希 + 扩展名 → 未命名图片', () {
      expect(collectionLabel(const FishCollectionItem(name: 'acc4a7041ee0bbaba5490435e9395482.jpeg')), '未命名图片');
    });

    test('正常名原样显示（含空 displayName 退回 name）', () {
      expect(collectionLabel(const FishCollectionItem(name: 'a.jpg', displayName: '海边日落')), '海边日落');
      expect(collectionLabel(const FishCollectionItem(name: '海边日落.jpg')), '海边日落.jpg');
      // 32 位里混了非十六进制字符 ⇒ 不是哈希，别误伤
      expect(collectionLabel(const FishCollectionItem(name: 'y.png', displayName: 'zz4a7041ee0bbaba5490435e9395482')), 'zz4a7041ee0bbaba5490435e9395482');
    });

    test('两边都空 → 未命名图片（边界）', () {
      expect(collectionLabel(const FishCollectionItem()), '未命名图片');
    });
  });

  group('真实快照：内部键条目全部兜住', () {
    test('快照里 displayName 是内部键的条目，标签都是「未命名图片」', () {
      final snap = FishSnapshot.fromJson(
          jsonDecode(_snapshotFile().readAsStringSync()) as Map<String, dynamic>);
      final items = snap.gallery.items;
      final hits = items.where((e) => _looksInternal(e.displayName) || _looksInternal(e.name)).toList();
      // 报告 G 类：4 个 stk_ + 1 个 32 位哈希 = 5 条
      expect(hits.length, 5, reason: '★ 快照里的内部键条目数变了（报告数是 5）⇒ 先核数据再改这条');
      for (final e in hits) {
        expect(collectionLabel(e), '未命名图片', reason: '★ ${e.name} 的内部键被显示出来了');
      }
      // 阳性对照：正常条目不会被一起兜掉（否则「全兜住」是假绿）
      final normal = items.where((e) => !_looksInternal(e.displayName) && !_looksInternal(e.name)).toList();
      expect(normal, isNotEmpty, reason: '要有正常条目作对照');
      expect(normal.every((e) => collectionLabel(e) != '未命名图片'), isTrue,
          reason: '★ 正常名被误兜成「未命名图片」了');
    });
  });
}
