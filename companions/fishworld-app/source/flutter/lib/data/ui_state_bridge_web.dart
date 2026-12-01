/// 引导状态的读写（Web 实现，**走插件接口**）。
///
/// `GET/POST /dsh-fish-world/ui_state` —— 插件读写世界根同一个 `ui_state.json`，
/// 所以面板和桌面版共用一份；不扫 7799、不依赖蓝鲸娘进程。
library;

// ignore_for_file: deprecated_member_use, avoid_web_libraries_in_flutter
import 'dart:async';
import 'dart:convert';
import 'dart:html' as html;

const String _base = '/dsh-fish-world/ui_state';

Future<Map<String, String>?> uiStateLoad() async {
  try {
    final req = html.HttpRequest();
    req.open('GET', _base);
    final done = req.onLoad.first;
    final fail = req.onError.first;
    req.send();
    await Future.any([done, fail]).timeout(const Duration(seconds: 4));
    if (req.status != 200) return null;
    final j = jsonDecode(req.responseText ?? '{}');
    if (j is! Map || j['ok'] != true) return null;
    final items = j['items'];
    if (items is! Map) return <String, String>{};
    return {
      for (final e in items.entries)
        if (e.key is String && e.value is String) e.key as String: e.value as String,
    };
  } catch (_) {
    return null;
  }
}

Future<bool> uiStateSave(String key, String value) async {
  try {
    final req = html.HttpRequest();
    req.open('POST', _base);
    req.setRequestHeader('content-type', 'application/json');
    final done = req.onLoad.first;
    final fail = req.onError.first;
    req.send(jsonEncode({'key': key, 'value': value}));
    await Future.any([done, fail]).timeout(const Duration(seconds: 5));
    if (req.status != 200) return false;
    final j = jsonDecode(req.responseText ?? '{}');
    return j is Map && j['verified'] == true;
  } catch (_) {
    return false;
  }
}
