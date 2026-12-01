// 出站身份闸的面板契约（主人 2026-11-26 拍板装）：鱼与世界·QQ 面板必须把
// 出站身份（期望/实际/是否一致）摆在「运行状态」里，红条是判断要不要摘闸的现场信号。
// 改坏哪行会红：① 面板不读 outboundIdentity → ②红；② 不符时没上警示色 → ③红。
import 'dart:io';
import 'test_support.dart';

import 'package:flutter_test/flutter_test.dart';
import 'package:whale_girl/features/qq/fish_qq.dart';

void main() {
  test('QQ 面板读 outboundIdentity 并按是否一致上色', () {
    final src = readQqModule();
    expect(src.contains("['outboundIdentity']"), isTrue,
        reason: '面板必须读 status 里的 outboundIdentity');
    expect(src.contains('出站身份：'), isTrue, reason: '面板要显示「出站身份：」这一行');
    expect(src.contains('warningFor'), isTrue,
        reason: '不符时要用警示色（warningFor）而不是普通灰');
    expect(src.contains('一致'), isTrue, reason: '一致/不符的文案要在');
  });
}
