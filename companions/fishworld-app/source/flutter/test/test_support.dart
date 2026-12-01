import 'dart:io';

/// 读「鱼的世界 · QQ 模块」的**全部**源码（主文件 + 同目录 qq_*.dart part）。
///
/// ★ 2026-11-27 第 6 段 #20 拆分后：fish_qq.dart 变成「主文件 + part」。
///   判据如果只读主文件，就等于把判据绑死在文件边界上 —— 重构一下，对的东西也判红。
///
/// ★ 2026-11-27 第 6 段 #21 搬迁后：模块搬到了 `lib/features/qq/`。
///   这里**自动找主文件**，不再假定目录（否则搬一次就要改所有测试）。
///
/// 用法：`final qq = readQqModule();`
String readQqModule() {
  // 按优先级试几个候选目录（搬迁前后都认，测试不该跟着目录走）
  final candidates = <String>[
    'lib/features/qq',
    'lib/fish',
  ];
  for (final dir in candidates) {
    final main = File('$dir/fish_qq.dart');
    if (!main.existsSync()) continue;
    final parts = <String>[main.readAsStringSync()];
    final d = Directory(dir);
    if (d.existsSync()) {
      for (final f in d.listSync().whereType<File>()) {
        final name = f.uri.pathSegments.last;
        if (name.endsWith('.dart') && name.startsWith('qq_')) {
          parts.add(f.readAsStringSync());
        }
      }
    }
    return parts.join('\n');
  }
  throw StateError('找不到 fish_qq.dart（找过：${candidates.join(', ')}）');
}

/// 剥掉 `//` 行注释（源码级判据用）：注释里可以提某个词，
/// 只有**渲染/接线代码**里出现才算数（M59：按文本扫的检查器，注释也算输入）。
String stripLineComments(String src) => src.replaceAll(RegExp(r'//.*'), '');
