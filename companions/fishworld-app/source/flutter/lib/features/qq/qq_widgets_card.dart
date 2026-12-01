part of 'fish_qq.dart';

// 从 fish_qq.dart 析出（第 6 段 #20②）：QQ 卡片里的小件。
//
// ★ 2026-11-29 平台页重排：`_QqHeader`（整块「协议端/登录/今日收发/心跳」的大头）
//   随「KPI 行」上线一起删掉了 —— 同样的信息现在由 4 张 FishKpiCard 表达，
//   留着头就成了两套并列的现场读数。删掉的 163 行在 git 历史里。

class _QqAvatar extends StatelessWidget {
  final String userId;
  final String initial;
  const _QqAvatar({required this.userId, required this.initial});

  @override
  Widget build(BuildContext context) {
    // 三级降级：真实头像 → 首字圆形 → 人形图标；全程安静，不弹提示、不裂图。
    if (userId.isEmpty) return _fallbackIcon();
    return ClipOval(
      child: Image.network(
        'https://q1.qlogo.cn/g?b=qq&nk=' + userId + '&s=100',
        width: 42,
        height: 42,
        fit: BoxFit.cover,
        gaplessPlayback: true,
        // Web 上 CanvasKit 走 fetch，QQ CDN 没有 CORS 头 → 内建 <img> 兜底，桌面端不受影响。
        webHtmlElementStrategy: WebHtmlElementStrategy.fallback,
        errorBuilder: (_, __, ___) => _fallbackInitial(),
      ),
    );
  }

  Widget _fallbackInitial() {
    if (initial.isEmpty) return _fallbackIcon();
    return Container(
      width: 42,
      height: 42,
      alignment: Alignment.center,
      decoration: BoxDecoration(
        color: _card,
        shape: BoxShape.circle,
        border: Border.all(color: _text.withValues(alpha: 0.10)),
      ),
      child: Text(initial,
          style: TextStyle(
              fontSize: WhaleTokens.fsTitle, fontWeight: FontWeight.w600, color: _text)),
    );
  }

  Widget _fallbackIcon() => Container(
        width: 42,
        height: 42,
        alignment: Alignment.center,
        decoration: BoxDecoration(
          color: _card,
          shape: BoxShape.circle,
          border: Border.all(color: _text.withValues(alpha: 0.10)),
        ),
        child: Icon(Icons.person_outline, size: WhaleTokens.iconLg, color: _muted),
      );
}

/// 一个显式的入口按钮：点/键盘都到「鱼的设定 → 主人绑定卡」。
/// 用 TextButton 而不是「正文里的蓝字」——可聚焦、有焦点框、有 hover，摸得到。
Widget _goBindOwnerButton() => Builder(
      builder: (ctx) {
        final scheme = Theme.of(ctx).colorScheme;
        void go() => FishNav.focus(NavRoute.profile, 'pf-owner', field: 'pf-owner-qq');
        return Tooltip(
          message: '去「鱼的设定」绑主人会话',
          child: TextButton.icon(
            onPressed: go,
            icon: Icon(Icons.arrow_forward, size: WhaleTokens.iconSm, color: scheme.primary),
            label: Text('去绑主人会话',
                style: TextStyle(fontSize: WhaleTokens.fsSmall, color: scheme.primary)),
            style: TextButton.styleFrom(
              minimumSize: const Size(0, 26),
              padding: const EdgeInsets.symmetric(horizontal: 6),
              visualDensity: VisualDensity.compact,
              tapTargetSize: MaterialTapTargetSize.shrinkWrap,
            ),
          ),
        );
      },
    );

/// 今日动态的柱状条。
///
/// ★ 2026-11-29：标题行交给外层 `FishSection(title: '今日动态')`，这里只画副行 + 柱子
///   —— 否则同一屏出现两个「今日动态」。
class _TodaySpark extends StatelessWidget {
  final List<int> hours;
  final int total;
  const _TodaySpark({required this.hours, required this.total});
  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final peak = hours.isEmpty ? 0 : hours.reduce((a, b) => a > b ? a : b);
    return Align(
      alignment: Alignment.centerLeft,
      child: SizedBox(
        width: 760,
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(total == 0 ? '今天还没收发' : total.toString() + ' 条 · 按小时',
              style: TextStyle(fontSize: WhaleTokens.fsSmall, color: _muted)),
          const SizedBox(height: 8),
          if (total == 0)
            Container(height: 2, color: scheme.onSurface.withValues(alpha: .12))
          else
            SizedBox(
              height: 30,
              child: Row(crossAxisAlignment: CrossAxisAlignment.end, children: [
                for (var i = 0; i < (hours.length >= 24 ? 24 : hours.length); i++)
                  Expanded(
                    child: Padding(
                      padding: const EdgeInsets.symmetric(horizontal: 1.5),
                      child: Container(
                        height: 3 + (peak == 0 ? 0 : (hours[i] / peak) * 24),
                        decoration: BoxDecoration(
                          color: hours[i] == 0
                              ? scheme.onSurface.withValues(alpha: .10)
                              : scheme.primary.withValues(alpha: .55),
                          borderRadius: BorderRadius.circular(WhaleTokens.rSm),
                        ),
                      ),
                    ),
                  ),
              ]),
            ),
        ]),
      ),
    );
  }
}

class _CapGroup extends StatelessWidget {
  final String title;
  final List<FishField> fields;
  final Widget Function(FishField) buildRow;
  final List<Widget> extra;
  const _CapGroup(
      {required this.title,
      required this.fields,
      required this.buildRow,
      this.extra = const []});
  @override
  Widget build(BuildContext context) {
    // ★ 2026-11-30 主人反馈「鱼与世界没有浮起效果」：原来手写 Container，没有 hover。
    //   ★ 但只有**带操作按钮**的组才该浮（`extra` 非空 = 调用方塞了测试连接/保存等）；
    //     纯读数组（extra 空）保持不浮，符合「浮了要有反应」的口径。
    final body = Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Text(title,
          style: TextStyle(
              fontSize: WhaleTokens.fsBody, fontWeight: FontWeight.w600, color: _text)),
      const SizedBox(height: 8),
      for (final f in fields) buildRow(f),
      ...extra,
    ]);
    if (extra.isEmpty) {
      return Container(
        padding: const EdgeInsets.fromLTRB(14, 12, 14, 6),
        decoration: BoxDecoration(
            color: _card,
            borderRadius: BorderRadius.circular(WhaleTokens.rSm),
            border: Border.all(color: _line)),
        child: body,
      );
    }
    // 有操作：装饰还是原来那套（_card/_line/rSm），位移与阴影走统一 token，不另写状态机。
    return AppCard(
      bare: true,
      padding: const EdgeInsets.fromLTRB(14, 12, 14, 6),
      margin: EdgeInsets.zero,
      decorationBuilder: (ctx, hovered) => BoxDecoration(
        color: _card,
        borderRadius: BorderRadius.circular(WhaleTokens.rSm),
        border: Border.all(color: hovered ? _line.withValues(alpha: .60) : _line),
        boxShadow: hovered ? WhaleTokens.hoverShadow : const <BoxShadow>[],
      ),
      child: body,
    );
  }
}
