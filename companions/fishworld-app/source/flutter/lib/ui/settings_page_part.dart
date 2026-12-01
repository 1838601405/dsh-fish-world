part of 'pages.dart';

// 从 pages.dart 析出（第 6 段 #21，2026-11-27）：设置页（主题 / 模型 API / 协议端）。
// 纯机械搬运 —— 只动位置，不改逻辑。
// 用 part 不用 import：依赖本文件的私有件 _Panel / _RowTile，import 跨文件看不见。

// ---------------- 设置 ----------------
class SettingsBody extends StatefulWidget {
  const SettingsBody({super.key});

  @override
  State<SettingsBody> createState() => _SettingsBodyState();
}

class _SettingsBodyState extends State<SettingsBody> {
  final _base = TextEditingController();
  final _model = TextEditingController();
  final _key = TextEditingController();
  bool _busy = false;
  bool _hasKey = false;
  /// 「重新显示首次引导」点过之后给一句确认（不然点了像没反应）。
  bool _guideRestored = false;
  String _msg = '';
  bool _msgErr = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final r = await loadModelConfig();
    if (!mounted || r == null) return;
    setState(() {
      _base.text = (r['baseUrl'] ?? '').toString();
      _model.text = (r['model'] ?? '').toString();
      _hasKey = r['hasKey'] == true;
      UiStore.set('model.draft.baseUrl', _base.text);
      UiStore.set('model.draft.model', _model.text);
    });
  }

  Future<void> _save() async {
    if (_busy) return;
    // 前端先拦一道：缺哪项说哪项，不许静默存空。
    final b = _base.text.trim();
    final m = _model.text.trim();
    final k = _key.text.trim();
    if (b.isEmpty) { setState(() { _msg = '还没填 API 地址'; _msgErr = true; }); return; }
    if (m.isEmpty) { setState(() { _msg = '还没填模型名（常用 deepseek-chat）'; _msgErr = true; }); return; }
    if (k.isEmpty && !_hasKey) { setState(() { _msg = '还没填 API Key'; _msgErr = true; }); return; }
    setState(() {
      _busy = true;
      _msg = '保存中…';
      _msgErr = false;
    });
    final r = await saveModelConfig(
      baseUrl: _base.text,
      model: _model.text,
      apiKey: _key.text,
    );
    if (!mounted) return;
    setState(() {
      _busy = false;
      if (r != null && r['ok'] == true) {
        _hasKey = r['hasKey'] == true || _hasKey;
        _key.clear();
        _msg = '已保存；聊天会用这份 API';
        _msgErr = false;
        UiStore.set('model.draft.baseUrl', _base.text.trim());
        UiStore.set('model.draft.model', _model.text.trim());
      } else {
        _msg = '没存成：${r?['error'] ?? '没连上主程序'}';
        _msgErr = true;
      }
    });
  }

  @override
  void dispose() {
    _base.dispose();
    _model.dispose();
    _key.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final ctrl = ThemeScope.of(context);
    final scheme = Theme.of(context).colorScheme;
    Widget apiField(TextEditingController controller, String label, String hint,
        {bool obscure = false, void Function(String)? onChanged}) {
      return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(label,
            style: TextStyle(
                fontSize: WhaleTokens.fsSmall,
                color: scheme.onSurfaceVariant)),
        const SizedBox(height: 4),
        Container(
          height: 44,
          decoration: BoxDecoration(
            color: scheme.surfaceContainerHighest.withValues(alpha: 0.45),
            border: Border.all(color: scheme.outline),
            borderRadius: BorderRadius.circular(WhaleTokens.rSm),
          ),
          padding: const EdgeInsets.symmetric(horizontal: 10),
          alignment: Alignment.centerLeft,
          child: TextField(
            controller: controller,
            obscureText: obscure,
            onChanged: onChanged,
            style: TextStyle(fontSize: WhaleTokens.fsSmall, color: scheme.onSurface),
            decoration: InputDecoration.collapsed(
              hintText: hint,
              hintStyle: TextStyle(
                  fontSize: WhaleTokens.fsSmall,
                  color: scheme.onSurfaceVariant.withValues(alpha: 0.7)),
            ),
          ),
        ),
      ]);
    }

    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        FishAnchor(anchor: 'settings.model', child: _Panel(title: '模型 API', subtitle: '填自己的 OpenAI 兼容接口', children: [
          apiField(_base, 'API 地址', 'https://api.example.com/v1', onChanged: (v) => UiStore.set('model.draft.baseUrl', v)),
          const SizedBox(height: 8),
          apiField(_model, '模型名', 'deepseek-chat', onChanged: (v) => UiStore.set('model.draft.model', v)),
          const SizedBox(height: 8),
          apiField(_key, 'API Key', _hasKey ? '已保存；留空 = 不改' : '填入你的 key', obscure: true, onChanged: (v) => UiStore.set('model.draft.key', v)),
          const SizedBox(height: 10),
          Row(children: [
            FilledButton(
              onPressed: _busy ? null : _save,
              child: Text(_busy ? '保存中…' : '保存模型 API'),
            ),
            const SizedBox(width: 10),
            Expanded(child: Text(_msg, style: TextStyle(fontSize: WhaleTokens.fsSmall, color: _msgErr ? scheme.error : scheme.onSurfaceVariant))),
            if (_msg.contains('模型名')) TextButton(onPressed: _busy ? null : () { _model.text = 'deepseek-chat'; UiStore.set('model.draft.model', 'deepseek-chat'); _save(); }, child: const Text('用默认 deepseek-chat')),
          ]),
          const SizedBox(height: 6),
          Text('只支持 OpenAI 兼容的 /chat/completions；key 存在本机 0600 文件，不回显。',
              style: TextStyle(fontSize: WhaleTokens.fsCaption, color: scheme.onSurfaceVariant)),
        ])),
        const ProtocolWizard(),
        _Panel(title: '外观', subtitle: '即时生效', children: [
          SegmentedButton<ThemeMode>(
            segments: const [
              ButtonSegment(
                  value: ThemeMode.light,
                  label: Text('浅色'),
                  icon: Icon(Icons.light_mode_outlined, size: WhaleTokens.iconMd)),
              ButtonSegment(
                  value: ThemeMode.dark,
                  label: Text('深色'),
                  icon: Icon(Icons.dark_mode_outlined, size: WhaleTokens.iconMd)),
              ButtonSegment(
                  value: ThemeMode.system,
                  label: Text('跟随'),
                  icon: Icon(Icons.brightness_auto_outlined, size: WhaleTokens.iconMd)),
            ],
            selected: {ctrl.mode},
            showSelectedIcon: false,
            style: SegmentedButton.styleFrom(
              textStyle: const TextStyle(fontSize: WhaleTokens.fsLabel),
              selectedBackgroundColor: scheme.primary.withValues(alpha: 0.18),
              selectedForegroundColor: scheme.primary,
              foregroundColor: scheme.onSurfaceVariant,
              side: BorderSide(color: scheme.outlineVariant),
            ),
            onSelectionChanged: (s) {
              ctrl.setMode(s.first);
              sayFeedback(s.first == ThemeMode.light
                  ? '换成浅色啦'
                  : (s.first == ThemeMode.dark ? '换成深色啦' : '跟着系统走'));
            },
          ),
          const SizedBox(height: 10),
          Text('配色与字号来自蓝鲸娘本体 token（12px 正文 / 16px 标题 / 5·8·10·12 圆角）。',
              style: TextStyle(fontSize: WhaleTokens.fsSmall, color: scheme.onSurfaceVariant)),
        ]),
        // ★ 2026-11-28 平台页收口【A】：引导条能被「×」永久关掉，所以这里要留恢复入口。
        //   没有它，「彻底离开页面」和「后悔了找不回来」就二选一了。
        _Panel(title: '首次引导', subtitle: '平台页顶部那条「开始使用鱼的世界」', children: [
          Row(children: [
            Expanded(
              child: Text(
                _guideRestored
                    ? '已恢复：去「鱼与世界 → QQ → 接入」就能看到。'
                    : '步骤全做完它就不显示了；点过「×」之后也不再出现。想再看一遍点右边。',
                style: TextStyle(
                    fontSize: WhaleTokens.fsSmall,
                    color: _guideRestored ? scheme.primary : scheme.onSurfaceVariant),
              ),
            ),
            const SizedBox(width: 10),
            OutlinedButton(
              onPressed: () {
                // ★ P2：这两个键已改成落盘（local_store），恢复入口必须写同一份存储，
                //   否则「点过恢复却还关着」——同一个键两处写就会这样（P44）。
                // ★ L4：改走写穿（桌面本地 + 桥）；Web 只写桥，桥才是真值。
                uiStateWriteThrough(fishSetupHiddenKey, '0');
                uiStateWriteThrough(fishSetupCollapsedKey, '0');
                // ★ 2026-11-29 阶段二：保活之后平台页不会重建，得广播一声让它自己刷回来。
                UiStore.notifyChanged(fishSetupHiddenKey);
                UiStore.notifyChanged(fishSetupCollapsedKey);
                setState(() => _guideRestored = true);
              },
              child: const Text('重新显示首次引导'),
            ),
          ]),
        ]),
        // ★ 2026-11-29 UI 收口 C：这一卡原来是「两行 icon + 一句说明、零动作」。
        //   现在四个读数全来自 FishWorld（不写死）+ 刷新/跳页/复制三类动作，每个都有可见反馈。
        const _DataCard(),
      ],
    );
  }
}

