// 鱼的工单 · 数据层（io 侧：直接读世界根文件）
import 'dart:convert';
import 'dart:io';

import 'gongdan_source.dart';

/// 世界根候选：和 wish_source_io 同一套口径（别造第二套找根逻辑）。
List<String> _roots(List<String> roots) {
  final out = <String>[...roots];
  final env = Platform.environment['FISH_WORLD_ROOT'];
  if (env != null && env.isNotEmpty) out.add(env);
  out.addAll([
    Platform.environment['APPDATA'] == null
        ? ''
        : Platform.environment['APPDATA']! +
            Platform.pathSeparator +
            '大肥鱼' +
            Platform.pathSeparator +
            '鱼的世界',
    'D:' + Platform.pathSeparator + '大肥鱼' + Platform.pathSeparator + '鱼的世界',
  ]);
  return out;
}

String? _ticketDir(List<String> roots) {
  for (final root in _roots(roots)) {
    if (root.trim().isEmpty) continue;
    var r = root;
    if (r.startsWith('%DSH_HOME%')) {
      final home = Platform.environment['DSH_HOME'];
      if (home == null || home.isEmpty) continue;
      r = r.replaceFirst('%DSH_HOME%', home);
    }
    final d = Directory(r + Platform.pathSeparator + '鱼的工单');
    if (d.existsSync()) return d.path;
  }
  return null;
}

Future<GongdanLoad> gongdanLoad(List<String> roots) async {
  try {
    final dir = _ticketDir(roots);
    if (dir == null) return const GongdanLoad();
    final f = File(dir + Platform.pathSeparator + 'index.json');
    if (!f.existsSync()) return const GongdanLoad();
    final raw = jsonDecode(f.readAsStringSync().replaceFirst('\uFEFF', ''));
    if (raw is! Map) return const GongdanLoad(error: 'index.json 结构不对', broken: true);
    // 版本规则：更高版本拒绝读（和插件侧同一口径）
    final v = raw['version'] is num ? (raw['version'] as num).toInt() : 0;
    if (v > 1) {
      return GongdanLoad(error: 'index.json 版本 $v 比本程序（1）新', broken: true);
    }
    final list = raw['items'] is List ? raw['items'] as List : const [];
    final items = list.map(GongdanItem.fromJson).where((e) => e.id.isNotEmpty).toList();
    // 新的在前（插件侧 unshift，这里再兜一次，别指望文件顺序）
    items.sort((a, b) => b.createdAt.compareTo(a.createdAt));
    return GongdanLoad(items: items);
  } catch (e) {
    return GongdanLoad(error: '读不到：$e', broken: true);
  }
}

Future<String> gongdanBody(List<String> roots, String id) async {
  try {
    final dir = _ticketDir(roots);
    if (dir == null || id.isEmpty) return '';
    final f = File(dir + Platform.pathSeparator + '$id.md');
    if (!f.existsSync()) return '';
    return f.readAsStringSync();
  } catch (_) {
    return '';
  }
}
