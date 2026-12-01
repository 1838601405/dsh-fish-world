import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../data/bridge.dart';
import '../data/fish_data.dart';
import '../data/gallery_image_common.dart';
import '../theme/whale_tokens.dart';
import '../ui/card_kit.dart';
import 'ui_kit/ui_kit.dart' show FishUiCard;
import '../data/open_url_web.dart'
    if (dart.library.io) '../data/open_url_stub.dart' as opener;
// ignore_for_file: prefer_interpolation_to_compose_strings

/// 鱼的收藏：图片 + 链接，一个父级两个视图。
///
/// 骨架照「鱼的记忆」「鱼的成长」那两页来：一屏只回答一个问题。
///   · 顶部一排指标卡，一张卡只放一个数（图标 + 标签 + 大数字 + 一行小字）；
///   · 视图切换用 tab（图片 | 链接），子级关系用 tab 表达，不上下堆；
///   · 左栏筛选（类型 / 标签 / 状态，每项带数字）、中栏列表、右栏详情常驻。
///
/// 详情常驻右侧，点一条右栏换，列表不跳 —— 不是弹窗。
/// 左栏筛选的归属：这行改的是哪个筛选变量。
///
/// ★ 2026-11-27 验证时修的 bug：状态行复用 _filterRow 时没有归属参数，
///   结果点「不采用」写进了 _linkKind ⇒ 列表空、但计数说有 1 条。
enum _FilterField { tag, kind, status }

/// 32 位十六进制（内部哈希键）：`acc4a7041ee0bbaba5490435e9395482` 这种。
final RegExp _internalHash = RegExp(r'^[0-9a-fA-F]{32}$');

/// 32 位十六进制 + 扩展名（同一个键带了后缀）。
final RegExp _internalHashWithExt = RegExp(r'^[0-9a-fA-F]{32}\.[A-Za-z0-9]+$');

/// 图片/收藏条目的**显示名**：内部存储键不给用户看。
///
/// ★ 2026-11-28 全站排查 G 类：`displayName` 有时候**就是内部键** —— 贴纸键
///   `stk_mvun7g73_hky0hb`，或者 32 位哈希。快照里实测 5 条这种数据
///   （`flutter/assets/data/fish_snapshot.json`：4 个 `stk_` + 1 个 32 位哈希），
///   `:612` 图片卡与 `:836` 大图浮层都会把它原样糊给用户。
///
/// 只在**显示层**兜底：不改快照，也不改重命名的写回（那边写的是 displayName 本体）。
String collectionLabel(FishCollectionItem item) {
  final raw = (item.displayName.trim().isNotEmpty ? item.displayName : item.name).trim();
  final internal = raw.isEmpty ||
      raw.startsWith('stk_') ||
      _internalHash.hasMatch(raw) ||
      _internalHashWithExt.hasMatch(raw);
  return internal ? '未命名图片' : raw;
}

class FishCollectionsPage extends StatefulWidget {
  const FishCollectionsPage({super.key});

  @override
  State<FishCollectionsPage> createState() => _FishCollectionsPageState();
}

class _FishCollectionsPageState extends State<FishCollectionsPage> {
  Future<FishSnapshot> _future = FishWorld.load();
  final Set<String> _removed = <String>{};

  // 视图：0 = 图片，1 = 链接
  int _tab = 0;

  // 图片筛选
  String _imgTag = ''; // '' = 全部；'__none__' = 未分类；否则标签名
  String _imgQuery = '';
  String _imgSort = 'recent';
  bool _imgAll = false;

  // 链接筛选
  String _linkKind = '';
  String _linkStatus = '';
  String _linkQuery = '';
  String _linkSort = 'recent';
  bool _linkAll = false;

  String? _selectedId;

  void _reload() {
    setState(() => _future = FishWorld.reload());
  }

  // ── 筛选/排序后的列表 ──────────────────────────────────────────

  List<FishCollectionItem> _imageItems(FishCollection col) {
    final items = [for (final e in col.items) if (!_removed.contains(e.name)) e];
    if (_imgTag.isNotEmpty) {
      items.removeWhere((e) {
        if (_imgTag == '__none__') return e.tags.isNotEmpty;
        return !e.tags.contains(_imgTag);
      });
    }
    if (_imgQuery.isNotEmpty) {
      final q = _imgQuery.toLowerCase();
      items.removeWhere((e) =>
          !e.name.toLowerCase().contains(q) &&
          !e.displayName.toLowerCase().contains(q) &&
          !e.note.toLowerCase().contains(q) &&
          !e.tags.any((t) => t.toLowerCase().contains(q)));
    }
    switch (_imgSort) {
      case 'name':
        items.sort((a, b) => a.displayName.compareTo(b.displayName));
        break;
      case 'used':
        items.sort((a, b) => b.useCount.compareTo(a.useCount));
        break;
      case 'recent':
      default:
        items.sort((a, b) => b.addedAt.compareTo(a.addedAt));
    }
    return items;
  }

  List<FishCollectionItem> _linkItems(FishCollection col) {
    final items = [for (final e in col.items) if (!_removed.contains(e.name)) e];
    if (_linkKind.isNotEmpty) items.removeWhere((e) => e.kind != _linkKind);
    if (_linkStatus.isNotEmpty) items.removeWhere((e) => e.status != _linkStatus);
    if (_linkQuery.isNotEmpty) {
      final q = _linkQuery.toLowerCase();
      items.removeWhere((e) =>
          !e.name.toLowerCase().contains(q) &&
          !e.url.toLowerCase().contains(q) &&
          !e.note.toLowerCase().contains(q));
    }
    switch (_linkSort) {
      case 'name':
        items.sort((a, b) => a.name.compareTo(b.name));
        break;
      case 'kind':
        items.sort((a, b) => a.kind.compareTo(b.kind));
        break;
      case 'recent':
      default:
        items.sort((a, b) => b.addedAt.compareTo(a.addedAt));
    }
    return items;
  }

  // ── 指标卡计数 ──────────────────────────────────────────────────

  int _unclassifiedCount(FishCollection col) =>
      [for (final e in col.items) if (!_removed.contains(e.name) && e.tags.isEmpty) e].length;

  int _pendingCount(FishCollection links) =>
      [for (final e in links.items) if (!_removed.contains(e.name) && e.status == '待评估') e].length;

