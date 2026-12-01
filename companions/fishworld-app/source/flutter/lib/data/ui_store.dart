import 'dart:async';

import 'ui_store_stub.dart' if (dart.library.html) 'ui_store_web.dart' as impl;

/// 面板本地状态：网页端写 localStorage，非网页端退回内存。
///
/// ★ 第 4 段 #17 设置不同步（2026-11-27）：原来只有 get / set，**同页内不通知任何人** ——
///   一个页面改了值，别处读到的还是旧值（症状：「本页新、别页旧」）。
///
///   按规格「每项设置指定唯一持有者；改完广播让订阅者刷新」，这里加两层：
///   · [changes] —— 全局变更流，任何 set 都广播 key（页面可以 listen 后刷新自己）；
///   · [watch]   —— 按 key 过滤的便利封装；
///   · [revision] —— 单调递增的版本号，用于「上次读到的版本 vs 现在」判断要不要重读。
///
///   ★ 铁律：**值本身仍在 UiStore.set 写**，不另开第二份存储（P44：同一件事别写两处）。
///   广播只是通知「变了」，真值永远从 get(key) 现读。
class UiStore {
  static String? get(String key) => impl.get(key);

  static void set(String key, String value) {
    impl.set(key, value);
    _rev++;
    // 广播失败不许影响写入本身（监听方抛错不该让设置存不进去）。
    try {
      _changes.add(key);
    } catch (_) {}
  }

  /// 单调递增版本号：每次 set 都 +1。页面可用它判断「我手里的数据是不是旧的」。
  static int get revision => _rev;
  static int _rev = 0;

  /// 全局变更流（广播的是被改的 key）。
  static Stream<String> get changes => _changes.stream;
  static final StreamController<String> _changes =
      StreamController<String>.broadcast();

  /// 只看某个 key 的变更。
  static Stream<String> watch(String key) =>
      changes.where((k) => k == key);

  /// 只广播「这个键变了」，**不写值**。
  ///
  /// ★ 2026-11-29（切页不闪 阶段二）：`fw.setup.hidden` / `fw.setup.collapsed` 这两个键
  ///   的真值在 `local_store`（UiStore 非网页端是内存表，落不了盘）。可设置页清完键之后，
  ///   平台页那条引导条得知道「该重新显示了」—— 而保活之后页面不会重建。
  ///   所以给一条纯通知通道：值在谁那儿谁写，广播只负责叫醒订阅方。
  static void notifyChanged(String key) {
    _rev++;
    try {
      _changes.add(key);
    } catch (_) {}
  }

  /// 删除一个键（等价于「恢复默认」）。也要广播，否则别处不知道。
  static void remove(String key) {
    impl.set(key, '');
    _rev++;
    try {
      _changes.add(key);
    } catch (_) {}
  }
}
