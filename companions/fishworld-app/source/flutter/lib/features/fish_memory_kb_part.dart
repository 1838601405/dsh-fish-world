part of 'fish_memory.dart';

// 从 fish_memory.dart 析出（第 6 段 #20②，2026-11-27）：
// 知识库搜索卡（_KbSearchCard）。

class _KbSearchCard extends StatefulWidget {
  @override
  State<_KbSearchCard> createState() => _KbSearchCardState();
}

class _KbSearchCardState extends State<_KbSearchCard> {
  final _q = TextEditingController();
  bool _busy = false;
  List<Map<String, dynamic>> _items = const [];
  String _err = '';
  bool _pendingOnly = false;
  String _rev = '';

  @override
  void dispose() {
    _q.dispose();
    super.dispose();
  }

  Future<void> _search({bool pendingOnly = false}) async {
    setState(() {
      _busy = true;
      _err = '';
      _pendingOnly = pendingOnly;
    });
    final r = await bridgeKbSearch(pendingOnly ? '' : _q.text.trim(),
        status: pendingOnly ? 'pending' : '');
    if (!mounted) return;
    setState(() {
      _busy = false;
      if (r == null) {
        _err = '没连上主程序';
        _items = const [];
      } else if (r['ok'] != true) {
        _err = (r['error'] ?? '未知错误').toString();
        _items = const [];
      } else {
        _rev = (r['rev'] ?? '').toString();
        _items = ((r['items'] as List?) ?? const [])
            .map((e) => Map<String, dynamic>.from(e as Map))
            .toList();
      }
    });
  }

  Future<void> _setMemeStatus(Map<String, dynamic> it, String status) async {
    final r = await bridgeMemeStatus((it['id'] ?? '').toString(), status);
    if (!mounted) return;
    final ok = r != null && r['ok'] == true;
    final said = ok
        ? (status == 'confirmed' ? '已确认，以后能用了' : '已拒绝，不再提')
        : '没改成功：' + (r == null ? '没连上主程序' : (r['error'] ?? '未知错误').toString());
    if (ok) {
      AppToast.show(context, said);
    } else {
      AppToast.error(context, said);
    }
    if (ok) await _search(pendingOnly: _pendingOnly);
  }

