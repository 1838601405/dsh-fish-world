import 'dart:async';

import 'package:flutter/widgets.dart';

import 'ui_store.dart';

/// 订阅 UiStore 若干 key 的变更，变了就调 [onStoreChanged]。
///
/// ★ 第 4 段 #17（2026-11-27）：为「设置不同步 · B 类（本页新、别页旧）」而生。
///   原来 UiStore 只写不通知 —— 一处改了值，别处读到的还是旧的。
///   UiStore 现在有 changes 广播，这个 mixin 把「订阅 + 取消」收成一处，
///   页面只写 `with UiStoreWatch(['key.a', 'key.b'])` + 实现 onStoreChanged。
///
/// 用法：
/// ```dart
/// class _FooState extends State<Foo> with UiStoreWatch {
///   @override
///   List<String> get storeKeys => const ['model.draft.baseUrl'];
///   @override
///   void onStoreChanged(String key) => setState(() => ...);
/// }
/// ```
mixin UiStoreWatch<T extends StatefulWidget> on State<T> {
  final List<StreamSubscription<String>> _storeSubs = [];

  /// 要盯的 key 列表。默认盯「模型 API 草稿」那三个（最常见的跨页共享项），
  /// 子类需要别的就覆写。
  List<String> get storeKeys =>
      const ['model.draft.baseUrl', 'model.draft.model', 'model.draft.key'];

  /// 某个 key 变了（子类覆写）。默认什么都不做。
  void onStoreChanged(String key) {}

  @override
  void initState() {
    super.initState();
    for (final k in storeKeys) {
      _storeSubs.add(UiStore.watch(k).listen(onStoreChanged));
    }
  }

  @override
  void dispose() {
    for (final s in _storeSubs) {
      s.cancel();
    }
    _storeSubs.clear();
    super.dispose();
  }
}