// ---------------- 数据卡（2026-11-29 UI 收口 C）----------------
//
// 为什么单独做成 StatefulWidget：不许在页面 State 里放跨页面的状态（flutter/AGENTS §五.2），
// 而这张卡的「进行中 / 成功 / 失败」反馈只需要活在本卡里。
class _DataCard extends StatefulWidget {
  const _DataCard();

  @override
  State<_DataCard> createState() => _DataCardState();
}

class _DataCardState extends State<_DataCard> {
  bool _busy = false;
  String _msg = '';

  /// 快照条目数：**全部从 FishWorld.cached 现读、不写死**（判据要能追到 cached）。
  /// 覆盖：图库 / 请求 / 日记 / 成长 / 知识库 / 记忆条数 / 链接（收藏的另一半在 memory.links）。
  int get _items {
    final fw = FishWorld.cached;
    if (fw == null) return 0;
    return fw.gallery.items.length +
        fw.wishes.total +
        fw.diary.total +
        fw.growth.total +
        fw.memory.knowledgeEntries +
        fw.memory.memoriesTotal +
        fw.memory.links.total;
  }

  String get _filesLabel =>
      FishWorld.assetFiles == 0 ? '—' : FishWorld.assetFiles.toString() + ' 个';

  String get _bytesLabel {
    final b = FishWorld.assetBytes;
    if (b <= 0) return '走了桥，没读离线包';
    if (b < 1024) return b.toString() + ' B';
    if (b < 1024 * 1024) return (b / 1024).toStringAsFixed(0) + ' KB';
    return (b / 1024 / 1024).toStringAsFixed(1) + ' MB';
  }

