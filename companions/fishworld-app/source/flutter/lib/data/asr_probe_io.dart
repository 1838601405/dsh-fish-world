// 桌面端实现：真查文件系统（2026-12-01 L22/T3）
import 'dart:io';

import 'asr_probe.dart';

AsrProbe probeAsrModel(String dir) {
  final d = dir.trim();
  if (d.isEmpty) return const AsrProbe(false, 0, '', '没配模型目录');
  final onnx = File('$d${Platform.pathSeparator}model.int8.onnx');
  final tokens = File('$d${Platform.pathSeparator}tokens.txt');
  final hasOnnx = onnx.existsSync();
  final hasTokens = tokens.existsSync();
  if (!hasOnnx || !hasTokens) {
    return AsrProbe(false, 0, d, hasOnnx ? '缺 tokens.txt' : '缺 model.int8.onnx');
  }
  return AsrProbe(true, onnx.lengthSync() / 1048576, d, '');
}
