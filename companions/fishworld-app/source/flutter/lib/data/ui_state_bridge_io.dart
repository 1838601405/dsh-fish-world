/// 引导状态的读写（桌面实现，**直接读写世界根文件**）。
///
/// 落点：`<世界根>/ui_state.json`（默认 `D:\大肥鱼\鱼的世界`）。
/// 插件版（Web）读写**同一个文件**（走 `/dsh-fish-world/ui_state`），所以两端共用一份。
/// 不依赖蓝鲸娘进程、不扫 7799（2026-11-30 主人拍板：共用一份 · 世界根）。
///
/// 契约与 `tools/ui-state.mjs` 一致：schema 守卫 + 键白名单 + 临时文件 rename 原子写 + 回读校验。
library;

import 'dart:convert';
import 'dart:io';

const int _schema = 1;
const List<String> _keys = <String>['fw.setup.hidden', 'fw.setup.collapsed'];
const int _valueMax = 200;

Directory? _rootForTest;

/// 测试注入：换世界根。
void useUiStateRootForTest(String path) => _rootForTest = Directory(path);

/// 世界根探测（与 qq_gateway_io 同一套候选：环境变量优先，其次 APPDATA，再 D: 默认）。
Directory? _worldRoot() {
  if (_rootForTest != null) return _rootForTest;
  final candidates = <String>[
    Platform.environment['FISH_WORLD_ROOT'] ?? '',
    if (Platform.environment['APPDATA'] != null)
      '${Platform.environment['APPDATA']}${Platform.pathSeparator}大肥鱼${Platform.pathSeparator}鱼的世界',
    'D:\\大肥鱼\\鱼的世界',
    'E:\\WhaleGirl\\鱼的世界',
  ];
  for (final c in candidates) {
    if (c.trim().isEmpty) continue;
    if (Directory(c).existsSync()) return Directory(c);
  }
  return null;
}

File? _file() {
  final root = _worldRoot();
  if (root == null) return null;
  return File('${root.path}${Platform.pathSeparator}ui_state.json');
}

String _clean(String v) =>
    v.replaceAll(RegExp(r'[\u0000-\u001f\u007f]'), '').substring(0, v.length > _valueMax ? _valueMax : v.length);

Map<String, String> _readItems(File f) {
  final items = <String, String>{};
  if (!f.existsSync()) return items;
  try {
    final raw = jsonDecode(f.readAsStringSync());
    if (raw is! Map) return items;
    final schema = raw['schema'];
    if (schema is num && schema > _schema) return items; // 更高版本：只读（写入端会拒绝）
    final src = raw['items'];
    if (src is! Map) return items;
    for (final k in _keys) {
      final v = src[k];
      if (v is String) items[k] = _clean(v);
    }
  } catch (_) {
    // 坏结构：当作没有（写入口会留档再重建）
  }
  return items;
}

bool _isNewer(File f) {
  if (!f.existsSync()) return false;
  try {
    final raw = jsonDecode(f.readAsStringSync());
    final s = raw is Map ? raw['schema'] : null;
    return s is num && s > _schema;
  } catch (_) {
    return false;
  }
}

bool _isCorrupt(File f) {
  if (!f.existsSync()) return false;
  try {
    final raw = jsonDecode(f.readAsStringSync());
    return raw is! Map;
  } catch (_) {
    return true;
  }
}

/// 读全部引导状态。世界根找不到 ⇒ null（调用方保留本地值）。
Future<Map<String, String>?> uiStateLoad() async {
  // 测试里：没注入世界根时才短路（避免污染真实世界根）；注入了就用测试根跑真实逻辑。
  if (Platform.environment.containsKey('FLUTTER_TEST') && _rootForTest == null) return null;
  try {
    final f = _file();
    if (f == null) return null;
    return _readItems(f);
  } catch (_) {
    return null;
  }
}

/// 写一个键（合并、原子、回读）。返回是否校验通过；绝不抛。
Future<bool> uiStateSave(String key, String value) async {
  if (Platform.environment.containsKey('FLUTTER_TEST') && _rootForTest == null) return false;
  try {
    if (!_keys.contains(key)) return false;
    final f = _file();
    if (f == null) return false;
    if (_isNewer(f)) return false; // 高版本只读
    if (_isCorrupt(f)) {
      try {
        f.copySync('${f.path}.bak-corrupt-${DateTime.now().millisecondsSinceEpoch}');
      } catch (_) {}
    }
    final items = _readItems(f);
    items[key] = _clean(value);
    final payload = jsonEncode(<String, Object>{
      'schema': _schema,
      'at': DateTime.now().toUtc().toIso8601String(),
      'items': items,
    });
    final tmp = File('${f.path}.tmp-${pid}-${DateTime.now().microsecondsSinceEpoch}');
    tmp.writeAsStringSync('$payload\n', flush: true);
    tmp.renameSync(f.path);
    return _readItems(f)[key] == items[key];
  } catch (_) {
    return false;
  }
}
