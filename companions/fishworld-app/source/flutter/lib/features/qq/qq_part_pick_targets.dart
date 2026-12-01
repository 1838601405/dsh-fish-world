part of 'fish_qq.dart';

// 从 fish_qq.dart 抽出（第 6 段 #20①，2026-11-27）：群/好友选目标对话框。
// 独立类，块外依赖只有 qq_widgets 里的样式件（_text/_card/…），同 part 可见。

class QqPickTargetsDialog extends StatefulWidget {
  final Map<String, Map<String, Object?>> existing;
  final Map<String, dynamic>? debugTargets;
  const QqPickTargetsDialog({required this.existing, this.debugTargets});

  @override
  State<QqPickTargetsDialog> createState() => QqPickTargetsDialogState();
}

class QqPickTargetsDialogState extends State<QqPickTargetsDialog> {
  bool _loading = true;
  String _error = '';
  List<Map<String, dynamic>> _groups = const [];
  List<Map<String, dynamic>> _friends = const [];
  final Set<String> _selected = <String>{};

  @override
  void initState() {
    super.initState();
    _selected.addAll(widget.existing.keys);
    final debug = widget.debugTargets;
    if (debug != null) {
      _loading = false;
      _groups = ((debug['groups'] as List?) ?? const [])
          .whereType<Map>()
          .map((e) => Map<String, dynamic>.from(e))
          .toList();
      _friends = ((debug['friends'] as List?) ?? const [])
          .whereType<Map>()
          .map((e) => Map<String, dynamic>.from(e))
          .toList();
    } else {
      _load();
    }
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = '';
    });
    final r = await qqGateway.listTargets();
    if (!mounted) return;
    if (r == null) {
      setState(() {
        _loading = false;
        _error = '没连上 QQ 桥，读不到群和好友';
      });
      return;
    }
    final groups = ((r['groups'] as List?) ?? const [])
        .whereType<Map>()
        .map((e) => Map<String, dynamic>.from(e))
        .toList();
    final friends = ((r['friends'] as List?) ?? const [])
        .whereType<Map>()
        .map((e) => Map<String, dynamic>.from(e))
        .toList();
    final errors = (r['errors'] as Map?) ?? const {};
    final top = r['ok'] == false ? (r['error'] ?? '读取失败').toString() : '';
    setState(() {
      _groups = groups;
      _friends = friends;
      _loading = false;
      _error = [
        top,
        (errors['groups'] ?? '').toString(),
        (errors['friends'] ?? '').toString()
      ].where((x) => x.isNotEmpty).map((x) => '读取失败：' + x).join('；');
    });
  }

  Widget _skeletonRow() => Padding(
        padding: const EdgeInsets.only(bottom: 10),
        child: Container(
          height: 38,
          decoration: BoxDecoration(
              color: _text.withValues(alpha: 0.06),
              borderRadius: BorderRadius.circular(WhaleTokens.rSm)),
        ),
      );

  Widget _item(String key, String title, String sub) => CheckboxListTile(
        dense: true,
        contentPadding: EdgeInsets.zero,
        controlAffinity: ListTileControlAffinity.leading,
        activeColor: _positive,
        checkColor: _text,
        value: _selected.contains(key),
        onChanged: (v) => setState(() {
          if (v == true) {
            _selected.add(key);
          } else {
            _selected.remove(key);
          }
        }),
        title: Text(title,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: TextStyle(fontSize: WhaleTokens.fsLabel, color: _text)),
        subtitle: Text(sub,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style:
                TextStyle(fontSize: WhaleTokens.fsSmall, color: _text.withValues(alpha: 0.4))),
      );

  /// 只清 / 只选某一段：两段各自独立，互不牵连。
  void _selectAllIn(Iterable<String> keys) => setState(() => _selected.addAll(keys));

  void _clearIn(Iterable<String> keys) => setState(() => _selected.removeAll(keys));

  /// 一段的标题行：标题 + 「已选 x/y」+ 全选 / 全不选。
  Widget _sectionHeader(String label, List<String> keys) {
    final picked = keys.where(_selected.contains).length;
    return Padding(
      padding: const EdgeInsets.only(top: 4, bottom: 2),
      child: Row(children: [
        Text(label,
            style: TextStyle(
                fontSize: WhaleTokens.fsBody,
                fontWeight: FontWeight.w600,
                color: _text.withValues(alpha: 0.55))),
        const SizedBox(width: 6),
        Text(picked.toString() + '/' + keys.length.toString(),
            style: TextStyle(fontSize: WhaleTokens.fsSmall, color: _muted)),
        const Spacer(),
        TextButton(
            onPressed: keys.isEmpty ? null : () => _selectAllIn(keys),
            style: TextButton.styleFrom(
                minimumSize: const Size(0, 26),
                padding: const EdgeInsets.symmetric(horizontal: 6),
                visualDensity: VisualDensity.compact),
            child: Text('全选', style: TextStyle(fontSize: WhaleTokens.fsSmall, color: _muted))),
        TextButton(
            onPressed: keys.isEmpty ? null : () => _clearIn(keys),
            style: TextButton.styleFrom(
                minimumSize: const Size(0, 26),
                padding: const EdgeInsets.symmetric(horizontal: 6),
                visualDensity: VisualDensity.compact),
            child: Text('反选', style: TextStyle(fontSize: WhaleTokens.fsSmall, color: _muted))),
      ]),
    );
  }

  List<Map<String, Object?>> _picked() {
    final list = <Map<String, Object?>>[];
    for (final key in _selected) {
      final old = widget.existing[key];
      if (old != null) {
        list.add(Map<String, Object?>.from(old));
        continue;
      }
      if (key.startsWith('group:')) {
        final g = _groups.firstWhere(
            (e) => 'group:' + (e['id'] ?? '').toString() == key,
            orElse: () => const {});
        list.add({
          'chatKey': key,
          'name': (g['name'] ?? '').toString(),
          'sessionId': '',
          'enabled': true
        });
      } else if (key.startsWith('private:')) {
        final f = _friends.firstWhere(
            (e) => 'private:' + (e['id'] ?? '').toString() == key,
            orElse: () => const {});
        list.add({
          'chatKey': key,
          'name': (f['name'] ?? '').toString(),
          'sessionId': '',
          'enabled': true
        });
      }
    }
    return list;
  }

  @override
  Widget build(BuildContext context) {
    final size = MediaQuery.sizeOf(context);
    return Dialog(
      backgroundColor: _card,
      insetPadding: const EdgeInsets.symmetric(horizontal: 24, vertical: 32),
      shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(WhaleTokens.rLg),
          side: BorderSide(color: _line)),
      child: ShrinkToFit(
        maxHeightFactor: 0.70,
        child: SizedBox(
          width: 560,
          height: size.height * 0.70,
          child:
              Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 18, 12, 8),
              child: Row(children: [
                Text('从 QQ 选择',
                    style: TextStyle(
                        fontSize: WhaleTokens.fsTitle,
                        fontWeight: FontWeight.w600,
                        color: _text)),
                const SizedBox(width: 8),
                Text('已选 ' + _selected.length.toString(),
                    style: TextStyle(
                        fontSize: WhaleTokens.fsBody, color: _text.withValues(alpha: 0.4))),
                const Spacer(),
                IconButton(
                    onPressed: () => Navigator.pop(context),
                    icon: Icon(Icons.close, size: WhaleTokens.iconMd, color: _muted)),
              ]),
            ),
            Expanded(
              child: _loading
                  ? Padding(
                      padding: const EdgeInsets.fromLTRB(20, 6, 20, 12),
                      child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text('正在读取群和好友…',
                                style: TextStyle(fontSize: WhaleTokens.fsBody, color: _muted)),
                            const SizedBox(height: 14),
                            for (var i = 0; i < 5; i++) _skeletonRow(),
                          ]),
                    )
                  : _error.isNotEmpty
                      ? Padding(
                          padding: const EdgeInsets.fromLTRB(20, 6, 20, 12),
                          child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                _SoftError(text: _error, padded: false),
                                const SizedBox(height: 12),
                                _GhostButton(label: '重试', onTap: _load),
                              ]),
                        )
                      : Builder(builder: (_) {
                          final groupKeys = [
                            for (final g in _groups)
                              'group:' + (g['id'] ?? '').toString()
                          ];
                          final friendKeys = [
                            for (final f in _friends)
                              'private:' + (f['id'] ?? '').toString()
                          ];
                          // 读不到好友要单独说，不能和群混成一句「没读到」——
                          // 群可能读到了、只坏好友，混着说会让人以为全坏了。
                          final friendsMissing = _friends.isEmpty &&
                              _groups.isNotEmpty;
                          final groupsMissing = _groups.isEmpty &&
                              _friends.isEmpty;
                          return ListView(
                            padding: const EdgeInsets.fromLTRB(20, 4, 20, 12),
                            children: [
                              if (groupsMissing)
                                Padding(
                                  padding:
                                      const EdgeInsets.symmetric(vertical: 12),
                                  child: Column(
                                      crossAxisAlignment:
                                          CrossAxisAlignment.start,
                                      children: [
                                        Text('没读到群聊或好友。确认协议端已启动、OneBot 地址对得上。',
                                            style: TextStyle(
                                                fontSize: WhaleTokens.fsBody,
                                                height: 1.6,
                                                color: _muted)),
                                        const SizedBox(height: 8),
                                        _GhostButton(label: '重试', onTap: _load),
                                      ]),
                                ),
                              if (_groups.isNotEmpty) ...[
                                _sectionHeader('群聊', groupKeys),
                                for (final g in _groups)
                                  _item(
                                      'group:' + (g['id'] ?? '').toString(),
                                      (g['name'] ?? '').toString().isEmpty
                                          ? (g['id'] ?? '').toString()
                                          : (g['name'] ?? '').toString(),
                                      '群 ' +
                                          (g['id'] ?? '').toString() +
                                          ((g['members'] ?? 0) as num > 0
                                              ? ' · ' +
                                                  (g['members'] ?? 0).toString() +
                                                  ' 人'
                                              : '')),
                              ],
                              if (_friends.isNotEmpty) ...[
                                const SizedBox(height: 10),
                                _sectionHeader('好友', friendKeys),
                                for (final f in _friends)
                                  _item(
                                      'private:' + (f['id'] ?? '').toString(),
                                      (f['name'] ?? '').toString().isEmpty
                                          ? (f['id'] ?? '').toString()
                                          : (f['name'] ?? '').toString(),
                                      'QQ ' + (f['id'] ?? '').toString()),
                              ],
                              if (friendsMissing)
                                Padding(
                                  padding: const EdgeInsets.only(top: 12),
                                  child: Row(children: [
                                    Icon(Icons.info_outline,
                                        size: 14, color: _muted),
                                    const SizedBox(width: 6),
                                    Expanded(
                                        child: Text(
                                            '好友没读到（群读到了）。可能协议端只给了群列表，或好友接口超时。',
                                            style: TextStyle(
                                                fontSize: WhaleTokens.fsSmall,
                                                height: 1.5,
                                                color: _muted))),
                                    TextButton(
                                        onPressed: _load,
                                        style: TextButton.styleFrom(
                                            minimumSize: const Size(0, 26),
                                            padding: const EdgeInsets
                                                .symmetric(horizontal: 6),
                                            visualDensity:
                                                VisualDensity.compact),
                                        child: Text('重试',
                                            style: TextStyle(
                                                fontSize: WhaleTokens.fsSmall, color: _muted))),
                                  ]),
                                ),
                            ],
                          );
                        }),
            ),
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 8, 20, 18),
              child: Row(children: [
                Text('已选 ' + _selected.length.toString() + ' 项',
                    style: TextStyle(fontSize: WhaleTokens.fsBody, color: _muted)),
                const SizedBox(width: 10),
                TextButton(
                    onPressed: _loading
                        ? null
                        : () => setState(() => _selected.clear()),
                    child: Text('全部清空',
                        style: TextStyle(fontSize: WhaleTokens.fsBody, color: _muted))),
                const Spacer(),
                _GhostButton(label: '取消', onTap: () => Navigator.pop(context)),
                const SizedBox(width: 8),
                _PrimaryButton(
                    label: '保存选择',
                    onTap: _loading || _error.isNotEmpty
                        ? null
                        : () => Navigator.pop(context, _picked())),
              ]),
            ),
          ]),
        ),
      ),
    );
  }
}
