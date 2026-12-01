// 鱼的工单 · 数据层接口（条件导入的真源）
//
// ★ 为什么分三件：项目规矩 §五-1「页面文件里不许出现 http./File(/Process.run」。
//   io 侧读世界根文件，web 侧走桥（本轮 Web 面板先返回空，见 _web 的注释）。
import 'gongdan_source_stub.dart' if (dart.library.io) 'gongdan_source_io.dart' as impl;

/// 一张工单（和插件侧 index.json 的 item 对齐）。
class GongdanItem {
  final String id;
  final String title;
  final String status;
  final String sourceType; // 'message' | 'diary'
  final String chatKey;
  final String messageId;
  final String diaryId;
  final String createdAt;
  final String updatedAt;
  final String origin;

  const GongdanItem({
    this.id = '',
    this.title = '',
    this.status = '未开工',
    this.sourceType = '',
    this.chatKey = '',
    this.messageId = '',
    this.diaryId = '',
    this.createdAt = '',
    this.updatedAt = '',
    this.origin = '',
  });

  factory GongdanItem.fromJson(Object? raw) {
    final j = raw is Map ? raw : const {};
    final s = j['source'] is Map ? j['source'] as Map : const {};
    return GongdanItem(
      id: _s(j['id']),
      title: _s(j['title']),
      status: _s(j['status']).isEmpty ? '未开工' : _s(j['status']),
      sourceType: _s(s['type']),
      chatKey: _s(s['chatKey']),
      messageId: _s(s['messageId']),
      diaryId: _s(s['diaryId']),
      createdAt: _s(j['createdAt']),
      updatedAt: _s(j['updatedAt']),
      origin: _s(j['origin']),
    );
  }

  /// 来源的一句话描述（列表里显示，别让人点进去才知道从哪来）。
  String get sourceLabel {
    if (sourceType == 'diary') return diaryId.isEmpty ? '日记' : '日记 $diaryId';
    if (chatKey.isEmpty) return '私聊';
    final qq = chatKey.replaceFirst('private:', '');
    return qq.isEmpty ? '私聊' : '私聊 $qq';
  }

  bool get isDone => status == '已验';
}

String _s(Object? v) => v == null ? '' : v.toString();

/// 读工单列表。失败返回空 + 原因，绝不抛（页面要能显示「读不到」而不是白屏）。
class GongdanLoad {
  final List<GongdanItem> items;
  final String error;
  final bool broken;
  const GongdanLoad({this.items = const [], this.error = '', this.broken = false});
}

/// 读 index.json（世界根 鱼的工单\index.json）。
Future<GongdanLoad> loadGongdan(List<String> roots) => impl.gongdanLoad(roots);

/// 读单张工单的 Markdown 正文（详情页用）。
Future<String> loadGongdanBody(List<String> roots, String id) =>
    impl.gongdanBody(roots, id);

/// 来源跳转用的定位串：插件侧和 app 侧都用同一个形状。
/// message ⇒ `private:<qq>#<messageId>`；diary ⇒ `diary:<diaryId>`
String gongdanSourceRef(GongdanItem it) {
  if (it.sourceType == 'diary') return 'diary:${it.diaryId}';
  return '${it.chatKey}#${it.messageId}';
}
