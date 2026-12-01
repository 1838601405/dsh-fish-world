// 界面收口 v4【一、4】判据：加载态是骨架屏，不是一张灰卡。
//
// 「切页不再白闪成一张卡」= 加载期应该看到**多块**占位（骨架），
// 而不是一个 320×140 的「读取中…」卡。
//
// 造法：传一个永不完成的 Future，pump 一帧，此时必在 loading 态。
import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:whale_girl/core/ui_motion.dart';
import 'package:whale_girl/data/fish_data.dart';
import 'package:whale_girl/features/fish_wishes.dart';

void main() {
  testWidgets('★ v4·4：鱼的请求加载期是骨架屏（多块 ShimmerBox），不是单张灰卡', (tester) async {
    // 永不完成 → 稳定停在 loading
    final never = Completer<FishSnapshot>();

    await tester.pumpWidget(MaterialApp(
      home: Scaffold(body: FishWishesPage(future: never.future)),
    ));
    await tester.pump(const Duration(milliseconds: 16));

    // 骨架特征：多块 ShimmerBox
    final shimmers = find.byType(ShimmerBox);
    expect(shimmers, findsWidgets,
        reason: '加载期应该有 ShimmerBox 骨架块');

    // 反面：不该出现「读取中…」那种单张灰卡
    // FishLoadingCard 的标题固定是「读取中…」
    expect(find.text('读取中…'), findsNothing,
        reason: '还在用默认 FishLoadingCard（一张灰卡）说明骨架没接上');

    // 骨架至少 3 块（hero + pending + decided）
    expect(shimmers.evaluate().length, greaterThanOrEqualTo(3),
        reason: '骨架要照真实布局摆（hero + 两张半宽），不是随便一块');
  });
}
