part of 'fish_qq.dart';

// 从 fish_qq.dart 抽出的 State 方法块（第 6 段 #20①，2026-11-27）。只搬位置，不改逻辑。
// 本片：对人的记录 UI（记录卡 / 条目行 / 站点行）。
//
// ★ 依赖通过下面的抽象声明表达 —— 编译器会盯着「State 有没有这些成员」，
//   少一个就报错，不会静默。

mixin QqPersonUiPart<T extends StatefulWidget> on State<T> {
  // State 字段
  Map<String, dynamic>? get _person;
  bool get _personBusy;
  String get _personErr;
  bool get _personLoading;
  TextEditingController get _personCtl;
  TextEditingController get _personSitesCtl;
  FocusNode get _personSitesFocus;

  // 别处（rules 片 / 原文件）定义的方法
  int _personNum(Object? v);
  String _personDay(Map<String, dynamic> item);
  Widget _personCountChip(String label, int n, Color color);
  Future<void> _loadPersonRecords({bool silent});
  Future<void> _queryPerson();
  Future<void> _removePerson(Map<String, dynamic> item);
  Future<void> _toggleSherlock(bool value);
  Future<void> _saveSherlockSites();
  Future<void> _saveSherlockTimeout(num seconds);

  Widget _personRecordsCard() {
    final r = _person;
    final sherlock = r != null && r['sherlock'] is Map
        ? Map<String, dynamic>.from(r['sherlock'] as Map)
        : const <String, dynamic>{};
    final installed = sherlock['installed'] == true;
    final enabled = sherlock['enabled'] == true;
    final version = (sherlock['version'] ?? '').toString();
    final statusNote = (sherlock['note'] ?? '').toString();
    final statusErr = (sherlock['error'] ?? '').toString();
    final totals = r != null && r['platforms'] is Map
        ? Map<String, dynamic>.from(r['platforms'] as Map)
        : const <String, dynamic>{};
    final items = r != null && r['items'] is List
        ? (r['items'] as List)
            .whereType<Map>()
            .map((e) => Map<String, dynamic>.from(e))
            .toList()
        : const <Map<String, dynamic>>[];

    return _BigCard(
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        _CardHead(
          title: '对人的记录',
          running: installed,
          statusOk: installed,
          runningLabel: installed
              ? (version.isEmpty ? '已就绪' : '已就绪 @' + version)
              : '未安装',
          onRefresh: _personLoading ? null : () => _loadPersonRecords(),
        ),
        const SizedBox(height: 24),
        if (r == null && _personLoading)
          Row(children: [
            const SizedBox(
                width: 14,
                height: 14,
                child: CircularProgressIndicator(strokeWidth: 2)),
            const SizedBox(width: 10),
            Text('正在读账本…', style: TextStyle(fontSize: WhaleTokens.fsLabel, color: _muted)),
          ])
        else if (r == null) ...[
          Text(_personErr.isEmpty ? '没读到对人的记录。' : _personErr,
              style: TextStyle(fontSize: WhaleTokens.fsLabel, color: _error)),
          const SizedBox(height: 8),
          _GhostButton(label: '重试', onTap: () => _loadPersonRecords()),
        ] else ...[
          if (_personErr.isNotEmpty) ...[
            Text(_personErr, style: TextStyle(fontSize: WhaleTokens.fsBody, color: _error)),
            const SizedBox(height: 8),
          ],
          // ① 依赖状态：装没装、怎么装，照实说（查不到就写查不到，不编）。
          Text(
              installed
                  ? statusNote
                  : '本机还没有 Sherlock。装法：pip install sherlock-project（装完不用重启，下次查询即可用）。',
              style: TextStyle(fontSize: WhaleTokens.fsBody, height: 1.6, color: _muted)),
          if (!installed && statusErr.isNotEmpty) ...[
            const SizedBox(height: 4),
            Text(statusErr, style: TextStyle(fontSize: WhaleTokens.fsBody, height: 1.5, color: _error)),
          ],
          const SizedBox(height: 14),
          // ② 开关：默认关；写配置后回读校验。
          _SwitchRow(
            title: '启用查询',
            hint: '默认关闭。打开后才允许对外发查询；关掉只是不再查，已经记下的账照样能看。',
            value: enabled,
            onChanged: _personBusy ? null : (v) => _toggleSherlock(v),
          ),
          const SizedBox(height: 14),
          // ②b 超时与站点白名单：铁律④——配置里能改的，面板就要看得见、改得动。
          //    默认 sites=[] = 查全量站点，新机器点查询必然撞超时，所以这两个不是装饰。
          _NumField(
            title: '单站超时',
            hint: '每个站点最多等这么久。查得多时调小能快点出结果，但太小会把慢站误判成「未知」。',
            value: (num.tryParse('${sherlock['timeoutSec']}') ?? 20).toDouble(),
            min: 5,
            max: 120,
            unit: '秒',
            onSave: (v) => _saveSherlockTimeout(v),
          ),
          const SizedBox(height: 4),
          Padding(
            padding: const EdgeInsets.only(bottom: 8),
            child: Text('站点白名单',
                style: TextStyle(
                    fontSize: WhaleTokens.fsBody,
                    fontWeight: FontWeight.w600,
                    color: _muted,
                    letterSpacing: 0.2)),
          ),
          Row(children: [
            Expanded(
              child: SizedBox(
                height: 40,
                child: TextField(
                  controller: _personSitesCtl,
                  focusNode: _personSitesFocus,
                  enabled: !_personBusy,
                  onSubmitted: (_) => _saveSherlockSites(),
                  style: TextStyle(fontSize: WhaleTokens.fsLabel, color: _text),
                  decoration: InputDecoration(
                    isDense: true,
                    hintText: '留空 = 查全部站点（慢、容易超时）。逗号分隔，比如 GitHub, GitLab, Reddit',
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
                label: '保存',
                onTap: _personBusy ? null : () => _saveSherlockSites()),
          ]),
          const SizedBox(height: 6),
          Text('每次查询只查这些站（最多 40 个，去重后计数）。留空 = 查全部 482 个站，会很慢、大概率超时。',
              style: TextStyle(fontSize: WhaleTokens.fsBody, height: 1.6, color: _muted)),
          const SizedBox(height: 14),
          Padding(
            padding: const EdgeInsets.only(bottom: 8),
            child: Text('查一个人',
                style: TextStyle(
                    fontSize: WhaleTokens.fsBody,
                    fontWeight: FontWeight.w600,
                    color: _muted,
                    letterSpacing: 0.2)),
          ),
          // ③ 查询框 + 按钮：查询中禁用（后端串行，第二个会被拒）。
          Row(children: [
            Expanded(
              child: SizedBox(
                height: 40,
                child: TextField(
                  controller: _personCtl,
                  enabled: !_personBusy,
                  onSubmitted: (_) => _queryPerson(),
                  style: TextStyle(fontSize: WhaleTokens.fsLabel, color: _text),
                  decoration: InputDecoration(
                    isDense: true,
                    hintText: '要查的用户名，比如 torvalds',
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
            if (_personBusy)
              Row(children: [
                const SizedBox(
                    width: 14,
                    height: 14,
                    child: CircularProgressIndicator(strokeWidth: 2)),
                const SizedBox(width: 8),
                Text('查询中…', style: TextStyle(fontSize: WhaleTokens.fsBody, color: _muted)),
              ])
            else
              _PrimaryButton(label: '查询', onTap: enabled ? _queryPerson : null),
          ]),
          if (!enabled)
            Padding(
              padding: const EdgeInsets.only(top: 6),
              child: Text('开关打开后才能查询（默认关）。',
                  style: TextStyle(fontSize: WhaleTokens.fsBody, color: _muted)),
            ),
          const SizedBox(height: 8),
          Text('一次只查一个用户名；只报「这个用户名在哪些站已占用」，不抓主页内容。',
              style: TextStyle(fontSize: WhaleTokens.fsBody, height: 1.6, color: _muted)),
          const SizedBox(height: 18),
          // ④ 汇总：四态分开计数，「未知」绝不并进「未占用」。
          Wrap(spacing: 8, runSpacing: 6, children: [
            Text('共 ' + _personNum(r['people']).toString() + ' 人',
                style: TextStyle(
                    fontSize: WhaleTokens.fsBody, fontWeight: FontWeight.w600, color: _text)),
            _personCountChip('已占用', _personNum(totals['claimed']), _positive),
            _personCountChip('未占用', _personNum(totals['available']), _muted),
            _personCountChip('未知', _personNum(totals['unknown']), _text),
            _personCountChip('格式不符', _personNum(totals['illegal']), _muted),
          ]),
          Padding(
            padding: const EdgeInsets.only(top: 6, bottom: 14),
            child: Text('「未知」是那个站没测出来，不是「没有」——它和「未占用」是两回事。',
                style: TextStyle(fontSize: WhaleTokens.fsBody, height: 1.6, color: _muted)),
          ),
          if (items.isEmpty)
            Text('还没有记录。查一个人之后，这里会列出「这个用户名在哪些站已占用」。',
                style: TextStyle(fontSize: WhaleTokens.fsLabel, height: 1.6, color: _muted))
          else
            for (final item in items) _personRow(item),
        ],
      ]),
    );
  }

  Widget _personRow(Map<String, dynamic> item) {
    final subject = (item['subject'] ?? '').toString();
    final username = (item['username'] ?? '').toString();
    final note = (item['note'] ?? '').toString();
    final counts = item['counts'] is Map
        ? Map<String, dynamic>.from(item['counts'] as Map)
        : const <String, dynamic>{};
    final title = username.isEmpty ||
            username.toLowerCase() == subject.toLowerCase()
        ? subject
        : subject + '（@' + username + '）';
    final sites = item['platforms'] is List
        ? (item['platforms'] as List)
            .whereType<Map>()
            .map((e) => Map<String, dynamic>.from(e))
            .toList()
        : const <Map<String, dynamic>>[];
    return Padding(
      padding: const EdgeInsets.only(bottom: 12),
      child: Container(
        padding: const EdgeInsets.all(14),
        decoration: BoxDecoration(
          color: _text.withValues(alpha: 0.03),
          borderRadius: BorderRadius.circular(WhaleTokens.rSm),
          border: Border.all(color: _line),
        ),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [
            Expanded(
                child: Text(title,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(
                        fontSize: WhaleTokens.fsSub,
                        fontWeight: FontWeight.w600,
                        color: _text))),
            const SizedBox(width: 10),
            Text(_personDay(item), style: TextStyle(fontSize: WhaleTokens.fsSmall, color: _muted)),
          ]),
          const SizedBox(height: 10),
          Wrap(spacing: 8, runSpacing: 6, children: [
            _personCountChip('已占用', _personNum(counts['claimed']), _positive),
            _personCountChip('未占用', _personNum(counts['available']), _muted),
            _personCountChip('未知', _personNum(counts['unknown']), _text),
            _personCountChip('格式不符', _personNum(counts['illegal']), _muted),
          ]),
          if (note.isNotEmpty) ...[
            const SizedBox(height: 8),
            Text('备注：' + note,
                style: TextStyle(fontSize: WhaleTokens.fsBody, height: 1.5, color: _muted)),
          ],
          const SizedBox(height: 4),
          Row(children: [
            _GhostButton(
                label: '站点（' + sites.length.toString() + '）',
                onTap: () => _showPersonSites(item)),
            const Spacer(),
            _GhostButton(
                label: '删除',
                onTap: _personBusy ? null : () => _removePerson(item)),
          ]),
        ]),
      ),
    );
  }

  /// 站点清单：已占用排最前（主人最关心他在哪些站有号），未知其次——
  /// 不按字母排，是因为字母排会把「有号的」淹在几百个「没有的」中间。
  Future<void> _showPersonSites(Map<String, dynamic> item) async {
    final raw = item['platforms'] is List ? (item['platforms'] as List) : const [];
    final sites = raw
        .whereType<Map>()
        .map((e) => Map<String, dynamic>.from(e))
        .toList();
    const order = <String, int>{
      'claimed': 0,
      'unknown': 1,
      'illegal': 2,
      'available': 3,
    };
    sites.sort((a, b) => (order[(a['status'] ?? '').toString()] ?? 9)
        .compareTo(order[(b['status'] ?? '').toString()] ?? 9));
    final counts = item['counts'] is Map
        ? Map<String, dynamic>.from(item['counts'] as Map)
        : const <String, dynamic>{};
    final total = _personNum(counts['total']);
    final subject = (item['subject'] ?? '').toString();
    await showDialog<void>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text('站点 · ' + subject),
        content: SizedBox(
          width: 560,
          height: 440,
          child: sites.isEmpty
              ? const FishEmpty(text: '这条记录里没有站点清单')
              : ListView(children: [
                  if (total > sites.length)
                    Padding(
                      padding: const EdgeInsets.only(bottom: 10),
                      child: Text(
                          '本次结果共 ' +
                              total.toString() +
                              ' 个站，清单最多存 60 个；四态计数按完整结果算。',
                          style:
                              TextStyle(fontSize: WhaleTokens.fsBody, height: 1.5, color: _muted)),
                    ),
                  for (final s in sites) _siteRow(s),
                ]),
        ),
        actions: [
          TextButton(
              onPressed: () => Navigator.pop(ctx), child: const Text('关闭')),
        ],
      ),
    );
  }

  Widget _siteRow(Map<String, dynamic> s) {
    final site = (s['site'] ?? '').toString();
    final status = (s['status'] ?? 'unknown').toString();
    final url = (s['url'] ?? '').toString();
    const labels = <String, String>{
      'claimed': '已占用',
      'available': '未占用',
      'unknown': '未知',
      'illegal': '格式不符',
    };
    final label = labels[status] ?? '未知';
    final color =
        status == 'claimed' ? _positive : (status == 'unknown' ? _text : _muted);
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: Row(children: [
        SizedBox(
            width: 56,
            child: Text(label, style: TextStyle(fontSize: WhaleTokens.fsSmall, color: color))),
        const SizedBox(width: 8),
        Expanded(
            child: Text(site,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(fontSize: WhaleTokens.fsLabel, color: _text))),
        if (url.isNotEmpty)
          TextButton(
              onPressed: () => opener.openUrl(url), child: const Text('打开')),
      ]),
    );
  }
}
