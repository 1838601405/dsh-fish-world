// 语音转写「就绪」判定（2026-12-01 L22/T3）—— 对外接口（不含 dart:io）
//
// 架构规矩：lib/data 下的非 *_io.dart 文件不许 import dart:io（platcheck 会红）。
// 所以实现放在 asr_probe_io.dart（桌面）/ asr_probe_stub.dart（Web），这里只做转发。
import 'asr_probe_stub.dart' if (dart.library.io) 'asr_probe_io.dart' as impl;

class AsrProbe {
  final bool ready;
  final double modelMb;
  final String dir;
  final String why;
  const AsrProbe(this.ready, this.modelMb, this.dir, this.why);
}

/// 模型就绪 = 目录里同时有 model.int8.onnx 和 tokens.txt（桌面端真查文件）。
AsrProbe probeAsrModel(String dir) => impl.probeAsrModel(dir);

/// 面板那一行要显示的字。空目录/缺文件 → 未就绪；就绪 → 已就绪（N MB）。
String asrStatusLabel(AsrProbe p) => p.ready ? '已就绪（${p.modelMb.round()} MB）' : '未就绪';
