part of 'fish_qq.dart';

// 从 fish_qq.dart 析出（第 6 段 #20②）：B站卡片


class _BiliAccount extends StatelessWidget {
  final String name;
  final String mid;
  final String ownerName;
  final String ownerMid;
  const _BiliAccount(
      {required this.name,
      required this.mid,
      required this.ownerName,
      required this.ownerMid});

  @override
  Widget build(BuildContext context) {
    final has = mid.isNotEmpty || name.isNotEmpty;
    final display = name.isNotEmpty ? name : (mid.isNotEmpty ? mid : '未登录');
    final owner = ownerName.isNotEmpty ? ownerName : ownerMid;
    return Row(children: [
      Container(
        width: 42,
        height: 42,
        alignment: Alignment.center,
        decoration: BoxDecoration(
          color: _card,
          shape: BoxShape.circle,
          border: Border.all(color: _text.withValues(alpha: 0.10)),
        ),
        child: has
            ? Text(display.substring(0, 1),
                style: TextStyle(
                    fontSize: WhaleTokens.fsTitle, fontWeight: FontWeight.w600, color: _text))
            : Icon(Icons.person_outline, size: WhaleTokens.iconLg, color: _muted),
      ),
      const SizedBox(width: 12),
      Expanded(
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(display,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(
                  fontSize: WhaleTokens.fsSub, fontWeight: FontWeight.w600, color: _text)),
          const SizedBox(height: 3),
          Text(
            has ? 'UID ' + mid : '还没有读到 B站登录信息',
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: TextStyle(fontSize: WhaleTokens.fsBody, color: _text.withValues(alpha: 0.4)),
          ),
          if (owner.isNotEmpty)
            Padding(
              padding: const EdgeInsets.only(top: 3),
              child: Text(
                  '主人 ' +
                      owner +
                      (ownerMid.isNotEmpty ? ' · UID ' + ownerMid : ''),
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                      fontSize: WhaleTokens.fsSmall, color: _text.withValues(alpha: 0.3))),
            ),
        ]),
      ),
      Container(
        padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 4),
        decoration: BoxDecoration(
          color: has
              ? _positive.withValues(alpha: 0.12)
              : _text.withValues(alpha: 0.05),
          borderRadius: BorderRadius.circular(WhaleTokens.rPill),
          border: Border.all(
              color: has
                  ? _positive.withValues(alpha: 0.30)
                  : _text.withValues(alpha: 0.10)),
        ),
        child: Text(has ? '已登录' : '未登录',
            style: TextStyle(fontSize: WhaleTokens.fsSmall, color: has ? _positive : _muted)),
      ),
    ]);
  }
}


class _PropertyRow extends StatelessWidget {
  final String label;
  final String value;
  /// 可选：值用别的颜色（心跳停了之类的异常态）。
  final Color? valueColor;
  const _PropertyRow({required this.label, required this.value, this.valueColor});
  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.only(bottom: 16),
        child: Row(children: [
          SizedBox(
              width: 120,
              child:
                  Text(label, style: TextStyle(fontSize: WhaleTokens.fsBody, color: _muted))),
          Expanded(
              child: Text(value,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(fontSize: WhaleTokens.fsLabel, color: valueColor ?? _text))),
        ]),
      );
}
