// L22/T3 判据：语音转写就绪判定（可失败）
//
// 判据：
//   1. 模型目录齐全（model.int8.onnx + tokens.txt）→ ready=true，报告 MB
//   2. 空目录 → ready=false
//   3. 只缺一个文件 → ready=false（且 why 指出缺哪个）
//   4. 必红反例：把「空目录」断言成 ready=true → 红
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:whale_girl/data/asr_probe.dart';

void main() {
  late Directory tmp;
  setUp(() => tmp = Directory.systemTemp.createTempSync('asrprobe-'));
  tearDown(() => tmp.deleteSync(recursive: true));

  test('判据1：模型齐全 → 已就绪（报告 MB）', () {
    File('${tmp.path}${Platform.pathSeparator}model.int8.onnx').writeAsBytesSync(List.filled(2 * 1024 * 1024, 0));
    File('${tmp.path}${Platform.pathSeparator}tokens.txt').writeAsStringSync('a\nb\n');
    final p = probeAsrModel(tmp.path);
    // ignore: avoid_print
    print('[ASR] 齐全 → ready=${p.ready} ${p.modelMb.toStringAsFixed(0)}MB 标签=${asrStatusLabel(p)}');
    expect(p.ready, isTrue);
    expect(p.modelMb, closeTo(2.0, 0.1));
    expect(asrStatusLabel(p), startsWith('已就绪'));
  });

  test('判据2：空目录 → 未就绪', () {
    final p = probeAsrModel(tmp.path);
    expect(p.ready, isFalse);
    expect(asrStatusLabel(p), '未就绪');
  });

  test('判据3：只缺 tokens.txt → 未就绪且说清缺什么', () {
    File('${tmp.path}${Platform.pathSeparator}model.int8.onnx').writeAsBytesSync([0, 1, 2]);
    final p = probeAsrModel(tmp.path);
    expect(p.ready, isFalse);
    expect(p.why, contains('tokens.txt'));
  });

  test('判据3b：没配目录 → 未就绪', () {
    final p = probeAsrModel('   ');
    expect(p.ready, isFalse);
    expect(p.why, contains('模型目录'));
  });
}
