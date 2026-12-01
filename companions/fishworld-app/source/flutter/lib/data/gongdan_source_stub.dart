// 鱼的工单 · 数据层（非 io 侧 = Web 面板）
//
// ★ Web 面板读不到本机文件。本轮**如实返回空**，不假装有数据
//   （项目规矩：不许假成功）。要真在 Web 上看，下一步走桥快照，不在本轮范围。
import 'gongdan_source.dart';

Future<GongdanLoad> gongdanLoad(List<String> roots) async =>
    const GongdanLoad(error: 'Web 面板暂不支持读本机工单（走桌面版看）');

Future<String> gongdanBody(List<String> roots, String id) async => '';
