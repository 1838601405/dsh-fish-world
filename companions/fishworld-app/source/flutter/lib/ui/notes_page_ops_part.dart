part of 'pages.dart';

// 从 pages.dart 析出（第 6 段 #21，2026-11-27）：笔记页的打开/编辑动作 + 小徽标。
// 纯机械搬运 —— 只动位置，不改逻辑。

mixin NotesPageOpsPart on State<NotesPage> {
  // 依赖核心 State（抽象声明；编译器复核）
  Future<List<NoteItem>> get _future;
  set _future(Future<List<NoteItem>> v);
  String get _view;
  String? get _selectedId;
  set _selectedId(String? v);
  bool get _notesReadOnly;
  String get _notesNotice;
  List<NoteItem> get _lastItems;
  void _reloadNotes();
  Future<void> _deleteNote(NoteItem n);
  Map<String, dynamic> _noteMap(Map e);

  Future<void> _openNote(BuildContext context, NoteItem n) async {
    final titleCtl = TextEditingController(text: n.title);
    final bodyCtl = TextEditingController(text: n.body);
    var state = '编辑中';
    var saving = false;
    var err = '';
    var savedAt = '';
    Future<void> Function()? saveNow;
    bool handleKeys(KeyEvent e) {
      if (e is KeyDownEvent && e.logicalKey == LogicalKeyboardKey.escape) {
        final nav = Navigator.of(context);
        if (nav.canPop()) nav.pop();
        return true;
      }
      if (e is KeyDownEvent && e.logicalKey == LogicalKeyboardKey.keyS && HardwareKeyboard.instance.isControlPressed) {
        saveNow?.call();
        return true;
      }
      return false;
    }
    HardwareKeyboard.instance.addHandler(handleKeys);
    try {
    await showGeneralDialog<void>(
      context: context,
      barrierDismissible: true,
      barrierLabel: 'close-note',
      barrierColor: Colors.black26,
      transitionDuration: const Duration(milliseconds: 220),
      pageBuilder: (ctx, _, __) {
        final scheme = Theme.of(ctx).colorScheme;
        final w = MediaQuery.sizeOf(ctx).width;
        return Align(
          alignment: Alignment.centerRight,
          child: Material(
            color: scheme.surface,
            child: SafeArea(
              child: SizedBox(
                width: w < 560 ? w * 0.94 : 460,
                height: double.infinity,
                child: StatefulBuilder(builder: (ctx2, setD) {
                  final dirty = titleCtl.text != n.title || bodyCtl.text != n.body;
                  Future<void> save() async {
                    if (_notesReadOnly) { setD(() { err = _notesNotice; }); return; }
                    final t = titleCtl.text.trim();
                    if (t.isEmpty) { setD(() { err = '标题不能为空'; }); return; }
                    setD(() { saving = true; state = '保存中…'; err = ''; });
                    final r = widget.saveNote != null
                        ? await widget.saveNote!(id: n.id, title: t, body: bodyCtl.text, folder: n.folder)
                        : await NotesSource.save(id: n.id, title: t, body: bodyCtl.text, folder: n.folder);
                    if (!mounted) return;
                    final ok = r != null && r['ok'] == true;
                    final hm = DateTime.now();
                    final hhmm = hm.hour.toString().padLeft(2, '0') + ':' + hm.minute.toString().padLeft(2, '0');
                    setD(() {
                      saving = false;
                      if (ok) { state = '已保存 ' + hhmm; savedAt = hhmm; } else { state = '保存失败'; err = r == null ? '没连上主程序' : (r['error'] ?? '未知错误').toString(); }
                    });
                    if (ok) { _reloadNotes(); }
                  }
                  saveNow = save;
                  Future<void> del() async {
                    Navigator.pop(ctx2);
                    await _deleteNote(n);
                  }
                  return Padding(
                    padding: const EdgeInsets.fromLTRB(18, 14, 18, 16),
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Row(children: [
                        Icon(Icons.sticky_note_2_outlined, size: WhaleTokens.iconMd, color: scheme.primary),
                        const SizedBox(width: 8),
                        Text('编辑笔记', style: TextStyle(fontSize: WhaleTokens.fsSub, fontWeight: FontWeight.w700, color: scheme.onSurface)),
                        const Spacer(),
                        IconButton(onPressed: () => Navigator.pop(ctx2), icon: const Icon(Icons.close, size: WhaleTokens.iconMd)),
                      ]),
                      const SizedBox(height: 6),
                      Wrap(spacing: 6, runSpacing: 6, children: [
                        if (n.folder.trim().isNotEmpty) _chip(ctx2, Icons.folder_outlined, n.folder),
                        if (n.src.isNotEmpty) _chip(ctx2, Icons.account_tree_outlined, n.src == 'mindmap' ? '导图节点' : n.src),
                      ]),
                      const SizedBox(height: 12),
                      TextField(controller: titleCtl, onChanged: (_) => setD(() {}), style: TextStyle(fontSize: WhaleTokens.fsPage, fontWeight: FontWeight.w700, color: scheme.onSurface), decoration: const InputDecoration(labelText: '标题', border: OutlineInputBorder(), isDense: true)),
                      const SizedBox(height: 12),
                      Expanded(child: TextField(controller: bodyCtl, onChanged: (_) => setD(() {}), maxLines: null, expands: true, style: TextStyle(fontSize: WhaleTokens.fsBody, height: 1.7, color: scheme.onSurface), decoration: const InputDecoration(labelText: '正文', alignLabelWithHint: true, border: OutlineInputBorder(), isDense: true))),
                      const SizedBox(height: 10),
                      Row(children: [
                        if (err.isNotEmpty) Expanded(child: Text(err, style: TextStyle(fontSize: WhaleTokens.fsBody, color: scheme.error))),
                        if (err.isNotEmpty) TextButton(onPressed: saving ? null : save, child: const Text('重试')),
                        if (err.isEmpty) Expanded(child: Text(dirty && savedAt.isEmpty ? '编辑中 · 有未保存的修改' : state, style: TextStyle(fontSize: WhaleTokens.fsBody, color: dirty && savedAt.isEmpty ? scheme.onSurfaceVariant : WhaleTokens.successFor(scheme.brightness)))),
                        TextButton(onPressed: () => del(), child: const Text('删除')),
                        const SizedBox(width: 6),
                        TextButton(onPressed: () => Navigator.pop(ctx2), child: const Text('取消')),
                        const SizedBox(width: 6),
                        FilledButton(onPressed: saving ? null : save, child: Text(saving ? '保存中…' : '保存')),
                      ]),
                    ]),
                  );
                }),
              ),
            ),
          ),
        );
      },
      transitionBuilder: (ctx, anim, _, child) => SlideTransition(
        position: Tween<Offset>(begin: const Offset(1, 0), end: Offset.zero).animate(CurvedAnimation(parent: anim, curve: Curves.easeOutCubic)),
        child: child,
      ),
    );
    } finally {
      HardwareKeyboard.instance.removeHandler(handleKeys);
    }
    titleCtl.dispose();
    bodyCtl.dispose();
  }
  Widget _chip(BuildContext context, IconData icon, String text) {
    final scheme = Theme.of(context).colorScheme;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
      decoration: BoxDecoration(
          color: scheme.surfaceContainerHighest,
          borderRadius: BorderRadius.circular(WhaleTokens.rPill)),
      child: Row(mainAxisSize: MainAxisSize.min, children: [
        Icon(icon, size: WhaleTokens.iconSm, color: scheme.onSurfaceVariant),
        const SizedBox(width: 4),
        Text(text,
            style: TextStyle(
                fontSize: WhaleTokens.fsCaption,
                color: scheme.onSurfaceVariant)),
      ]),
    );
  }
}
