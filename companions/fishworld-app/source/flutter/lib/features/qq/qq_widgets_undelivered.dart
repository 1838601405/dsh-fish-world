part of 'fish_qq.dart';

// 从 fish_qq.dart 析出（第 6 段 #20②）：未送达卡


// ⭐ 2026-11-20（主人要求 A）：桥超窗未投的消息卡。
//
// 为什么单独一张卡而不是塞进状态卡里：
//   这是「主人以为没回」的根因，性质比普通状态行重 —— 它需要**动作**（补投），
//   而状态卡是只读的。混在一起会让补投按钮看着像个开关。
class _UndeliveredCard extends StatelessWidget {
  final Map<String, dynamic> data;
  final bool busy;
  final Future<void> Function(String? id) onRedeliver;
  const _UndeliveredCard({
    required this.data,
    required this.busy,
    required this.onRedeliver,
  });

  List<Map<String, dynamic>> get _items {
    final raw = data['items'];
    if (raw is! List) return const [];
    return raw.whereType<Map>().map((x) => Map<String, dynamic>.from(x)).toList();
  }

  static String _ago(int ageSec) {
    if (ageSec <= 0) return '';
    if (ageSec < 60) return ageSec.toString() + ' 秒前';
    if (ageSec < 3600) return (ageSec ~/ 60).toString() + ' 分钟前';
    if (ageSec < 86400) return (ageSec ~/ 3600).toString() + ' 小时前';
    return (ageSec ~/ 86400).toString() + ' 天前';
  }

  @override
  Widget build(BuildContext context) {
    final items = _items;
    final count = (data['count'] is int) ? data['count'] as int : items.length;
    final exempt = data['exemptMinutes'];
    return Container(
      padding: const EdgeInsets.fromLTRB(14, 12, 14, 12),
      decoration: BoxDecoration(
        color: _card,
        borderRadius: BorderRadius.circular(WhaleTokens.rSm),
        border: Border.all(color: _line),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(children: [
            Icon(Icons.schedule, size: WhaleTokens.iconMd, color: _muted),
            const SizedBox(width: 7),
            Expanded(
              child: Text(
                count.toString() + ' 条消息没投出去',
                style: TextStyle(
                    fontSize: WhaleTokens.fsLabel,
                    fontWeight: FontWeight.w600,
                    color: _text),
              ),
            ),
            if (busy)
              SizedBox(
                width: 13,
                height: 13,
                child:
                    CircularProgressIndicator(strokeWidth: 1.6, color: _muted),
              ),
          ]),
          const SizedBox(height: 6),
          Text(
            '这些是你在她不在线时发的，超过补投窗口就停在这儿了（不会自动回）。'
            '要让她回应就点下面的补投。',
            style: TextStyle(fontSize: WhaleTokens.fsSmall, height: 1.45, color: _muted),
          ),
          if (exempt is int && exempt > 0) ...[
            const SizedBox(height: 4),
            Text(
              '重启后 ' + exempt.toString() + ' 分钟内的消息会自动补投，不会落到这里。',
              style: TextStyle(fontSize: WhaleTokens.fsSmall, color: _muted),
            ),
          ],
          const SizedBox(height: 10),
          for (final it in items.take(5))
            Padding(
              padding: const EdgeInsets.only(bottom: 7),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  SizedBox(
                    width: 64,
                    child: Text(
                      _ago((it['ageSec'] is int) ? it['ageSec'] as int : 0),
                      style: TextStyle(fontSize: WhaleTokens.fsSmall, color: _muted),
                    ),
                  ),
                  Expanded(
                    child: Text(
                      ((it['text'] ?? '') as String).isEmpty
                          ? '（没有文字）'
                          : (it['text'] as String),
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(fontSize: WhaleTokens.fsBody, height: 1.4, color: _text),
                    ),
                  ),
                  const SizedBox(width: 8),
                  TextButton(
                    style: TextButton.styleFrom(
                      minimumSize: const Size(0, 26),
                      padding: const EdgeInsets.symmetric(horizontal: 8),
                      tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                    ),
                    onPressed: busy
                        ? null
                        : () => onRedeliver((it['id'] ?? '').toString()),
                    child: const Text('补投', style: TextStyle(fontSize: WhaleTokens.fsSmall)),
                  ),
                ],
              ),
            ),
          if (items.length > 5)
            Padding(
              padding: const EdgeInsets.only(bottom: 6),
              child: Text(
                '还有 ' + (items.length - 5).toString() + ' 条…',
                style: TextStyle(fontSize: WhaleTokens.fsSmall, color: _muted),
              ),
            ),
          const SizedBox(height: 4),
          Align(
            alignment: Alignment.centerRight,
            child: TextButton.icon(
              style: TextButton.styleFrom(
                minimumSize: const Size(0, 30),
                padding: const EdgeInsets.symmetric(horizontal: 10),
                tapTargetSize: MaterialTapTargetSize.shrinkWrap,
              ),
              onPressed: busy ? null : () => onRedeliver(null),
              icon: const Icon(Icons.replay, size: WhaleTokens.iconSm),
              label: const Text('全部补投', style: TextStyle(fontSize: WhaleTokens.fsBody)),
            ),
          ),
        ],
      ),
    );
  }
}
