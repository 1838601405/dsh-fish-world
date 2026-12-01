part of 'fish_qq.dart';

// 「对人的记录」（Sherlock）· 独立面板。
//
// ★ 2026-11-28 工单【二、三】：这一项跟平台无关，是关系数据，
//   从「鱼与世界」页的 tab 行里挪出来，放到「鱼的记忆」页做独立页签。
//   逻辑与 UI 仍复用本库原有的两个 mixin（QqPersonRulesPart / QqPersonUiPart），
//   这里只补一个自带的 State：不再依赖 FishPlatformsPage，锚点 id 保留
//   'person.records'（setup/深链定位用）。

class FishPersonRecords extends StatefulWidget {
  const FishPersonRecords({super.key});

  @override
  State<FishPersonRecords> createState() => _FishPersonRecordsState();
}

class _FishPersonRecordsState extends State<FishPersonRecords>
    with QqPersonRulesPart<FishPersonRecords>, QqPersonUiPart<FishPersonRecords> {
  // ── mixin 需要的 State 字段 ──
  Map<String, dynamic>? _person;
  bool _personLoading = false;
  bool _personBusy = false;
  String _personErr = '';
  final _personCtl = TextEditingController();
  final _personSitesCtl = TextEditingController();
  final _personSitesFocus = FocusNode();

  // ── 动作反馈（原来在 FishPlatformsPage 上，这里自带一套）──
  String _actionMsg = '';
  bool _actionErr = false;
  bool _actionBusy = false;
  VoidCallback? _retryAction;

  @override
  void initState() {
    super.initState();
    _loadPersonRecords();
  }

  @override
  void dispose() {
    _personCtl.dispose();
    _personSitesCtl.dispose();
    _personSitesFocus.dispose();
    super.dispose();
  }

  void _setAction(String msg, {bool err = false, VoidCallback? retry}) {
    _actionBusy = msg.endsWith('…');
    if (!mounted) return;
    setState(() {
      _actionMsg = msg;
      _actionErr = err;
      _retryAction = retry;
    });
  }

  void _clearAction() {
    if (!mounted) return;
    setState(() {
      _actionMsg = '';
      _actionErr = false;
      _retryAction = null;
    });
  }

  @override
  Widget build(BuildContext context) {
    // 复用本库的卡片/开关件，它们读文件级调色板 —— 这里先把调色板铺上。
    _applyPalette(Theme.of(context).colorScheme);
    return SingleChildScrollView(
      padding: const EdgeInsets.fromLTRB(
          WhaleTokens.gap, WhaleTokens.gap, WhaleTokens.gap, 104),
      child: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 1100),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              if (_actionMsg.isNotEmpty)
                Padding(
                  padding: const EdgeInsets.only(bottom: 12),
                  child: FishStatusAction(
                    status: _actionBusy
                        ? FishStatusKind.busy
                        : (_actionErr
                            ? FishStatusKind.error
                            : FishStatusKind.ok),
                    message: _actionMsg,
                    action: FishAction(
                      label: _retryAction != null ? '重试' : '刷新',
                      kind: FishActionKind.retry,
                      handler: _retryAction ?? () => _loadPersonRecords(),
                    ),
                  ),
                ),
              FishAnchor(anchor: 'person.records', child: _personRecordsCard()),
            ],
          ),
        ),
      ),
    );
  }
}
