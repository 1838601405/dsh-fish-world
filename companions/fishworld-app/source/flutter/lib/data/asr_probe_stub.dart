// Web 端实现：没法读本机文件 ⇒ 一律未就绪（面板上如实显示，不编）。
import 'asr_probe.dart';

AsrProbe probeAsrModel(String dir) =>
    const AsrProbe(false, 0, '', 'Web 端读不到本机模型文件');