  String _ago(DateTime at) {
    final d = DateTime.now().difference(at);
    if (d.inSeconds < 60) return d.inSeconds.toString() + ' 秒前';
    if (d.inMinutes < 60) return d.inMinutes.toString() + ' 分钟前';
    if (d.inHours < 24) return d.inHours.toString() + ' 小时前';
    return d.inDays.toString() + ' 天前';
  }

  Future<void> _refresh() async {
    setState(() {
      _busy = true;
      _msg = '正在从桥读取…';
    });
    try {
      await FishWorld.reload();
      if (!mounted) return;
      setState(() {
        _busy = false;
        _msg = '已更新：' + _items.toString() + ' 条，刷新时间已变';
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _busy = false;
        _msg = '刷新失败：' + e.toString();
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final at = FishWorld.refreshedAt;
    final bridgeOk = FishWorld.lastError.isEmpty;
    final failed = _msg.startsWith('刷新失败');
    return _Panel(title: '数据', subtitle: '本机快照', children: [
      // ★ 2026-11-30：这是**卡内**的 KPI 行 ⇒ nested（四张降成 inset、不浮），避免卡中卡
      FishKpiRow(nested: true, cards: [
        FishKpiCard(label: '快照条目', value: _items.toString(), sub: '图库·请求·日记·成长·知识库'),
        FishKpiCard(
            label: '上次刷新',
            value: at == null ? '—' : _ago(at),
            sub: bridgeOk ? '桥正常' : '桥不可用'),
        FishKpiCard(
            label: '数据源',
            value: bridgeOk ? '本机桥' : '离线快照',
            sub: bridgeOk ? '/dsh-fish-world' : '读不到实时数据'),
        FishKpiCard(label: '数据文件', value: _filesLabel, sub: _bytesLabel),
      ]),
      const SizedBox(height: 12),
      FishRowCard(
        icon: Icons.refresh,
        title: '刷新数据',
        desc: _busy ? '正在从桥读取…' : '从桥重新拉一份快照，数字与时间会立刻变',
        trailing: _busy
            ? const SizedBox(width: 14, height: 14, child: CircularProgressIndicator(strokeWidth: 2))
            : const Icon(Icons.chevron_right, size: 16),
        onTap: _busy ? null : _refresh,
      ),
      const FishRowDivider(),
      FishRowCard(
        icon: Icons.photo_library_outlined,
        title: '图库',
        desc: '快照里的 ' + (FishWorld.cached?.gallery.items.length ?? 0).toString() + ' 张图',
        trailing: const Icon(Icons.chevron_right, size: 16),
        onTap: () => FishNav.go(NavRoute.collections),
      ),
      const FishRowDivider(),
      FishRowCard(
        icon: Icons.psychology_outlined,
        title: '记忆',
        desc: '她记得的事',
        trailing: const Icon(Icons.chevron_right, size: 16),
        onTap: () => FishNav.go(NavRoute.memory),
      ),
      const FishRowDivider(),
      FishRowCard(
        icon: Icons.menu_book_outlined,
        title: '日记',
        desc: '她自己写的',
        trailing: const Icon(Icons.chevron_right, size: 16),
        onTap: () => FishNav.go(NavRoute.diary),
      ),
      if (_msg.isNotEmpty)
        Padding(
          padding: const EdgeInsets.only(top: 8),
          child: Text(_msg,
              style: TextStyle(
                  fontSize: WhaleTokens.fsSmall,
                  color: failed ? scheme.error : scheme.onSurfaceVariant)),
        ),
      const SizedBox(height: 10),
      Wrap(spacing: 8, runSpacing: 8, children: [
        OutlinedButton.icon(
          onPressed: () {
            const cmd = 'node tools/export_flutter_data.mjs';
            Clipboard.setData(const ClipboardData(text: cmd));
            setState(() => _msg = '已复制：' + cmd);
          },
          icon: const Icon(Icons.terminal, size: 14),
          label: const Text('复制导出命令'),
        ),
        OutlinedButton.icon(
          onPressed: () {
            const dir = r'D:\DSH-home\鱼的世界';
            Clipboard.setData(const ClipboardData(text: dir));
            setState(() => _msg = '已复制目录：' + dir);
          },
          icon: const Icon(Icons.folder_outlined, size: 14),
          label: const Text('复制数据目录'),
        ),
      ]),
      const SizedBox(height: 8),
      Text('数据由主程序生成，客户端不直接编辑；改内容去对应页面。',
          style: TextStyle(fontSize: WhaleTokens.fsSmall, color: scheme.onSurfaceVariant)),
      const SizedBox(height: 6),
      Text('后续：「重新导出」一键化要插件侧新接口，现在没有 —— ✗ 不放一个点了没反应的按钮。',
          style: TextStyle(fontSize: WhaleTokens.fsSmall, color: scheme.onSurfaceVariant)),
    ]);
  }
}

// ---------------- 笔记 ----------------
typedef NoteSaveFn = Future<Map<String, dynamic>?> Function({String? id, required String title, required String body, required String folder});
