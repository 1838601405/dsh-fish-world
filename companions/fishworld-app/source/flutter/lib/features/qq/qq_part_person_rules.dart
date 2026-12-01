part of 'fish_qq.dart';

// 从 fish_qq.dart 抽出的 State 方法块（第 6 段 #20①，2026-11-27）。
// 只搬位置，不改逻辑。
//
// ★ 为什么用 mixin：模块里 40+ 字段、76 方法互相缠绕，真拆 controller 要改所有引用，
//   没法逐步验证。mixin 让「同一 State 的方法分文件放」，私有字段通过下面的
//   抽象 getter 声明依赖 —— 编译器会盯着「State 有没有这些成员」，少一个就报错。
//
// 本片：规则卡 + 对人的记录（查人 / sherlock 配置 / 站点白名单）

/// 规则卡：QQ 平台「规则」二级（和平台页一起，留在本文件）。
mixin QqRulesPart on State<FishPlatformsPage> {
  Widget _rulesCard(FishSnapshot data) {
    final qq = data.qq;
    final mode = (qq.config['groupReplyMode'] ?? 'active').toString();
    const modeLabel = {
      'shy': '社恐',
      'quiet': '安静',
      'normal': '正常',
      'active': '活跃',
      'frenzy': '狂热'
    };
    // 外发相关的四个开关（真实字段，不编）
    const outKeys = ['sendMessage', 'qzoneEnabled', 'autoPokeBack', 'pokeTalk'];
    int outOn = 0;
    for (final f in qq.fields) {
      if (outKeys.contains(f.key) && f.value == true) outOn++;
    }
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      // ★ 2026-11-29：原来这一级只有三行字，首屏会留一大片空白；
      //   KPI 行用的全是**真实配置**（档位 / 外发开关 / 已开能力），不编数据。
      FishKpiRow(cards: [
        FishKpiCard(label: '全局开口档位', value: modeLabel[mode] ?? mode, sub: '没单独设过的群按它说话'),
        FishKpiCard(
            label: '外发开关',
            value: outOn.toString() + ' / ' + outKeys.length.toString(),
            sub: '消息 · 动态 · 戳一戳 · 戳聊'),
        FishKpiCard(
            label: '已开能力',
            value: qq.enabledCount.toString() + ' / ' + qq.fieldsTotal.toString(),
            sub: '能力开关里点一下即时保存'),
        FishKpiCard(label: '保存方式', value: '即时', sub: '失败给红字 + 可重试'),
      ]),
      const SizedBox(height: 18),
      FishSection(
        title: '规则',
        note: '本页的开关直接写回后端并回读校验',
        child: Align(
          alignment: Alignment.centerLeft,
          // ★ 2026-11-29 宽度规则：单列文字 ≤760（不跟着 1100 的卡拉满）
          child: SizedBox(
            width: 760,
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        const _CardHead(title: '规则', running: true, runningLabel: '可写'),
        const SizedBox(height: 24),
        for (final line in const [
          'QQ / B站默认不启用，打开后鱼才参与；本页的开关直接写回后端并回读校验。',
          '外发动作单独开门：发送消息、空间动态、被戳回应都是独立开关。',
          '改动即时保存到本机配置；失败会在上方给红字，并可点「重试」。',
        ])
          Padding(
            padding: const EdgeInsets.only(bottom: 16),
            child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Padding(
                  padding: EdgeInsets.only(top: 5),
                  child: Icon(Icons.circle, size: WhaleTokens.iconSm, color: _muted)),
              const SizedBox(width: 10),
              Expanded(
                  child: Text(line,
                      style:
                          TextStyle(fontSize: WhaleTokens.fsLabel, height: 1.7, color: _text))),
            ]),
          ),
          ]),
        ),
      ),
      ),
    ]);
  }
}