  Future<void> _edit(Map<String, dynamic> it) async {
    final name = TextEditingController(text: (it['name'] ?? '').toString());
    final meaning =
        TextEditingController(text: (it['meaning'] ?? '').toString());
    final usage = TextEditingController(text: (it['usage'] ?? '').toString());
    final avoid = TextEditingController(text: (it['avoid'] ?? '').toString());
    final saved = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text('编辑「${it['name']}」'),
        content: SizedBox(
          width: 520,
          child: SingleChildScrollView(
            child: Column(mainAxisSize: MainAxisSize.min, children: [
              TextField(
                  controller: name,
                  decoration: const InputDecoration(
                      labelText: '名称',
                      border: OutlineInputBorder(),
                      isDense: true)),
              const SizedBox(height: 8),
              TextField(
                  controller: meaning,
                  maxLines: 3,
                  decoration: const InputDecoration(
                      labelText: '含义',
                      border: OutlineInputBorder(),
                      isDense: true)),
              const SizedBox(height: 8),
              TextField(
                  controller: usage,
                  maxLines: 2,
                  decoration: const InputDecoration(
                      labelText: '用法',
                      border: OutlineInputBorder(),
                      isDense: true)),
              const SizedBox(height: 8),
              TextField(
                  controller: avoid,
                  maxLines: 2,
                  decoration: const InputDecoration(
                      labelText: '避免',
                      border: OutlineInputBorder(),
                      isDense: true)),
            ]),
          ),
        ),
        actions: [
          TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              child: const Text('算了')),
          FilledButton(
              onPressed: () => Navigator.pop(ctx, true),
              child: const Text('保存')),
        ],
      ),
    );
    if (saved != true) return;
    final r = await bridgeKbUpdate({
      'id': it['id'],
      'name': name.text,
      'meaning': meaning.text,
      'usage': usage.text,
      'avoid': avoid.text,
      'rev': _rev,
    });
    if (!mounted) return;
    if (r != null && r['ok'] == true) {
      AppToast.show(context, '已保存（回读校验通过）');
      await _search();
    } else {
      final err = r == null ? '没连上主程序' : (r['error'] ?? '未知错误').toString();
      AppToast.error(context, '没存成：$err');
    }
  }

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return FishCard(
      id: 'mem-kb-search',
      title: '知识库检索 / 编辑',
      note: _items.isEmpty ? '输入关键词查' : '${_items.length} 条结果',
      width: 560,
      // ★ 2026-11-28 全站排查 C 类**复查结论：保留**。卡里是 `Expanded` + `ListView.builder`
      //   （搜索结果要能滚），必须有界高度 —— 之前只是缺这句注释，不是没理由。
      height: 420,
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Row(children: [
          Expanded(
            child: TextField(
              controller: _q,
              style: const TextStyle(fontSize: WhaleTokens.fsSmall),
              decoration: const InputDecoration(
                isDense: true,
                hintText: '搜梗 / 外观 / 约定，例如：九转大肠',
                border: OutlineInputBorder(),
                contentPadding:
                    EdgeInsets.symmetric(horizontal: 8, vertical: 8),
              ),
              onSubmitted: (_) => _search(),
            ),
          ),
          const SizedBox(width: 6),
          FilledButton(
              onPressed: _busy ? null : _search,
              child: Text(_busy ? '查…' : '搜索')),
          const SizedBox(width: 6),
          OutlinedButton(
              onPressed: _busy ? null : () => _search(pendingOnly: true),
              child: Text(_pendingOnly ? '待确认中' : '待确认')),
        ]),
        const SizedBox(height: 6),
        if (_err.isNotEmpty)
          Text(_err,
              style: TextStyle(
                  fontSize: WhaleTokens.fsSmall, color: scheme.error)),
        Expanded(
          child: _items.isEmpty
              ? Align(
                  alignment: Alignment.topLeft,
                  child: Text('搜出来点一条就能改名字/含义/用法/避免。',
                      style: TextStyle(
                          fontSize: WhaleTokens.fsSmall,
                          color: scheme.onSurfaceVariant)))
              : ListView.builder(
                  itemCount: _items.length,
                  itemBuilder: (_, i) {
                    final it = _items[i];
                    return ListTile(
                      dense: true,
                      visualDensity: VisualDensity.compact,
                      title: Text((it['name'] ?? '').toString(),
                          style: TextStyle(
                              fontSize: WhaleTokens.fsBody,
                              color: scheme.onSurface)),
                      subtitle: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text((it['meaning'] ?? '').toString(),
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: TextStyle(
                                    fontSize: WhaleTokens.fsSmall,
                                    color: scheme.onSurfaceVariant)),
                            // 待确认的要把原句和来源摆出来，不然没法判断该不该收。
                            if ((it['source'] ?? '').toString().isNotEmpty)
                              Text((it['source'] ?? '').toString(),
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: TextStyle(
                                      fontSize: WhaleTokens.fsCaption,
                                      color: scheme.onSurfaceVariant
                                          .withValues(alpha: .75))),
                          ]),
                      trailing: (it['status'] ?? '') == 'pending'
                          ? Row(mainAxisSize: MainAxisSize.min, children: [
                              IconButton(
                                  tooltip: '确认',
                                  icon: Icon(Icons.check_circle_outline,
                                      size: 18,
                                      color: WhaleTokens.successFor(
                                          scheme.brightness)),
                                  onPressed: () => _setMemeStatus(it, 'confirmed')),
                              IconButton(
                                  tooltip: '拒绝',
                                  icon: Icon(Icons.cancel_outlined,
                                      size: 18, color: scheme.error),
                                  onPressed: () => _setMemeStatus(it, 'rejected')),
                            ])
                          : Icon(Icons.edit_outlined,
                              size: 15, color: scheme.onSurfaceVariant),
                      onTap: () => _edit(it),
                    );
                  },
                ),
        ),
      ]),
    );
  }
}

String _statusText(String status) {
  switch (status) {
    case 'active':
      return '正常';
    case 'pending':
      return '待确认';
    case 'forgotten':
      return '已忘记';
    default:
      return status.isEmpty ? '未知' : status;
  }
}

