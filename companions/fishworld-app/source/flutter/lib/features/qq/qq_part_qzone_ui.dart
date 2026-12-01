part of 'fish_qq.dart';

// 从 fish_qq.dart 抽出的 State 方法块（第 6 段 #20①，2026-11-27）。只搬位置，不改逻辑。
// 本片：空间 · 界面（空间卡 / 说说行 / 资料卡框）

mixin QqQzoneUiPart on State<FishPlatformsPage> {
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

  // 同组逻辑片的方法
  int _qzNum(Object? v);
  Future<void> _loadQzone({bool silent});
  Future<void> _qzFlip({int? pos});
  Future<void> _qzLoadProfile();
  Future<void> _toggleQzPanelAct(bool value);
  Future<void> _qzAct(String action, Map<String, dynamic> item, {String text});
  Future<void> _qzCommentDialog(Map<String, dynamic> item);

  Widget _qzoneCard() {
    final st = _qzStatus;
    final ok = st != null && st['ok'] == true;
    final enabled = st?['enabled'] == true;
    final usage = ok &&
            st['usage'] is Map &&
            (st['usage'] as Map)['byKind'] is Map
        ? Map<String, dynamic>.from(((st['usage'] as Map)['byKind'] as Map))
        : const <String, dynamic>{};
    String left(String kind) {
      final bucket = usage[kind];
      return bucket is Map ? '${bucket['remaining'] ?? 0}' : '—';
    }

    return _BigCard(
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        // ★ 2026-11-29 平台页重排：每个二级首屏都要有 KPI 行。
        //   这里四张全用**空间状态接口返回的真数据**（剩余额度 / 开关态），没有就不显示 '—'。
        FishKpiRow(cards: [
          FishKpiCard(
            label: '空间状态',
            value: st == null ? '—' : (ok ? (enabled ? '可读写' : '已停用') : '读不到'),
            sub: ok ? '额度按天重置' : (_qzErr.isEmpty ? '还没读到' : _qzErr),
            tone: (ok && enabled) ? null : WhaleTokens.warningFor(Theme.of(context).colorScheme.brightness),
          ),
          FishKpiCard(label: '动态 / 日记还剩', value: left('post'), sub: '今天'),
          FishKpiCard(label: '点赞还剩', value: left('like'), sub: '今天'),
          FishKpiCard(label: '评论还剩', value: left('comment'), sub: '今天'),
        ]),
        const SizedBox(height: 18),
        _CardHead(
          title: 'QQ 空间',
          running: enabled,
          statusOk: ok,
          runningLabel: st == null
              ? '读取中…'
              : (ok ? (enabled ? '可读写' : '已停用') : '读不到'),
          onRefresh: _qzLoading ? null : () => _loadQzone(),
        ),
        const SizedBox(height: 24),
        if (st == null && _qzLoading)
          Row(children: [
            const SizedBox(
                width: 14,
                height: 14,
                child: CircularProgressIndicator(strokeWidth: 2)),
            const SizedBox(width: 10),
            Text('正在读空间状态…', style: TextStyle(fontSize: WhaleTokens.fsLabel, color: _muted)),
          ])
        else if (st == null) ...[
          Text(_qzErr.isEmpty ? '没读到空间状态。' : _qzErr,
              style: TextStyle(fontSize: WhaleTokens.fsLabel, color: _error)),
          const SizedBox(height: 8),
          _GhostButton(label: '重试', onTap: () => _loadQzone()),
        ] else if (!ok)
          Text((st['error'] ?? '空间状态读不到').toString(),
              style: TextStyle(fontSize: WhaleTokens.fsLabel, color: _error))
        else ...[
          if (_qzErr.isNotEmpty) ...[
            Text(_qzErr, style: TextStyle(fontSize: WhaleTokens.fsBody, color: _error)),
            const SizedBox(height: 8),
          ],
          // 额度一行：数字说话；开关关着时把「会被拒」提前说在前头。
          Text(
              '今天剩：动态/日记 ${left('post')} · 点赞 ${left('like')} · 评论 ${left('comment')}'
              '${st['diaryDue'] == true ? ' · 空间日记已到期' : ''}'
              '${enabled ? '' : '（空间开关关着，翻列表会被拒；开关在 QQ 那页）'}',
              style: TextStyle(fontSize: WhaleTokens.fsBody, height: 1.6, color: _muted)),
          const SizedBox(height: 8),
          // 外发动作单独一个默认关的开关（和 QQ 页那些「外发」开关同一套口径）：
          // 总开关管鱼自己，这个管「面板上点下去的那一下」——烧额度、对方可见。
          _SwitchRow(
            title: '允许在面板点赞 / 评论',
            hint: '默认关闭：这是会被真人看见的动作，还占每日额度（剩多少看上面那行）。打开后列表里的按钮才可点。',
            value: st['panelAct'] == true,
            danger: true,
            onChanged: _qzBusy ? null : (v) => _toggleQzPanelAct(v),
          ),
          const SizedBox(height: 16),
          Padding(
            padding: const EdgeInsets.only(bottom: 8),
            child: Text('看谁的说说',
                style: TextStyle(
                    fontSize: WhaleTokens.fsBody,
                    fontWeight: FontWeight.w600,
                    color: _muted,
                    letterSpacing: 0.2)),
          ),
          Row(children: [
            SizedBox(
              width: 320, // ★ 2026-11-29 宽度规则：输入框 ≤320，不跟卡片拉满
              child: SizedBox(
                height: 40,
                child: TextField(
                  controller: _qzTargetCtl,
                  enabled: !_qzBusy,
                  onSubmitted: (_) => _qzFlip(),
                  style: TextStyle(fontSize: WhaleTokens.fsLabel, color: _text),
                  decoration: InputDecoration(
                    isDense: true,
                    hintText: '目标 QQ 号，留空 = 鱼自己',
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
                        borderSide:
                            BorderSide(color: _text.withValues(alpha: 0.28))),
                    contentPadding:
                        const EdgeInsets.symmetric(horizontal: 10, vertical: 10),
                  ),
                ),
              ),
            ),
            const SizedBox(width: 10),
            if (_qzBusy)
              Row(children: [
                const SizedBox(
                    width: 14,
                    height: 14,
                    child: CircularProgressIndicator(strokeWidth: 2)),
                const SizedBox(width: 8),
                Text('跑着…', style: TextStyle(fontSize: WhaleTokens.fsBody, color: _muted)),
              ])
            else
              _PrimaryButton(label: '翻一翻', onTap: () => _qzFlip()),
          ]),
          const SizedBox(height: 6),
          Text('读别人的说说要对方空间允许，没权限会如实报错。翻列表只读不占额度，点赞评论才占。',
              style: TextStyle(fontSize: WhaleTokens.fsBody, height: 1.6, color: _muted)),
          const SizedBox(height: 12),
          if (!_qzLoaded)
            Text('点「翻一翻」看说说（留空 = 看鱼自己的）。',
                style: TextStyle(fontSize: WhaleTokens.fsLabel, color: _muted))
          else if (_qzItems.isEmpty)
            Text('没有读到说说（空间为空、没有访问权限，或这页超出范围）。',
                style: TextStyle(fontSize: WhaleTokens.fsLabel, height: 1.6, color: _muted))
          else ...[
            Row(children: [
              Text(
                  '共 $_qzTotal 条 · 第 ${_qzPos + 1}–${_qzPos + _qzItems.length} 条',
                  style: TextStyle(fontSize: WhaleTokens.fsBody, color: _muted)),
              const Spacer(),
              _GhostButton(
                  label: '上一页',
                  onTap: _qzBusy || _qzPos <= 0
                      ? null
                      : () => _qzFlip(pos: _qzPos > 10 ? _qzPos - 10 : 0)),
              _GhostButton(
                  label: '下一页',
                  onTap: _qzBusy || !_qzHasMore
                      ? null
                      : () => _qzFlip(pos: _qzPos + _qzItems.length)),
            ]),
            const SizedBox(height: 8),
            for (final item in _qzItems) _qzRow(item),
          ],
          const SizedBox(height: 14),
          Padding(
            padding: const EdgeInsets.only(bottom: 8),
            child: Text('查资料卡',
                style: TextStyle(
                    fontSize: WhaleTokens.fsBody,
                    fontWeight: FontWeight.w600,
                    color: _muted,
                    letterSpacing: 0.2)),
          ),
          Row(children: [
            SizedBox(
              width: 320, // ★ 2026-11-29 宽度规则：输入框 ≤320
              child: SizedBox(
                height: 40,
                child: TextField(
                  controller: _qzProfileCtl,
                  enabled: !_qzBusy,
                  onSubmitted: (_) => _qzLoadProfile(),
                  style: TextStyle(fontSize: WhaleTokens.fsLabel, color: _text),
                  decoration: InputDecoration(
                    isDense: true,
                    hintText: '要查的 QQ 号，比如 100000001',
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
                        borderSide:
                            BorderSide(color: _text.withValues(alpha: 0.28))),
                    contentPadding:
                        const EdgeInsets.symmetric(horizontal: 10, vertical: 10),
                  ),
                ),
              ),
            ),
            const SizedBox(width: 10),
            _GhostButton(
                label: '查资料',
                onTap: _qzBusy ? null : () => _qzLoadProfile()),
          ]),
          const SizedBox(height: 10),
          if (_qzProfile != null)
            _qzProfileBox(_qzProfile!)
          else
            Text('公开资料：昵称、自定义账号标识（qid）、个性签名、等级、注册时间——只读，不占额度。',
                style: TextStyle(fontSize: WhaleTokens.fsBody, height: 1.6, color: _muted)),
        ],
      ]),
    );
  }

  Widget _qzRow(Map<String, dynamic> item) {
    final at = _qzNum(item['at']) > 0
        ? DateTime.fromMillisecondsSinceEpoch(_qzNum(item['at'])).toLocal()
        : null;
    final content = (item['content'] ?? '').toString();
    final images = item['images'] is List ? (item['images'] as List).length : 0;
    final comments = _qzNum(item['comments']);
    final isPrivate = item['private'] == true;
    // 面板互动开关（默认关）：关着时按钮灰着点不动，开关在上面那行。
    final panelOn = _qzStatus?['panelAct'] == true;
    return Container(
      margin: const EdgeInsets.only(bottom: 10),
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: _text.withValues(alpha: 0.03),
        borderRadius: BorderRadius.circular(WhaleTokens.rSm),
        border: Border.all(color: _line),
      ),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Expanded(
              child: Text(
                  content.isEmpty ? '（无文字，配图 $images 张）' : content,
                  maxLines: 4,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(fontSize: WhaleTokens.fsLabel, height: 1.6, color: _text))),
          const SizedBox(width: 10),
          Text(
              at == null
                  ? ''
                  : '${at.month}-${at.day} '
                      '${at.hour.toString().padLeft(2, '0')}:'
                      '${at.minute.toString().padLeft(2, '0')}',
              style: TextStyle(fontSize: WhaleTokens.fsSmall, color: _muted)),
        ]),
        const SizedBox(height: 6),
        Row(children: [
          if (isPrivate) ...[
            Text('仅自己可见', style: TextStyle(fontSize: WhaleTokens.fsSmall, color: _muted)),
            const SizedBox(width: 10),
          ],
          if (images > 0) ...[
            Text('配图 $images 张', style: TextStyle(fontSize: WhaleTokens.fsSmall, color: _muted)),
            const SizedBox(width: 10),
          ],
          Text('评 $comments', style: TextStyle(fontSize: WhaleTokens.fsSmall, color: _muted)),
          const Spacer(),
          _GhostButton(
              label: '点赞',
              onTap: _qzBusy || !panelOn ? null : () => _qzAct('like', item)),
          const SizedBox(width: 4),
          _GhostButton(
              label: '评论',
              onTap:
                  _qzBusy || !panelOn ? null : () => _qzCommentDialog(item)),
        ]),
      ]),
    );
  }

  Widget _qzProfileBox(Map<String, dynamic> p) {
    String line(String label, String value) => value.isEmpty ? '' : '$label$value';
    final rows = [
      line('昵称：', (p['nickname'] ?? '').toString()),
      line('qid：', (p['qid'] ?? '').toString()),
      line('个性签名：', (p['longNick'] ?? '').toString()),
      line('QQ 等级：', _qzNum(p['qqLevel']) > 0 ? _qzNum(p['qqLevel']).toString() : ''),
      line(
          '注册：',
          _qzNum(p['regTime']) > 0
              ? DateTime.fromMillisecondsSinceEpoch(_qzNum(p['regTime']) * 1000)
                  .toLocal()
                  .toString()
                  .substring(0, 10)
              : ''),
      line('好友备注：', (p['remark'] ?? '').toString()),
    ]
        .where((row) => row.isNotEmpty)
        .toList();
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: _text.withValues(alpha: 0.03),
        borderRadius: BorderRadius.circular(WhaleTokens.rSm),
        border: Border.all(color: _line),
      ),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text('QQ ${(p['userId'] ?? '').toString()}',
            style: TextStyle(
                fontSize: WhaleTokens.fsSub, fontWeight: FontWeight.w600, color: _text)),
        const SizedBox(height: 6),
        for (final row in rows)
          Padding(
            padding: const EdgeInsets.only(bottom: 4),
            child:
                Text(row, style: TextStyle(fontSize: WhaleTokens.fsBody, height: 1.6, color: _muted)),
          ),
        if (rows.isEmpty)
          Text('协议端只回了账号本身，没有更多公开资料。',
              style: TextStyle(fontSize: WhaleTokens.fsBody, color: _muted)),
      ]),
    );
  }
}