/// 对人的记录（Sherlock）逻辑：面板已挪到「鱼的记忆」页（FishPersonRecords）。
/// ★ on State（不再绑 FishPlatformsPage）—— 同一份逻辑给独立面板复用。
mixin QqPersonRulesPart<T extends StatefulWidget> on State<T> {
  // ── 依赖的 State 字段（抽象声明；真实现在 FishPersonRecords 的 State 里）──
  Map<String, dynamic>? get _person;
  set _person(Map<String, dynamic>? v);
  bool get _personLoading;
  set _personLoading(bool v);
  bool get _personBusy;
  set _personBusy(bool v);
  String get _personErr;
  set _personErr(String v);
  TextEditingController get _personCtl;
  TextEditingController get _personSitesCtl;
  FocusNode get _personSitesFocus;

  // ── 依赖的 State 方法 ──
  void _setAction(String msg, {bool err, VoidCallback? retry});
  void _clearAction();

  // ── 对人的记录（Sherlock）──────────────────────────────

  int _personNum(Object? v) => v is num ? v.toInt() : 0;

  /// 读账本 + 依赖状态。失败不清空已读到的数据，只把错误留在 _personErr 上。
  Future<void> _loadPersonRecords({bool silent = false}) async {
    if (!silent) setState(() => _personLoading = true);
    final r = await bridgePersonRecords();
    if (!mounted) return;
    setState(() {
      if (r != null && r['ok'] != false) {
        _person = r;
        _personErr = '';
        // 站点白名单回填输入框（主人正在打字时不覆盖——保存后要看归一化结果，那也要等他不在焦点上）。
        if (!_personSitesFocus.hasFocus) {
          final sk = r['sherlock'] is Map
              ? Map<String, dynamic>.from(r['sherlock'] as Map)
              : const <String, dynamic>{};
          _personSitesCtl.text =
              ((sk['sites'] as List?) ?? const []).join(', ');
        }
      } else {
        _personErr = r == null
            ? '没连上主程序（本地预览没有桥）'
            : (r['error'] ?? '读取失败').toString();
      }
      _personLoading = false;
    });
  }

  /// 开关：写配置 → 用返回的配置回读校验 → 再拉一次状态确认。
  /// 校验不过就报失败（本页铁律：不许假成功）。
  Future<void> _toggleSherlock(bool value) async {
    if (_personBusy) return;
    setState(() => _personBusy = true);
    try {
      final r = await bridgeConfigSave({'sherlock': {'enabled': value}});
      if (!mounted) return;
      final cfg = r != null && r['config'] is Map ? (r['config'] as Map) : null;
      final saved = r != null &&
          r['ok'] == true &&
          cfg != null &&
          cfg['sherlock'] is Map &&
          ((cfg['sherlock'] as Map)['enabled'] == value);
      if (!saved) {
        final err = r == null
            ? '没连上主程序（本地预览没有桥）'
            : (r['error'] ?? '未知错误').toString();
        _setAction('开关保存失败：' + err,
            err: true, retry: () => _toggleSherlock(value));
        return;
      }
      await _loadPersonRecords(silent: true);
      if (!mounted) return;
      _setAction(value
          ? '对人的记录已打开（回读校验通过）'
          : '对人的记录已关闭（回读校验通过）');
    } catch (e) {
      _setAction('开关保存失败：' + e.toString(),
          err: true, retry: () => _toggleSherlock(value));
    } finally {
      if (mounted) setState(() => _personBusy = false);
    }
  }

  /// 写 sherlock 配置的一小块（超时 / 站点白名单），写完**回读校验**。
  /// 校验方式是重新拉一次 person-records——它带出归一化后的配置，
  /// 逐键比对：后端会去重、截到 40 个、夹紧数值，客户端送的原始值不一定等于存下来的值。
  Future<void> _saveSherlockCfg(Map<String, Object?> patch, String okMsg) async {
    if (_personBusy) return;
    setState(() => _personBusy = true);
    try {
      final r = await bridgeConfigSave({'sherlock': patch});
      if (!mounted) return;
      if (r == null || r['ok'] != true) {
        final err = r == null
            ? '没连上主程序（本地预览没有桥）'
            : (r['error'] ?? '未知错误').toString();
        _setAction('保存失败：' + err,
            err: true, retry: () => _saveSherlockCfg(patch, okMsg));
        return;
      }
      await _loadPersonRecords(silent: true);
      if (!mounted) return;
      final sk = _person != null && _person!['sherlock'] is Map
          ? Map<String, dynamic>.from(_person!['sherlock'] as Map)
          : const <String, dynamic>{};
      final bad = <String>[];
      for (final e in patch.entries) {
        // 数组逐元素比内容。
        // ★ 不能写成 `listA != listB` —— Dart 的 List 比较是**按引用**的，
        //   两个内容相同的不同实例永远不等，会恒判「对不上」（2026-11-24 真机误报过一次）。
        //   拼成字符串再比，才是在比内容。
        if (e.value is List) {
          final got = ((sk[e.key] as List?) ?? const [])
              .map((x) => x.toString())
              .join('\u0000');
          final want =
              (e.value as List).map((x) => x.toString()).join('\u0000');
          if (got != want) bad.add(e.key);
        } else if (sk[e.key]?.toString() != e.value.toString()) {
          bad.add(e.key);
        }
      }
      if (bad.isEmpty) {
        _setAction(okMsg + '（回读校验通过）');
      } else {
        _setAction('保存后回读对不上：' + bad.join('、') + '——配置可能没写进去',
            err: true, retry: () => _saveSherlockCfg(patch, okMsg));
      }
    } catch (e) {
      _setAction('保存失败：' + e.toString(),
          err: true, retry: () => _saveSherlockCfg(patch, okMsg));
    } finally {
      if (mounted) setState(() => _personBusy = false);
    }
  }

  /// 站点白名单解析：逗号 / 顿号 / 空白都算分隔，去空、去重、截 40
  /// （与后端 normalizeConfig 同一套规则，免得回读老是对不上）。
  List<String> _parseSites(String raw) {
    final out = <String>[];
    final seen = <String>{};
    for (final part in raw.split(RegExp(r'[,，、\s]+'))) {
      final s = part.trim();
      if (s.isEmpty || !seen.add(s)) continue;
      out.add(s);
      if (out.length >= 40) break;
    }
    return out;
  }

  Future<void> _saveSherlockSites() async {
    final sites = _parseSites(_personSitesCtl.text);
    await _saveSherlockCfg(
        {'sites': sites}, '站点白名单已保存（${sites.length} 个站）');
  }

  Future<void> _saveSherlockTimeout(num seconds) async {
    final v = seconds.round().clamp(5, 120);
    await _saveSherlockCfg({'timeoutSec': v}, '单站超时已改为 $v 秒');
  }

  /// 查询：校验用户名形状（与后端同一把尺），跑完刷新账本。
  /// 后端有串行闸，第二个查询会被拒 —— 所以查询中按钮全禁。
  Future<void> _queryPerson() async {
    if (_personBusy) return;
    final enabled = _person != null &&
        _person!['sherlock'] is Map &&
        ((_person!['sherlock'] as Map)['enabled'] == true);
    if (!enabled) {
      _setAction('对人的记录还没打开。先在上面把开关打开（默认关）。', err: true);
      return;
    }
    final username = _personCtl.text.trim();
    if (username.isEmpty) {
      _setAction('先填一个要查的用户名', err: true);
      return;
    }
    if (!RegExp(r'^[A-Za-z0-9._-]{1,64}$').hasMatch(username)) {
      _setAction('用户名只能用字母、数字、下划线、点、短横线，最长 64 位',
          err: true);
      return;
    }
    setState(() {
      _personBusy = true;
      _personErr = '';
    });
    _setAction('正在查 ' + username + '…（一次只查一个，跑完才发下一个）');
    final r =
        await bridgePersonRecordsPost({'action': 'query', 'username': username});
    if (!mounted) return;
    setState(() => _personBusy = false);
    if (r != null && r['ok'] == true) {
      _clearAction();
      _personCtl.clear();
      await _loadPersonRecords(silent: true);
    } else {
      final err =
          r == null ? '没连上主程序' : (r['error'] ?? '未知错误').toString();
      _setAction('查询失败：' + err, err: true, retry: _queryPerson);
    }
  }

  /// 删除：先问一句（账本删除是墓碑，不当成能随便点的按钮）。
  Future<void> _removePerson(Map<String, dynamic> item) async {
    final id = (item['id'] ?? '').toString();
    if (id.isEmpty || _personBusy) return;
    final subject = (item['subject'] ?? '').toString();
    final yes = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('删除这条记录'),
        content: Text('把「' + subject + '」从账本里删掉？会留一条删除标记，这条就不再显示了。',
            style: const TextStyle(fontSize: WhaleTokens.fsLabel, height: 1.6)),
        actions: [
          TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              child: const Text('取消')),
          TextButton(
              onPressed: () => Navigator.pop(ctx, true),
              child: const Text('删除')),
        ],
      ),
    );
    if (yes != true || !mounted) return;
    setState(() => _personBusy = true);
    final r = await bridgePersonRecordsPost({'action': 'remove', 'id': id});
    if (!mounted) return;
    setState(() => _personBusy = false);
    if (r != null && r['ok'] == true) {
      _clearAction();
      await _loadPersonRecords(silent: true);
    } else {
      final err =
          r == null ? '没连上主程序' : (r['error'] ?? '未知错误').toString();
      _setAction('删除失败：' + err, err: true);
    }
  }

  String _personDay(Map<String, dynamic> item) {
    final raw = (item['checkedAt'] ?? item['at'] ?? '').toString();
    final t = DateTime.tryParse(raw)?.toLocal();
    if (t == null) return '';
    return t.month.toString().padLeft(2, '0') +
        '-' +
        t.day.toString().padLeft(2, '0') +
        ' ' +
        t.hour.toString().padLeft(2, '0') +
        ':' +
        t.minute.toString().padLeft(2, '0');
  }

  /// 四态计数 chip。已占用上绿、未知给亮一档（它是「没测出来」，要看得见），
  /// 其余灰 —— 颜色只是辅助，区分靠标签本身（已占用 / 未占用 / 未知 / 格式不符）。
  Widget _personCountChip(String label, int n, Color color) => Container(
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
        decoration: BoxDecoration(
          borderRadius: BorderRadius.circular(WhaleTokens.rSm),
          border: Border.all(color: _line),
        ),
        child: Text(label + ' ' + n.toString(),
            style: TextStyle(fontSize: WhaleTokens.fsBody, color: color)),
      );

}
