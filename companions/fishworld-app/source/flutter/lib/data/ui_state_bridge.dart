/// 条件导出：Web 用 dart:html，其余（桌面）用 dart:io。
///
/// 调用方只 import 这一份，别直接 import 后两个 —— 否则另一平台会编译失败。
library;

export 'ui_state_bridge_web.dart' if (dart.library.io) 'ui_state_bridge_io.dart';