  // ── 删除/编辑（保留既有能力）─────────────────────────────────────

  Future<void> _remove(String name, List<String> roots) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('移入回收站？'),
        content: Text(name + '\n会移到图库下的 回收站 目录，不硬删。'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('算了')),
          FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('移入回收站')),
        ],
      ),
    );
    if (ok != true) return;
    final r = await galleryRemove(name, roots);
    if (!mounted) return;
    if (r != null && r['ok'] == true) {
      final recycled = (r['recycled'] ?? '').toString();
      _removed.add(name);
      if (_selectedId == name) setState(() => _selectedId = null);
      _reload();
      // ★ 2026-11-27 v2【三、4】：走 AppToast（组件层唯一实现）。这处带撤销。
      AppToast.action(context, '已移到回收站，可撤销', '撤销', () async {
        final u = await galleryUndo(recycled, name);
        if (u != null && u['ok'] == true) _removed.remove(name);
        _reload();
        if (!mounted) return;
        if (u != null && u['ok'] == true) {
          AppToast.show(context, '已撤销，图回到图库');
        } else {
          AppToast.error(context, '撤销失败：' + ((u?['error'] ?? '未知错误').toString()));
        }
      }, enabled: galleryCanUndo && recycled.isNotEmpty);
    } else {
      final err = (r?['error'] ?? '未知错误').toString();
      AppToast.error(context, '没移成：' + err);
    }
  }

  Future<void> _rename(FishCollectionItem item) async {
    final ctl = TextEditingController(text: item.displayName);
    final text = await showDialog<String>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('重命名'),
        content: TextField(controller: ctl, autofocus: true, maxLines: 2),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('取消')),
          FilledButton(onPressed: () => Navigator.pop(ctx, ctl.text), child: const Text('保存')),
        ],
      ),
    );
    ctl.dispose();
    if (text == null || !mounted) return;
    final r = await bridgeStickerUpdate(id: item.id, name: text);
    if (!mounted) return;
    if (r == null || r['ok'] != true) {
      AppToast.error(context, '没重命名成：' + (r?['error'] ?? '没连上主程序').toString());
      return;
    }
    // 回读：重新拉快照，确认 displayName 真的改了（不许假成功）。
    final snap = await FishWorld.load();
    if (!mounted) return;
    final hit = [for (final e in snap.gallery.items) if (e.name == item.name) e].firstOrNull;
    final shown = (hit?.displayName.isEmpty == true ? hit?.name : hit?.displayName) ?? '';
    if (hit != null && shown == text) {
      _reload();
      AppToast.show(context, '已重命名（回读校验通过）');
    } else {
      AppToast.error(context, '重命名后回读对不上');
    }
  }

  Future<void> _editTags(FishCollectionItem item) async {
    final ctl = TextEditingController(text: item.tags.join(', '));
    final text = await showDialog<String>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('编辑标签'),
        content: TextField(controller: ctl, autofocus: true, maxLines: 3),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('取消')),
          FilledButton(onPressed: () => Navigator.pop(ctx, ctl.text), child: const Text('保存')),
        ],
      ),
    );
    ctl.dispose();
    if (text == null || !mounted) return;
    final tags = [for (final t in text.split(RegExp(r'[,\u{FF0C}]'))) t.trim()].where((t) => t.isNotEmpty).toSet().toList();
    final r = await bridgeStickerUpdate(id: item.id, tags: tags);
    if (!mounted) return;
    if (r == null || r['ok'] != true) {
      AppToast.error(context, '没保存成：' + (r?['error'] ?? '没连上主程序').toString());
      return;
    }
    final snap = await FishWorld.load();
    if (!mounted) return;
    final hit = [for (final e in snap.gallery.items) if (e.name == item.name) e].firstOrNull;
    final got = (hit?.tags ?? const <String>[]).toSet();
    if (hit != null && got.containsAll(tags)) {
      _reload();
      AppToast.show(context, '标签已保存（回读校验通过）');
    } else {
      AppToast.error(context, '标签保存后回读对不上');
    }
  }

  @override
  Widget build(BuildContext context) {
    return FutureBuilder<FishSnapshot>(
      future: _future,
      builder: (ctx, snap) {
        // ★ 阶段一（2026-11-29 切页不闪）：缓存命中 → 首帧直接出内容。
        if (snap.connectionState != ConnectionState.done) {
          final seed = FishWorld.firstFrame;
          if (seed != null) return _content(context, seed);
          return _skeleton(context);
        }
        if (snap.hasError) return _empty(context, snap.error.toString());
        final data = snap.data ?? FishSnapshot.empty();
        if (!data.ok) {
          return _empty(context, '还没读到鱼的收藏。请打开 DSH 桌面端，确认「鱼的世界」工作区已绑定。');
        }
        return _content(context, data);
      },
    );
  }

  Widget _content(BuildContext context, FishSnapshot data) {
    final gallery = data.gallery;
    final links = data.links;
    final roots = data.roots;
    return SingleChildScrollView(
      padding: const EdgeInsets.fromLTRB(WhaleTokens.pageGutter, WhaleTokens.pageGutter, WhaleTokens.pageGutter, 104),
      child: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 1520),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              // ★ 2026-11-28 v4【一、1】：删掉页面自绘的「鱼的收藏」标题。
              //   页头已经渲染页面名（pages.dart 的 RoutePage → FishPageHeader(meta.label)），
              //   这里再画一遍就是同屏两个「鱼的收藏」。
              //   视图切换胶囊保留（它是有用的控件），单独一行。
              Row(children: [
                const Spacer(),
                _viewTabs(),
              ]),
              const SizedBox(height: 12),
              // ① 指标卡：只留「未分类」「待评估」两张，**并且可点筛选**。
              //
              // ★ 2026-11-28 v4【二、5.b】：删掉「图片 139 / 链接 18」两张 ——
              //   右上胶囊已经能切视图，这两张只是把同一个数字再说一遍。
              //   留下的两张改成可点：点了就等于在左栏选那个筛选项（跟左栏联动）。
              LayoutBuilder(builder: (_, box) {
                final cols = box.maxWidth >= 900 ? 4 : (box.maxWidth >= 460 ? 2 : 1);
                const gap = 12.0;
                final w = (box.maxWidth - gap * (cols - 1)) / cols;
                final unclassified = _unclassifiedCount(gallery);
                final pending = _pendingCount(links);
                return Wrap(spacing: gap, runSpacing: gap, children: [
                  // 「未分类」：切到图片视图 + 只筛未分类
                  SizedBox(
                    width: w,
                    child: _metricCard(context, Icons.label_outlined, '未分类',
                        unclassified.toString(), '张',
                        onTap: () => setState(() {
                          _tab = 0;
                          _imgAll = false;
                          _imgTag = unclassified > 0 ? '__none__' : '';
                        })),
                  ),
                  // 「待评估」：切到链接视图 + 只筛待评估
                  SizedBox(
                    width: w,
                    child: _metricCard(context, Icons.hourglass_top_outlined, '待评估',
                        pending.toString(), '条',
                        onTap: () => setState(() {
                          _tab = 1;
                          _linkAll = false;
                          _linkStatus = pending > 0 ? '待评估' : '';
                        })),
                  ),
                ]);
              }),
              const SizedBox(height: 12),
              // ② 两栏：筛选 / 列表。
              //
              // ★ 2026-11-28 v4【二、5.a】：**删掉右栏**（310px 详情栏）。
              //   工单原则②：「详情栏的宽度由字段数量决定，不由页面模板决定」——
              //   一条数据只有三四个字段，不配占 310 像素；139 张图摆着，
              //   中栏宽一点是实打实有用的。
              //   详情改走：图片 → 点开大图浮层（操作在浮层底部）；链接 → 行内展开。
              // ★ 2026-11-30 版式回退：单卡内「标签胶囊横排」吃满整宽，不再左右分栏
              LayoutBuilder(builder: (_, box) {
                return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                  _tagChips(context, gallery, links),
                  const SizedBox(height: 12),
                  _list(context, gallery, links, roots),
                  _bottomCounts(context, gallery, links),
                ]);
              }),
            ],
          ),
        ),
      ),
    );
  }

  Widget _viewTabs() {
    const labels = ['图片', '链接'];
    final scheme = Theme.of(context).colorScheme;
    return Container(
      padding: const EdgeInsets.all(3),
      decoration: BoxDecoration(
        color: scheme.onSurface.withValues(alpha: 0.03),
        borderRadius: BorderRadius.circular(WhaleTokens.rLg),
        border: Border.all(color: scheme.onSurface.withValues(alpha: 0.08)),
      ),
      // ★ 2026-11-28 v2【四、验收⑤】：这段原来是 MouseRegion + GestureDetector +
      //   AnimatedContainer 手搓的 tab（每个 tab 一份），现在交给组件层 AppPill ——
      //   hover / 选中态 / 圆角 / 时长全部来自 token 与组件层。
      child: Row(mainAxisSize: MainAxisSize.min, children: [
        for (var i = 0; i < labels.length; i++)
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 6),
            child: AppPill(
              label: labels[i],
              selected: _tab == i,
              onTap: () => setState(() {
                _tab = i;
                _imgAll = false;
                _linkAll = false;
              }),
            ),
          ),
      ]),
    );
  }

  /// 指标卡：图标 + 标签 + 大数字 + 一行小字。数字大，单位单独一行。
  ///
  /// ★ 2026-11-28 v4【二、5.b】+ 工单原则①：
  ///   这两张卡点下去会**带着条件进到筛选**（未分类 → 图片视图 + 该筛选；
  ///   待评估 → 链接视图 + 该筛选），所以它们是有下一层的 ⇒ 必须可点、有反馈。
  ///   [onTap] 为 null 时不加浮起（纯展示，遵守另一条原则）。
  Widget _metricCard(BuildContext context, IconData icon, String label, String value, String sub,
      {VoidCallback? onTap}) {
    final scheme = Theme.of(context).colorScheme;
    final body = Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: scheme.surface,
        borderRadius: BorderRadius.circular(WhaleTokens.rLg),
        border: Border.all(color: scheme.outlineVariant),
      ),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          Icon(icon, size: WhaleTokens.iconMd, color: scheme.onSurfaceVariant),
          const SizedBox(width: 6),
          Text(label, style: TextStyle(fontSize: WhaleTokens.fsCaption, color: scheme.onSurfaceVariant)),
          if (onTap != null) ...[
            const Spacer(),
            // 有下一层的给个指示，别让人猜这里能点
            Icon(Icons.chevron_right, size: WhaleTokens.iconSm, color: scheme.onSurfaceVariant),
          ],
        ]),
        const SizedBox(height: 4),
        Text(value, style: TextStyle(
            fontSize: WhaleTokens.fsPage, fontWeight: FontWeight.w600, color: scheme.onSurface,
            fontFeatures: const [FontFeature.tabularFigures()])),
        Text(sub, style: TextStyle(fontSize: WhaleTokens.fsCaption, color: scheme.onSurfaceVariant)),
      ]),
    );
    if (onTap == null) return body;
    // 可点的包一层 AppCard（全站唯一浮起实现），不加装饰只借它的 hover
    return AppCard(
      bare: true,
      padding: EdgeInsets.zero,
      margin: EdgeInsets.zero,
      onTap: onTap,
      child: body,
    );
  }

  // ── 左栏：筛选 ──────────────────────────────────────────────────

  /// 标签筛选：**横排胶囊**（Wrap，可换行）。
  ///
  /// ★ 2026-11-30 收藏版式回退（主人：不如 11-25 那版）：
  ///   11-28 的信息架构重排把标签改成了**左侧竖排行**，一屏只看得见六七项、图库被挤窄。
  ///   11-25 那版是单卡内横排胶囊 —— 现在恢复：胶囊横排、可换行，图库吃满整宽。
  Widget _tagChips(BuildContext context, FishCollection gallery, FishCollection links) {
    final scheme = Theme.of(context).colorScheme;
    Widget chip(String value, String label, int count, _FilterField field) {
      final current = field == _FilterField.tag ? _imgTag : _linkStatus;
      final on = current == value;
      return InkWell(
        borderRadius: BorderRadius.circular(WhaleTokens.rSm),
        onTap: () => setState(() {
          if (field == _FilterField.tag) {
            _imgTag = value;
          } else {
            _linkStatus = value;
          }
        }),
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
          decoration: BoxDecoration(
            color: on ? scheme.primaryContainer.withValues(alpha: .45) : scheme.surface,
            borderRadius: BorderRadius.circular(WhaleTokens.rSm),
            border: Border.all(
                color: on ? scheme.primary.withValues(alpha: .5) : scheme.outlineVariant),
          ),
          child: Text('$label $count',
              style: TextStyle(
                  fontSize: WhaleTokens.fsSmall,
                  color: on ? scheme.primary : scheme.onSurfaceVariant,
                  fontWeight: on ? FontWeight.w600 : FontWeight.w400)),
        ),
      );
    }

    final chips = <Widget>[];
    if (_tab == 0) {
      chips.add(chip('', '全部', gallery.items.length, _FilterField.tag));
      chips.add(chip('__none__', '未分类', _unclassifiedCount(gallery), _FilterField.tag));
      final counts = <String, int>{};
      for (final e in gallery.items) {
        if (_removed.contains(e.name)) continue;
        for (final t in e.tags) counts[t] = (counts[t] ?? 0) + 1;
      }
      final tags = counts.keys.toList()..sort();
      for (final t in tags.take(20)) {
        chips.add(chip(t, t, counts[t] ?? 0, _FilterField.tag));
      }
    } else {
      chips.add(chip('', '全部', links.items.length, _FilterField.status));
      for (final st in ['待评估', '不采用', '已接入']) {
        chips.add(chip(st, st, _statusCount(links, st), _FilterField.status));
      }
    }
    return Wrap(spacing: 6, runSpacing: 6, children: chips);
  }

  /// 底部计数卡：图 138 张 / 13 条链接（11-25 那版有，重排时被误删）。
  Widget _bottomCounts(BuildContext context, FishCollection gallery, FishCollection links) {
    final scheme = Theme.of(context).colorScheme;
    final imgs = gallery.items.where((e) => !_removed.contains(e.name)).length;
    final lks = links.items.where((e) => !_removed.contains(e.name)).length;
    return Container(
      margin: const EdgeInsets.only(top: 12),
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
      decoration: BoxDecoration(
        color: scheme.surface,
        borderRadius: BorderRadius.circular(WhaleTokens.rLg),
        border: Border.all(color: scheme.outlineVariant),
      ),
      child: Row(children: [
        Icon(Icons.image_outlined, size: WhaleTokens.iconMd, color: scheme.onSurfaceVariant),
        const SizedBox(width: 6),
        Text('图 $imgs 张',
            style: TextStyle(fontSize: WhaleTokens.fsLabel, color: scheme.onSurface)),
        const SizedBox(width: 18),
        Icon(Icons.link, size: WhaleTokens.iconMd, color: scheme.onSurfaceVariant),
        const SizedBox(width: 6),
        Text('$lks 条链接',
            style: TextStyle(fontSize: WhaleTokens.fsLabel, color: scheme.onSurface)),
      ]),
    );
  }

  Widget _filters(BuildContext context, FishCollection gallery, FishCollection links) {
    final scheme = Theme.of(context).colorScheme;
    return Container(
      decoration: BoxDecoration(
        color: scheme.surface,
        borderRadius: BorderRadius.circular(WhaleTokens.rLg),
        border: Border.all(color: scheme.outlineVariant),
      ),
      padding: const EdgeInsets.fromLTRB(10, 14, 10, 10),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        _sectionLabel(context, '筛选'),
        if (_tab == 0) ...[
          _filterRow(context, '', '全部标签', gallery.items.length, field: _FilterField.tag),
          _filterRow(context, '__none__', '未分类', _unclassifiedCount(gallery), field: _FilterField.tag),
          const SizedBox(height: 6),
          ..._tagFilterRows(context, gallery),
        ] else ...[
          _sectionLabel(context, '类型'),
          ..._kindFilterRows(context, links),
          const SizedBox(height: 12),
          _sectionLabel(context, '状态'),
          _filterRow(context, '', '全部', links.items.length, field: _FilterField.status),
          _filterRow(context, '待评估', '待评估', _statusCount(links, '待评估'), field: _FilterField.status),
          _filterRow(context, '不采用', '不采用', _statusCount(links, '不采用'), field: _FilterField.status),
          _filterRow(context, '已接入', '已接入', _statusCount(links, '已接入'), field: _FilterField.status),
        ],
      ]),
    );
  }

  int _statusCount(FishCollection links, String status) =>
      [for (final e in links.items) if (!_removed.contains(e.name) && e.status == status) e].length;

  List<Widget> _tagFilterRows(BuildContext context, FishCollection gallery) {
    final counts = <String, int>{};
    for (final e in gallery.items) {
      if (_removed.contains(e.name)) continue;
      for (final t in e.tags) counts[t] = (counts[t] ?? 0) + 1;
    }
    final tags = counts.keys.toList()..sort();
    if (tags.isEmpty) return const [];
    return [
      const SizedBox(height: 6),
      ...tags.take(12).map((t) => _filterRow(context, t, t, counts[t] ?? 0, field: _FilterField.tag)),
    ];
  }

  List<Widget> _kindFilterRows(BuildContext context, FishCollection links) {
    final counts = <String, int>{};
    for (final e in links.items) {
      if (_removed.contains(e.name)) continue;
      final k = e.kind.isEmpty ? '其他' : e.kind;
      counts[k] = (counts[k] ?? 0) + 1;
    }
    final kinds = counts.keys.toList()..sort();
    return [
      for (final k in kinds) _filterRow(context, k, k, counts[k] ?? 0),
    ];
  }

  /// 左栏一行筛选。
  ///
  /// ★ 第 5 段验证修（2026-11-27）：原来只有「图片标签 / 链接类型」两种归属，
  ///   状态行（待评估/不采用/已接入）复用它时**写错了变量**（写进 _linkKind），
  ///   表现为「点状态 → 列表空、但计数说有 1 条」。
  ///   现在显式传 [field] 指明这行筛的是哪一类。
  Widget _filterRow(
    BuildContext context,
    String value,
    String label,
    int count, {
    _FilterField field = _FilterField.kind,
  }) {
    final scheme = Theme.of(context).colorScheme;
    final current = switch (field) {
      _FilterField.tag => _imgTag,
      _FilterField.kind => _linkKind,
      _FilterField.status => _linkStatus,
    };
    final on = current == value;
    return InkWell(
      focusColor: scheme.primary.withValues(alpha: 0.12),
      borderRadius: BorderRadius.circular(WhaleTokens.rSm),
      onTap: () => setState(() {
        switch (field) {
          case _FilterField.tag:
            _imgTag = _imgTag == value ? '' : value;
          case _FilterField.kind:
            _linkKind = _linkKind == value ? '' : value;
          case _FilterField.status:
            _linkStatus = _linkStatus == value ? '' : value;
        }
      }),
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 6),
        decoration: BoxDecoration(
          color: on ? scheme.primaryContainer.withValues(alpha: 0.45) : Colors.transparent,
          borderRadius: BorderRadius.circular(WhaleTokens.rSm),
        ),
        child: Row(children: [
          Flexible(child: Text(label, style: TextStyle(
              fontSize: WhaleTokens.fsSmall, color: on ? scheme.primary : scheme.onSurfaceVariant,
              fontWeight: on ? FontWeight.w600 : FontWeight.w400))),
          const Spacer(),
          Text('$count', style: TextStyle(
              fontSize: WhaleTokens.fsCaption, color: scheme.onSurfaceVariant.withValues(alpha: count == 0 ? 0.55 : 1),
              fontFeatures: const [FontFeature.tabularFigures()])),
        ]),
      ),
    );
  }

  Widget _sectionLabel(BuildContext context, String text) {
    final scheme = Theme.of(context).colorScheme;
    return Padding(
      padding: const EdgeInsets.only(bottom: 6),
      child: Text(text, style: TextStyle(
          fontSize: WhaleTokens.fsCaption, fontWeight: FontWeight.w600, color: scheme.onSurfaceVariant.withValues(alpha: 0.7),
          letterSpacing: 0.4)),
    );
  }

  // ── 中栏：列表 ──────────────────────────────────────────────────

  Widget _list(BuildContext context, FishCollection gallery, FishCollection links, List<String> roots) {
    if (_tab == 0) {
      final items = _imageItems(gallery);
      return _panel(context, child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        _searchBar(context, _imgQuery, (v) => setState(() => _imgQuery = v), '搜图片名 / 标签',
            sort: _imgSort, onSortChanged: (v) => setState(() => _imgSort = v)),
        const SizedBox(height: 10),
        _imageMasonry(context, items, roots),
        // 「全部 N 张 ›」在网格外单独一行（v4【二、5.e】）
        _showAllMore(context, items.length, _visibleImageCount(items)),
      ]));
    }
    final items = _linkItems(links);
    return _panel(context, child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      _searchBar(context, _linkQuery, (v) => setState(() => _linkQuery = v), '搜链接名 / 地址',
          sort: _linkSort, onSortChanged: (v) => setState(() => _linkSort = v)),
      const SizedBox(height: 8),
      _linkRows(context, items),
    ]));
  }

  /// 图片瀑布流：宽度固定、高度随图变，不做等高裁切。
  /// 列间距 = 行间距（错落靠这个对齐，不等就乱）。hover 只动图片，卡片不动。
  ///
  /// ★ 这里不能用 LayoutBuilder：三栏的 IntrinsicHeight 会递归问 intrinsic，
  ///   而 LayoutBuilder 在 debug 下不支持 intrinsic 查询（直接抛）——实测炸过。
  ///   原来 LayoutBuilder 算的 maxCols 传下去也没人用（死参数），一并删。
  Widget _imageMasonry(BuildContext context, List<FishCollectionItem> items, List<String> roots) {
    final scheme = Theme.of(context).colorScheme;
    if (items.isEmpty) return _listEmpty(context, '这个筛法下没有图片。');
    const gap = 12.0;
    final visible = _visibleImageCount(items);
    // ★ 2026-11-30 收藏版式回退（主人：不如 11-25 那版）：
    //   原来写死 tileW=148 ⇒ 1280 宽只有 7 列出头、图很小。
    //   现在按**可用宽**算列数：1280 宽下 ≥7 列、且列宽随窗口增长（不再钉死 148）。
    return LayoutBuilder(builder: (ctx, box) {
      final avail = box.maxWidth;
      // ★ 2026-11-30 三次调参：主人真机量到 **6 列**（目标 7）。
      //   说明真实内容宽约 700~750（窗口 1280 − 侧栏 − 页边距 − 卡内边距），
      //   按 target=96 只能算出 6 列 ⇒ 收到 84：avail 700 时 floor(700/96)=7。
      const target = 84.0;
      var cols = (avail / (target + gap)).floor();
      cols = cols.clamp(3, 14);
      final tileW = (avail - gap * (cols - 1)) / cols;
      return Wrap(
        spacing: gap,
        runSpacing: gap,
        children: [
          for (final e in (_imgAll ? items : items.take(visible)))
            SizedBox(
              width: tileW,
              child: _imageTile(context, e, roots),
            ),
        ],
      );
    });
  }

  /// 网格默认显示几张（「全部 N 张」以它为准，两处共用同一个数）。
  static const int _imagePageSize = 12;
  int _visibleImageCount(List<FishCollectionItem> items) =>
      items.length < _imagePageSize ? items.length : _imagePageSize;

  /// 「全部 N 张 ›」：网格外单独一行。
  Widget _showAllMore(BuildContext context, int total, int visible) {
    if (_imgAll || total <= visible) return const SizedBox.shrink();
    return Padding(
      padding: const EdgeInsets.only(top: 12),
      child: Center(
        child: TextButton(
          onPressed: () => setState(() => _imgAll = true),
          child: Text('全部 $total 张 ›',
              style: TextStyle(fontSize: WhaleTokens.fsLabel, color: Theme.of(context).colorScheme.primary)),
        ),
      ),
    );
  }

  Widget _imageTile(BuildContext context, FishCollectionItem item, List<String> roots) {
    final scheme = Theme.of(context).colorScheme;
    final selected = _selectedId == item.name;
    final name = collectionLabel(item);
    return Focus(
      canRequestFocus: true,
      child: MouseRegion(
        cursor: SystemMouseCursors.click,
        // ★ v4【二、5.a】：点图不再是「选中给右栏看」，而是**直接开大图浮层**。
        //   右栏没了，选中态只用来高亮（浮层关掉后还能看见刚才点过哪张）。
        child: GestureDetector(
          onTap: () {
            setState(() => _selectedId = item.name);
            _openImageOverlay(context, item, roots);
          },
          child: Container(
            decoration: BoxDecoration(
              color: scheme.surface,
              borderRadius: BorderRadius.circular(WhaleTokens.rLg),
              border: Border.all(color: selected ? scheme.primary : scheme.outlineVariant, width: selected ? 1.8 : 1),
            ),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              // 图片区：hover 只动图片（上浮一点），卡片本身不动。
              _hoverImage(context, item, roots),
              const SizedBox(height: 6),
              Padding(
                padding: const EdgeInsets.symmetric(horizontal: 8),
                child: Text(name, maxLines: 1, overflow: TextOverflow.ellipsis,
                    style: TextStyle(fontSize: WhaleTokens.fsSmall, color: scheme.onSurface)),
              ),
              if (item.tags.isNotEmpty)
                Padding(
                  padding: const EdgeInsets.only(left: 8, right: 8, bottom: 8),
                  child: Text(item.tags.take(2).join(' · '), maxLines: 1, overflow: TextOverflow.ellipsis,
                      style: TextStyle(fontSize: WhaleTokens.fsCaption, color: scheme.onSurfaceVariant)),
                ),
            ]),
          ),
        ),
      ),
    );
  }

  /// 图片区。
  ///
  /// ★ 2026-11-28 v2【四、验收⑤】：原来这里包了一个 MouseRegion + AnimatedContainer，
  ///   但**里面没有任何 hover 状态**（没有 _hover、没有 transform、时长 140 也是空的）——
  ///   它只是重复了外层 _imageTile 已经设过的光标。
  ///   实测「鼠标移上去图片不动」，注释却写着「hover 只动图片」。删掉这层假 hover。
  Widget _hoverImage(BuildContext context, FishCollectionItem item, List<String> roots) {
    final scheme = Theme.of(context).colorScheme;
    return Container(
      margin: const EdgeInsets.all(8),
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(WhaleTokens.rSm),
        border: Border.all(color: scheme.outlineVariant.withValues(alpha: 0.4)),
      ),
      child: ClipRRect(
        borderRadius: BorderRadius.circular(WhaleTokens.rSm),
        child: AspectRatio(
          aspectRatio: 1.0,
          child: Stack(children: [
            Positioned.fill(
              child: GalleryThumb(name: item.name, roots: roots),
            ),
          ]),
        ),
      ),
    );
  }

  /// 链接单行列表：标题 · 域名 · 状态 chip · 等宽日期。
  Widget _linkRows(BuildContext context, List<FishCollectionItem> items) {
    final scheme = Theme.of(context).colorScheme;
    if (items.isEmpty) return _listEmpty(context, '这个筛法下没有链接。');
    final visible = _linkAll ? items : items.take(5).toList();
    return Column(children: [
      for (final e in visible) _linkRow(context, e),
      if (!_linkAll && items.length > visible.length)
        Padding(
          padding: const EdgeInsets.only(top: 6),
          child: TextButton(
            onPressed: () => setState(() => _linkAll = true),
            child: Text('全部 ${items.length} 条 ›', style: TextStyle(fontSize: WhaleTokens.fsLabel, color: scheme.primary)),
          ),
        ),
    ]);
  }

  Widget _linkRow(BuildContext context, FishCollectionItem item) {
    final scheme = Theme.of(context).colorScheme;
    final selected = _selectedId == item.name;
    final domain = _domainOf(item.url);
    return Focus(
      canRequestFocus: true,
      child: InkWell(
        focusColor: scheme.primary.withValues(alpha: 0.10),
        borderRadius: BorderRadius.circular(WhaleTokens.rSm),
        // ★ v4【二、5.a】：点链接 → **行内展开**（右栏删了）。再点收起。
        onTap: () => setState(() => _selectedId = selected ? null : item.name),
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
          decoration: BoxDecoration(
            color: selected
                ? scheme.primaryContainer.withValues(alpha: 0.18)
                : scheme.surface, // ★ 2026-11-29 UI 收口：未选中也是外层卡底那一档
            borderRadius: BorderRadius.circular(WhaleTokens.rSm),
            border: Border.all(
                color: selected ? scheme.primary : scheme.outlineVariant,
                width: selected ? 1.5 : 1),
          ),
          child: Column(mainAxisSize: MainAxisSize.min, children: [
            Row(children: [
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Row(children: [
                    Flexible(
                        child: Text(item.name,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: TextStyle(
                                fontSize: WhaleTokens.fsLabel,
                                color: scheme.onSurface,
                                fontWeight:
                                    selected ? FontWeight.w600 : FontWeight.w500))),
                    const SizedBox(width: 6),
                    Flexible(
                        child: Text(domain,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: TextStyle(
                                fontSize: WhaleTokens.fsCaption,
                                color: scheme.onSurfaceVariant))),
                  ]),
                  const SizedBox(height: 3),
                  _statusChip(context, item.status),
                ]),
              ),
              const SizedBox(width: 8),
              Text(_monoDate(item.addedAt),
                  style: TextStyle(
                      fontSize: WhaleTokens.fsCaption,
                      color: scheme.onSurfaceVariant,
                      fontFeatures: const [FontFeature.tabularFigures()],
                      fontFamily: 'monospace')),
              const SizedBox(width: 6),
              // 展开指示（点了会展开 / 收起）
              Icon(selected ? Icons.expand_less : Icons.expand_more,
                  size: WhaleTokens.iconSm, color: scheme.onSurfaceVariant),
            ]),
            // ── 行内展开区 ──
            if (selected) ...[
              const SizedBox(height: 8),
              Divider(height: 1, color: scheme.outlineVariant.withValues(alpha: 0.5)),
              const SizedBox(height: 8),
              Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                if (item.kind.isNotEmpty) ...[
                  _tagChip(context, item.kind),
                  const SizedBox(height: 6),
                ],
                if (item.note.isNotEmpty) ...[
                  Text(item.note,
                      style: TextStyle(
                          fontSize: WhaleTokens.fsBody,
                          height: 1.5,
                          color: scheme.onSurfaceVariant)),
                  const SizedBox(height: 8),
                ],
                Align(
                  alignment: Alignment.centerLeft,
                  child: FilledButton(
                    onPressed: () => opener.openUrl(item.url),
                    style: FilledButton.styleFrom(
                      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 9),
                      shape: RoundedRectangleBorder(
                          borderRadius: BorderRadius.circular(WhaleTokens.rSm)),
                    ),
                    child: const Text('打开链接',
                        style: TextStyle(fontSize: WhaleTokens.fsLabel)),
                  ),
                ),
              ]),
            ],
          ]),
        ),
      ),
    );
  }

  String _domainOf(String url) {
    try {
      final u = Uri.parse(url);
      if (u.host.isNotEmpty) return u.host;
    } catch (_) {}
    return url;
  }

  String _monoDate(int ms) {
    if (ms <= 0) return '';
    final t = DateTime.fromMillisecondsSinceEpoch(ms).toLocal();
    return '${t.month.toString().padLeft(2, '0')}-${t.day.toString().padLeft(2, '0')}';
  }

  // ── 状态 chip：颜色 + 文字，不单靠色相 ───────────────────────────

  Widget _statusChip(BuildContext context, String status) {
    final scheme = Theme.of(context).colorScheme;
    final (color, bg) = switch (status) {
      '已接入' => (WhaleTokens.successFor(scheme.brightness), WhaleTokens.successFor(scheme.brightness).withValues(alpha: 0.14)),
      '不采用' => (scheme.onSurfaceVariant, scheme.onSurface.withValues(alpha: 0.06)),
      _ => (WhaleTokens.warningFor(scheme.brightness), WhaleTokens.warningFor(scheme.brightness).withValues(alpha: 0.14)),
    };
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
      decoration: BoxDecoration(color: bg, borderRadius: BorderRadius.circular(WhaleTokens.rSm)),
      child: Text(status, style: TextStyle(fontSize: WhaleTokens.fsCaption, color: color)),
    );
  }

  // ── 右栏：详情常驻 ──────────────────────────────────────────────


  /// 打开图片大图浮层（v4【二、5.a】：右栏删掉后，详情走浮层）。
  ///
  /// ★ 右栏原来有「重命名 / 编辑标签 / 移入回收站」三个操作 —— 删右栏不能把它们弄丢，
  ///   所以全部搬进这个浮层底部。
  Future<void> _openImageOverlay(BuildContext context, FishCollectionItem item, List<String> roots) async {
    final name = collectionLabel(item);
    await showDialog<void>(
      context: context,
      barrierColor: Colors.black.withValues(alpha: 0.72),
      builder: (ctx) {
        final scheme = Theme.of(ctx).colorScheme;
        return Dialog(
          backgroundColor: scheme.surface,
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(WhaleTokens.rLg)),
          insetPadding: const EdgeInsets.all(40),
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 720, maxHeight: 720),
            child: Column(mainAxisSize: MainAxisSize.min, children: [
              // 大图：给固定高度让图撑满（Flexible + 无约束会让图片按原始比例缩、上下留灰边）
              SizedBox(
                height: 420,
                width: double.infinity,
                child: ClipRRect(
                  borderRadius: const BorderRadius.vertical(top: Radius.circular(WhaleTokens.rLg)),
                  child: GalleryThumb(name: item.name, roots: roots, width: 1024, fit: BoxFit.contain),
                ),
              ),
              // 信息 + 操作
              Padding(
                padding: const EdgeInsets.fromLTRB(14, 10, 14, 12),
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Row(children: [
                    Expanded(
                      child: Text(name,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(
                              fontSize: WhaleTokens.fsSub,
                              fontWeight: FontWeight.w600,
                              color: scheme.onSurface)),
                    ),
                    IconButton(
                      onPressed: () => Navigator.of(ctx).pop(),
                      icon: Icon(Icons.close, size: WhaleTokens.iconMd, color: scheme.onSurfaceVariant),
                      tooltip: '关闭',
                    ),
                  ]),
                  if (item.tags.isNotEmpty)
                    Wrap(spacing: 6, runSpacing: 6, children: [
                      for (final t in item.tags) _tagChip(ctx, t),
                    ]),
                  if (item.note.isNotEmpty) ...[
                    const SizedBox(height: 6),
                    Text(item.note,
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                            fontSize: WhaleTokens.fsBody, height: 1.5, color: scheme.onSurfaceVariant)),
                  ],
                  const SizedBox(height: 10),
                  // 三个操作从这里进来（原来是右栏里的）
                  Row(children: [
                    _ghostBtn(ctx, '重命名', () { Navigator.of(ctx).pop(); _rename(item); }),
                    const SizedBox(width: 6),
                    _ghostBtn(ctx, '编辑标签', () { Navigator.of(ctx).pop(); _editTags(item); }),
                    const Spacer(),
                    _ghostBtn(ctx, '移入回收站', () { Navigator.of(ctx).pop(); _remove(item.name, roots); },
                        danger: true),
                  ]),
                ]),
              ),
            ]),
          ),
        );
      },
    );
  }

  Widget _linkDetail(BuildContext context, FishCollectionItem item) {
    final scheme = Theme.of(context).colorScheme;
    return _panel(context, child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Text(item.name, maxLines: 3, overflow: TextOverflow.ellipsis,
          style: TextStyle(fontSize: WhaleTokens.fsSub, fontWeight: FontWeight.w600, color: scheme.onSurface)),
      const SizedBox(height: 6),
      Row(children: [
        _statusChip(context, item.status),
        if (item.kind.isNotEmpty) ...[
          const SizedBox(width: 6),
          _tagChip(context, item.kind),
        ],
      ]),
      const SizedBox(height: 6),
      Text(_domainOf(item.url), maxLines: 1, overflow: TextOverflow.ellipsis,
          style: TextStyle(fontSize: WhaleTokens.fsBody, color: scheme.primary)),
      if (item.note.isNotEmpty) ...[
        const SizedBox(height: 8),
        Text(item.note, maxLines: 8, overflow: TextOverflow.ellipsis,
            style: TextStyle(fontSize: WhaleTokens.fsBody, height: 1.5, color: scheme.onSurfaceVariant)),
      ],
      const SizedBox(height: 8),
      FilledButton(
        onPressed: () => opener.openUrl(item.url),
        style: FilledButton.styleFrom(
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 9),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(WhaleTokens.rSm)),
        ),
        child: const Text('打开链接', style: TextStyle(fontSize: WhaleTokens.fsLabel)),
      ),
    ]));
  }

  Widget _tagChip(BuildContext context, String tag) {
    final scheme = Theme.of(context).colorScheme;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 3),
      decoration: BoxDecoration(
        color: scheme.onSurface.withValues(alpha: 0.06),
        borderRadius: BorderRadius.circular(WhaleTokens.rSm),
        border: Border.all(color: scheme.outlineVariant.withValues(alpha: 0.5)),
      ),
      child: Text(tag, style: TextStyle(fontSize: WhaleTokens.fsCaption, color: scheme.onSurfaceVariant)),
    );
  }

  Widget _ghostBtn(BuildContext context, String label, VoidCallback onTap, {bool danger = false}) {
    final scheme = Theme.of(context).colorScheme;
    return TextButton(
      onPressed: onTap,
      style: TextButton.styleFrom(
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
        minimumSize: Size.zero,
        tapTargetSize: MaterialTapTargetSize.shrinkWrap,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(WhaleTokens.rSm)),
        foregroundColor: danger ? WhaleTokens.dangerFor(scheme.brightness) : scheme.onSurfaceVariant,
      ),
      child: Text(label, style: TextStyle(fontSize: WhaleTokens.fsLabel)),
    );
  }

  // ── 面板 / 搜索 / 空态 ───────────────────────────────────────────

  Widget _panel(BuildContext context, {required Widget child}) {
    // ★ 2026-11-29 UI 收口：收藏页自建壳收编 —— 装饰/圆角/描边统一由 FishUiCard 提供
    //   （原来是 Container + scheme.surface + rLg + outlineVariant 描边，跟别处不是一套边）
    return FishUiCard(padding: const EdgeInsets.all(12), child: child);
  }

  /// 搜索框 + 排序下拉（同一行、同高、同样的框）。
  ///
  /// ★ 2026-11-28 v4【二、5.d】：原来排序是个光秃秃的 TextButton「排序」，
  ///   点了只是切换、看不出当前是什么序，也不像控件。
  ///   改成带框下拉：跟搜索框同高、同圆角、同描边，当前值显示在里面。
  Widget _searchBar(
    BuildContext context,
    String value,
    ValueChanged<String> onChanged,
    String hint, {
    String? sort,
    ValueChanged<String>? onSortChanged,
  }) {
    final scheme = Theme.of(context).colorScheme;
    const border = OutlineInputBorder(borderRadius: BorderRadius.all(Radius.circular(WhaleTokens.rSm)));
    return Row(children: [
      Expanded(
        child: TextField(
          controller: TextEditingController(text: value),
          onChanged: onChanged,
          style: TextStyle(fontSize: WhaleTokens.fsBody, color: scheme.onSurface),
          decoration: InputDecoration(
            isDense: true,
            hintText: hint,
            hintStyle: TextStyle(fontSize: WhaleTokens.fsSmall, color: scheme.onSurfaceVariant.withValues(alpha: 0.5)),
            filled: true,
            fillColor: scheme.surfaceContainerHighest,
            border: border.copyWith(borderSide: BorderSide(color: scheme.outlineVariant)),
            enabledBorder: border.copyWith(borderSide: BorderSide(color: scheme.outlineVariant)),
            focusedBorder: border.copyWith(borderSide: BorderSide(color: scheme.primary)),
            contentPadding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
          ),
        ),
      ),
      if (onSortChanged != null) ...[
        const SizedBox(width: 6),
        // 跟搜索框同高的带框下拉
        Container(
          height: 34,
          padding: const EdgeInsets.symmetric(horizontal: 8),
          decoration: BoxDecoration(
            color: scheme.surface,
            borderRadius: BorderRadius.circular(WhaleTokens.rSm),
            border: Border.all(color: scheme.outlineVariant),
          ),
          child: DropdownButtonHideUnderline(
            child: DropdownButton<String>(
              value: sort ?? 'recent',
              isDense: true,
              icon: Icon(Icons.expand_more, size: WhaleTokens.iconSm, color: scheme.onSurfaceVariant),
              style: TextStyle(fontSize: WhaleTokens.fsSmall, color: scheme.onSurface),
              items: const [
                DropdownMenuItem(value: 'recent', child: Text('最近')),
                DropdownMenuItem(value: 'name', child: Text('名称')),
              ],
              onChanged: (v) { if (v != null) onSortChanged(v); },
            ),
          ),
        ),
      ],
    ]);
  }

  Widget _listEmpty(BuildContext context, String text) {
    final scheme = Theme.of(context).colorScheme;
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 24),
      child: Center(child: Text(text, style: TextStyle(fontSize: WhaleTokens.fsSmall, color: scheme.onSurfaceVariant))),
    );
  }

  Widget _skeleton(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return SingleChildScrollView(
      key: const ValueKey('page-skeleton'),
      padding: const EdgeInsets.fromLTRB(WhaleTokens.pageGutter, WhaleTokens.pageGutter, WhaleTokens.pageGutter, 104),
      child: Center(
        child: ConstrainedBox(constraints: const BoxConstraints(maxWidth: 1520),
            child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              Container(height: 30, margin: const EdgeInsets.only(bottom: 12), decoration: BoxDecoration(color: scheme.onSurface.withValues(alpha: 0.06), borderRadius: BorderRadius.circular(WhaleTokens.rSm))),
              Row(children: [for (var i = 0; i < 4; i++) ...[Expanded(child: Container(height: 76, decoration: BoxDecoration(color: scheme.onSurface.withValues(alpha: 0.05), borderRadius: BorderRadius.circular(WhaleTokens.rLg)))), if (i < 3) const SizedBox(width: 12)]]),
              const SizedBox(height: 12),
              Container(height: 360, decoration: BoxDecoration(color: scheme.onSurface.withValues(alpha: 0.05), borderRadius: BorderRadius.circular(WhaleTokens.rLg))),
            ])),
      ),
    );
  }

  Widget _empty(BuildContext context, String text) {
    final scheme = Theme.of(context).colorScheme;
    return SingleChildScrollView(
      padding: const EdgeInsets.fromLTRB(WhaleTokens.pageGutter, WhaleTokens.pageGutter, WhaleTokens.pageGutter, 104),
      child: Center(
        child: Container(
          padding: const EdgeInsets.all(20),
          constraints: const BoxConstraints(maxWidth: 460),
          decoration: BoxDecoration(
            color: scheme.surface,
            borderRadius: BorderRadius.circular(WhaleTokens.rLg),
            border: Border.all(color: scheme.outlineVariant),
          ),
          child: Text(text, style: TextStyle(fontSize: WhaleTokens.fsSub, height: 1.6, color: scheme.onSurfaceVariant)),
        ),
      ),
    );
  }
}
