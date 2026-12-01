/// 引导状态（`fw.setup.hidden` / `fw.setup.collapsed`）的读写策略 —— L4。
///
/// 真值：桥侧 `ui_state.json`（main.js `/api/fish/ui_state`，原子写）。
///   · 桌面：**优先桥**。读桥成功 ⇒ 覆盖本地镜像（local_store）；桥不通 ⇒ 继续用本地，不崩不重置。
///   · Web：**只读桥**（localStore 是 localStorage，换端口就丢）。桥不通 ⇒ 保持当前内存值。
///
/// 写入：桌面先写本地（断桥也立刻生效），再尽力推桥；Web 只推桥。
library;

import 'package:flutter/foundation.dart' show kIsWeb;

import 'local_store.dart';
import 'ui_state_bridge.dart' as bridge;

/// 参与同步的键（与 tools/ui-state.mjs 的白名单一致）。
const List<String> fishUiStateKeys = <String>[
  'fw.setup.hidden',
  'fw.setup.collapsed',
];

typedef UiStateLoadFn = Future<Map<String, String>?> Function();
typedef UiStateSaveFn = Future<bool> Function(String key, String value);

/// 测试注入点（默认直连桥）；测试里替换后记得还原。
UiStateLoadFn uiStateLoadImpl = bridge.uiStateLoad;
UiStateSaveFn uiStateSaveImpl = bridge.uiStateSave;

/// 桌面优先桥：读到了就把值镜像进本地（下次断桥也有得用）。
/// 返回 null = 桥不通 / 读失败（调用方保留本地值）。
Future<Map<String, String>?> uiStateLoadPreferred() async {
  Map<String, String>? remote;
  try {
    remote = await uiStateLoadImpl();
  } catch (_) {
    remote = null;
  }
  if (remote == null) return null;
  if (!kIsWeb) {
    for (final k in fishUiStateKeys) {
      final v = remote[k];
      if (v != null) writeLocal(k, v);
    }
  }
  return remote;
}

/// 写一个键：桌面本地立即生效 + 推桥；Web 只推桥。返回桥侧回读是否通过。
Future<bool> uiStateWriteThrough(String key, String value) async {
  if (!kIsWeb) writeLocal(key, value);
  try {
    return await uiStateSaveImpl(key, value);
  } catch (_) {
    return false;
  }
}

/// ★ 一次性补种（迁移）：桥里**没有**的键，用桌面本地的值补上去。
///
/// 为什么必须有：老版本关过引导的用户，`hidden=1` 只在 local_store 里；桥是空的。
/// 如果只做「桥优先」，桥空 ⇒ 不覆盖（本地还留着）没问题，但面板永远看不到这条
/// 「已关」——「桌面 × → 面板也没有」就不成立。所以首次读到「桥缺这个键」时补种一次。
/// Web 不补（它没有可信本地值）。失败静默：补种不该阻断界面。
Future<void> uiStateSeedMissingBridge(Map<String, String> remote) async {
  if (kIsWeb) return;
  for (final k in fishUiStateKeys) {
    if (remote.containsKey(k)) continue;
    final v = readLocal(k);
    if (v == null || v.isEmpty) continue;
    try {
      await uiStateSaveImpl(k, v);
    } catch (_) {}
  }
}
