part of 'fish_qq.dart';

// 从 fish_qq.dart 抽出的 State 方法块（第 6 段 #20①，2026-11-27）。只搬位置，不改逻辑。
// 本片：空间 · 数据与动作（加载 / 翻页 / 资料卡 / 互动开关 / 点赞评论）

mixin QqQzoneLogicPart on State<FishPlatformsPage> {
  // State 字段
  Map<String, dynamic>? get _qzStatus;
  set _qzStatus(Map<String, dynamic>? v);
  bool get _qzLoading;
  bool get _qzBusy;
  bool get _qzLoaded;
  String get _qzErr;
  TextEditingController get _qzTargetCtl;
  TextEditingController get _qzProfileCtl;
  List<Map<String, dynamic>> get _qzItems;
  int get _qzTotal;
  int get _qzPos;
  bool get _qzHasMore;
  Map<String, dynamic>? get _qzProfile;
  set _qzProfile(Map<String, dynamic>? v);
  set _qzLoading(bool v);
  set _qzBusy(bool v);
  set _qzErr(String v);
  set _qzLoaded(bool v);
  set _qzItems(List<Map<String, dynamic>> v);
  set _qzTotal(int v);
  set _qzPos(int v);
  set _qzHasMore(bool v);

  // 别处定义的方法
  void _setAction(String msg, {bool err, VoidCallback? retry});
  void _clearAction();

  int _qzNum(Object? v) => v is num ? v.toInt() : 0;

  /// 读空间状态（开关、额度、日记到期）。失败不清已有数据，只把错误摆出来。
  Future<void> _loadQzone({bool silent = false}) async {
    if (!silent) setState(() => _qzLoading = true);
    final r = await bridgeQzoneStatus();
    if (!mounted) return;
    setState(() {
      if (r != null && r['ok'] != false) {
        _qzStatus = r;
        _qzErr = '';
      } else {
        _qzErr = r == null
            ? '没连上主程序（本地预览没有桥）'
            : (r['error'] ?? '读取失败').toString();
      }
      _qzLoading = false;
    });
  }

  /// 翻说说：pos 不给 = 从头翻；目标号留空 = 鱼自己。
  Future<void> _qzFlip({int? pos}) async {
    if (_qzBusy) return;
    final target = _qzTargetCtl.text.trim();
    if (target.isNotEmpty && !RegExp(r'^\d{5,11}$').hasMatch(target)) {
      _setAction('目标 QQ 号格式不对（5-11 位数字）', err: true);
      return;
    }
    final next = pos ?? 0;
    setState(() {
      _qzBusy = true;
      _qzErr = '';
    });
    final r = await bridgeQzoneMsgList(
        {'uin': target, 'pos': next, 'count': 10});
    if (!mounted) return;
    setState(() => _qzBusy = false);
    if (r != null && r['ok'] != false) {
      setState(() {
        _qzItems = ((r['items'] as List?) ?? const [])
            .whereType<Map>()
            .map((e) => Map<String, dynamic>.from(e))
            .toList();
        _qzTotal = _qzNum(r['total']) > 0 ? _qzNum(r['total']) : _qzItems.length;
        _qzPos = r['pos'] is num ? _qzNum(r['pos']) : next;
        _qzHasMore = r['hasMore'] == true;
        _qzLoaded = true;
        _qzErr = '';
      });
      _clearAction();
    } else {
      final err =
          r == null ? '没连上主程序' : (r['error'] ?? '未知错误').toString();
      setState(() => _qzErr = err);
      _setAction('翻说说失败：' + err,
          err: true, retry: () => _qzFlip(pos: pos));
    }
  }

  /// 查资料卡：公开资料，只读、不占额度。
  Future<void> _qzLoadProfile() async {
    if (_qzBusy) return;
    final uin = _qzProfileCtl.text.trim();
    if (!RegExp(r'^\d{5,11}$').hasMatch(uin)) {
      _setAction('QQ 号格式不对（5-11 位数字）', err: true);
      return;
    }
    setState(() {
      _qzBusy = true;
      _qzProfile = null;
    });
    final r = await bridgeQqProfile(uin);
    if (!mounted) return;
    setState(() => _qzBusy = false);
    if (r != null && r['ok'] != false) {
      setState(() => _qzProfile = r);
      _clearAction();
    } else {
      final err =
          r == null ? '没连上主程序' : (r['error'] ?? '未知错误').toString();
      _setAction('读资料卡失败：' + err, err: true, retry: _qzLoadProfile);
    }
  }

  /// 面板互动开关（点赞/评论）：外发、默认关，写配置后回读校验（本页铁律：不许假成功）。
  Future<void> _toggleQzPanelAct(bool value) async {
    if (_qzBusy) return;
    setState(() => _qzBusy = true);
    try {
      final r = await bridgeConfigSave({'qzone': {'panelAct': value}});
      if (!mounted) return;
      final cfg = r != null && r['config'] is Map ? (r['config'] as Map) : null;
      final qz = cfg != null && cfg['qzone'] is Map ? (cfg['qzone'] as Map) : null;
      final saved = r != null && r['ok'] == true && qz != null && qz['panelAct'] == value;
      if (saved) {
        setState(() {
          final st = Map<String, dynamic>.from(_qzStatus ?? const {});
          st['panelAct'] = value;
          _qzStatus = st;
        });
        _setAction(value
            ? '面板互动已打开（回读校验通过）——点赞/评论按钮可点了'
            : '面板互动已关闭（回读校验通过）');
      } else {
        final err = r == null
            ? '没连上主程序（本地预览没有桥）'
            : (r['error'] ?? '未知错误').toString();
        _setAction('开关保存失败：' + err,
            err: true, retry: () => _toggleQzPanelAct(value));
      }
    } catch (e) {
      _setAction('开关保存失败：' + e.toString(),
          err: true, retry: () => _toggleQzPanelAct(value));
    } finally {
      if (mounted) setState(() => _qzBusy = false);
    }
  }

  /// 点赞 / 评论。句柄（uin/tid）来自列表——后端拒「没翻过列表就点」的生句柄。
  /// 成功后重翻本页刷新计数：不然点赞数不动，像没点上。
  Future<void> _qzAct(String action, Map<String, dynamic> item,
      {String text = ''}) async {
    if (_qzBusy) return;
    final uin = (item['uin'] ?? '').toString();
    final tid = (item['tid'] ?? '').toString();
    if (uin.isEmpty || tid.isEmpty) {
      _setAction('这条说说缺句柄（uin/tid），先重新翻一次列表', err: true);
      return;
    }
    setState(() => _qzBusy = true);
    final body = <String, Object?>{'action': action, 'uin': uin, 'tid': tid};
    if (action == 'comment') body['text'] = text;
    final r = await bridgeQzoneAct(body);
    if (!mounted) return;
    setState(() => _qzBusy = false);
    if (r != null && r['ok'] != false) {
      _setAction((r['content'] ??
              (action == 'like' ? '已点赞' : '已评论'))
          .toString());
      await _qzFlip(pos: _qzPos);
    } else {
      final err =
          r == null ? '没连上主程序' : (r['error'] ?? '未知错误').toString();
      _setAction((action == 'like' ? '点赞失败：' : '评论失败：') + err,
          err: true, retry: () => _qzAct(action, item, text: text));
    }
  }

  /// 评论要打字：弹一层输入框，取消就算了。
  Future<void> _qzCommentDialog(Map<String, dynamic> item) async {
    if (_qzBusy) return;
    final ctl = TextEditingController();
    final text = await showDialog<String>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('评论这条说说'),
        content: SizedBox(
          width: 440,
          child: TextField(
            controller: ctl,
            autofocus: true,
            maxLines: 4,
            style: TextStyle(fontSize: WhaleTokens.fsLabel, color: _text),
            decoration: InputDecoration(
              isDense: true,
              hintText: '说点什么…',
              hintStyle: TextStyle(
                  fontSize: WhaleTokens.fsBody, color: _text.withValues(alpha: 0.35)),
              filled: true,
              fillColor: _card,
              border: OutlineInputBorder(
                  borderRadius: BorderRadius.circular(WhaleTokens.rSm),
                  borderSide: BorderSide(color: _line)),
              enabledBorder: OutlineInputBorder(
                  borderRadius: BorderRadius.circular(WhaleTokens.rSm),
                  borderSide: BorderSide(color: _line)),
              focusedBorder: OutlineInputBorder(
                  borderRadius: BorderRadius.circular(WhaleTokens.rSm),
                  borderSide: BorderSide(color: _text.withValues(alpha: 0.28))),
            ),
          ),
        ),
        actions: [
          TextButton(
              onPressed: () => Navigator.pop(ctx), child: const Text('取消')),
          TextButton(
              onPressed: () => Navigator.pop(ctx, ctl.text),
              child: const Text('发送')),
        ],
      ),
    );
    ctl.dispose();
    if (text == null || text.trim().isEmpty || !mounted) return;
    await _qzAct('comment', item, text: text.trim());
  }

}
