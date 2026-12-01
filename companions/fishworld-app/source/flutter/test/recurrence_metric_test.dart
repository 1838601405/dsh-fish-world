import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:whale_girl/data/fish_data.dart';

// 执行层度量在面板侧的判据（2026-11-21 主人要求四）。
//
// 定位：这不是"又一个数字"，是**执行层有没有真生效的证据**。
// 主人原话：「复现 ≥2 次 → 说明执行层或提示词没生效，面板标红并提示」。
void main() {
  group('复现度量的数据模型', () {
    test('从后端 JSON 解析：窗口 / 复现次数 / 是否超阈值', () {
      final r = FishRecurrence.fromJson({
        'corrections': 2,
        'windows': [
          {'correctionAt': 100, 'gate': 'self-diagnosis', 'recurred': 3, 'exceeded': true},
          {'correctionAt': 200, 'gate': 'commentary', 'recurred': 0, 'exceeded': false},
        ],
        'alarms': [
          {'correctionAt': 100, 'recurred': 3}
        ],
        'alarmText': '有 1 次纠正后同类问题又出现了',
      });
      expect(r.corrections, 2);
      expect(r.windows.length, 2);
      expect(r.windows[0].recurred, 3);
      expect(r.windows[0].exceeded, true);
      expect(r.windows[1].exceeded, false);
      expect(r.alarmCount, 1);
      expect(r.hasAlarm, true);
    });

    test('★ 没有警报时 hasAlarm=false（面板不标红）', () {
      final r = FishRecurrence.fromJson({
        'corrections': 1,
        'windows': [
          {'correctionAt': 100, 'recurred': 0, 'exceeded': false}
        ],
        'alarms': [],
        'alarmText': '',
      });
      expect(r.hasAlarm, false, reason: '★ 改了有效果就不该标红');
      expect(r.alarmText, '');
    });

    test('后端缺字段时退化为空（不崩、不显示）', () {
      final r = FishRecurrence.fromJson(null);
      expect(r.corrections, 0);
      expect(r.windows, isEmpty);
      expect(r.hasAlarm, false);
      expect(r.alarmText, '');
    });

    test('lastRecurred 取最近一次窗口的复现次数', () {
      final r = FishRecurrence.fromJson({
        'windows': [
          {'recurred': 3},
          {'recurred': 1},
        ],
      });
      expect(r.lastRecurred, 1, reason: '取最后一个窗口');
    });

    test('FishCorrections 带得上 recurrence', () {
      final c = FishCorrections.fromJson({
        'total': 1,
        'items': [],
        'recurrence': {
          'corrections': 1,
          'alarms': [{'recurred': 2}],
          'alarmText': '又犯了',
        },
      });
      expect(c.recurrence.hasAlarm, true);
      expect(c.recurrence.alarmText, '又犯了');
    });
  });

  group('源码接线', () {
    final src = File('lib/features/fish_growth_corrections.dart').readAsStringSync();

    test('★ 面板会按 hasAlarm 标红', () {
      expect(src.contains('c.recurrence.hasAlarm'), isTrue,
          reason: '★ 要真的读这个字段，不然度量白算');
    });

    test('★ 红字用的是 scheme.error（只有真没生效才红）', () {
      expect(src.contains('scheme.error'), isTrue);
      // 警戒横幅里要带原因文字
      expect(src.contains('alarmText'), isTrue);
    });

    test('没有警报时不渲染横幅（不留空盒子）', () {
      // 横幅被 if (...) ...[] 包着
      expect(RegExp(r'if \(c\.recurrence\.hasAlarm\) \.\.\.\[').hasMatch(src), isTrue,
          reason: '要用条件展开，不报警时一个字都不加');
    });
  });
}
