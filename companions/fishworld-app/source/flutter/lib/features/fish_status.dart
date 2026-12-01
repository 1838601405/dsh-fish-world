import 'package:flutter/material.dart';

import '../data/fish_data.dart';
import '../theme/whale_tokens.dart';
import '../ui/fish_nav.dart';
import '../ui/sidebar.dart';
import 'fish_common.dart';
import 'ui_kit/ui_kit.dart';

// ignore_for_file: prefer_interpolation_to_compose_strings

/// 三列那一行（生理 / 心理 / 记得的事）的统一行高。
///
/// ★ 2026-11-28 工单【二、1】：三张卡**拉伸到同一高度**，用 Row +
///   `CrossAxisAlignment.stretch` 实现，**不用 IntrinsicHeight**
///   （每帧算两次布局，卡片多了会卡）。既然不量内容，行高就得在这给定：
///   250 是「四行指标 + 两行脚注」和「两条记得的事 + 展开按钮」都装得下的高度。
const double _trioHeight = 250;

class FishStatusPage extends StatefulWidget {
  const FishStatusPage({super.key});
  @override
  State<FishStatusPage> createState() => _FishStatusPageState();
}

class _FishStatusPageState extends State<FishStatusPage> {
  Future<FishSnapshot> _future = FishWorld.load();

  /// 「记得的事」是否展开全部条目。
  ///
  /// ★ 2026-11-28：这张卡并进三列那一行之后**高度是恒定的**（三张必须等高），
  ///   展开只放开条目的 2 行截断、多出来的在卡内滚动 —— 不再像以前那样
  ///   把整张卡从 300 撑到 520（那会把同一行另外两张也拉着变形）。
  bool _expanded = false;

  void _reload() {
    setState(() {
      _future = FishWorld.reload();
      _expanded = false;
    });
  }

  @override
  Widget build(BuildContext context) {
    return FishPageLayout(
      pageKey: 'status',
      future: _future,
      buildCards: _cards,
      buildLoading: _loadingCards,
      fluid: false,
    );
  }

  Widget _sk(BuildContext context, double h) => Container(
        height: h,
        decoration: BoxDecoration(color: Theme.of(context).colorScheme.outlineVariant.withValues(alpha: .22), borderRadius: BorderRadius.circular(WhaleTokens.rSm)),
      );

  List<Widget> _loadingCards(BuildContext context) => [
        FishCard(id: 'status-loading-hero', title: '鱼的状态', width: 1400, height: 280, interactive: false, child: _sk(context, 218)),
        FishCard(
          id: 'status-loading-mood',
          title: '她此刻的心情',
          width: 1400,
          height: 282,
          interactive: false,
          child: Column(children: [
            _sk(context, 34),
            const SizedBox(height: 10),
            Expanded(child: _sk(context, 200)),
          ]),
        ),
        // ★ 三列那一行：骨架也按三列摆（同一套 FishCardRow），加载完不会跳版。
        FishCardRow(
          id: 'status-loading-trio',
          height: _trioHeight,
          cards: [
            FishCard(id: 'status-loading-physio', title: '生理状态', height: _trioHeight, interactive: false, child: _sk(context, 200)),
            FishCard(id: 'status-loading-mind', title: '心理状态', height: _trioHeight, interactive: false, child: _sk(context, 200)),
            FishCard(id: 'status-loading-notes', title: '记得的事', height: _trioHeight, interactive: false, child: _sk(context, 200)),
          ],
        ),
        FishCard(id: 'status-loading-recent', title: '最近记录', width: 1400, height: 240, interactive: false, child: _sk(context, 190)),
      ];

  List<Widget> _cards(BuildContext context, FishSnapshot data) {
    if (!data.ok) {
      return [
        FishCard(
          id: 'status-empty',
          title: '鱼的状态',
          // ★ v2：宽度交给布局算（原 460）
          height: 150,
          interactive: false,
          child: Text('还没读到鱼的状态。确认桌面端在跑，或先导出快照。',
              style: TextStyle(fontSize: WhaleTokens.fsSub, color: Theme.of(context).colorScheme.onSurfaceVariant)),
        ),
      ];
    }
    final status = data.status;
    final stage = data.growth.stage;
    return [
      // ★ 2026-11-30 L1：离线入口（Flutter 侧）。快照带 offline.missed>0 才出现，
      //   正常情况不渲染 ⇒ 不影响既有布局与测试。
      if (data.offlineMissed > 0)
        FishCard(
          id: 'status-offline',
          title: '离线期间有 ${data.offlineMissed} 条未回',
          note: data.offlineAt.isEmpty ? null : data.offlineAt,
          width: 1400,
          height: 96,
          interactive: false,
          child: Text(
            '她上线时补看了一遍，没有逐条回。',
            style: TextStyle(fontSize: WhaleTokens.fsSmall, color: Theme.of(context).colorScheme.onSurfaceVariant),
          ),
        ),
      FishCard(
        id: 'status-hero',
        title: '鱼的状态',
        note: _dayLabel(status.day),
        width: 1400,
        // ★ 2026-11-21 修头像被裁：原来 height: 240，而头像 size: 230，
        //   卡片内还有上下 padding ⇒ 高度根本不够，头像上半截被裁掉，
        //   右边缘的圆角还切出一条细线。现在给足高度（头像 220 + padding + 余量）。
        // ★ 2026-11-28 全站排查 C 类**复查结论：保留**。_Hero 里有一个 `Spacer()`（:303），
        //   Spacer 必须有界高度，不能 auto —— 去掉这行会直接 layout 报错。
        height: 280,
        interactive: false,
        child: _Hero(data: data, stage: stage, onRefresh: _reload),
      ),
      if (data.mood.hasData)
        FishCard(
          id: 'status-mood',
          title: '她此刻的心情',
          note: data.mood.updatedAt > 0 ? _moodTime(data.mood.updatedAt) : '',
          width: 1400,
          // ★ 2026-11-28 全站排查 C 类**复查结论：保留**。_MoodBody 是
          //   SingleChildScrollView + 两处 Expanded，必须有界高度；大字号（1.5）下靠这个
          //   可滚视口兜住，不能被卡外裁掉（量测与理由见 _MoodBody 的注释）。
          height: 282,
          interactive: false,
          child: _MoodBody(mood: data.mood),
        ),
      // ★ 2026-11-28 状态页布局工单【一】：整页改成 1–3–1–1。
      //
      //   心情整行（曲线要宽度）→ 生理 / 心理 / 记得的事 三列并排等高 →
      //   鱼的想法整行（一句话要留白）→ 最近记录整行。
      //
      //   为什么这一行是关键：原来六张卡全宽、同权重、内部结构一模一样
      //   （标题 + 内容 + 底部一行脚注），眼睛从左到右再回左重复六次。
      //   生理和心理本来就同构（都是四行指标），并排才在视觉上成一对；
      //   整页也就有了这一次节奏变化。
      FishCardRow(
        id: 'status-trio',
        height: _trioHeight,
        cards: [
          FishCard(
            id: 'status-physio',
            title: '生理状态',
            note: '记录活跃度',
            // ★ v2：宽度交给布局算（原 300）；v5 起在三列那一行里，拉伸到行高。
            height: _trioHeight,
            interactive: false,
            child: _PhysioBody(status: status),
          ),
          FishCard(
            id: 'status-mind',
            title: '心理状态',
            note: '成长与记忆',
            // ★ v2：宽度交给布局算（原 300）；v5 起在三列那一行里，拉伸到行高。
            height: _trioHeight,
            interactive: false,
            child: _MindBody(data: data),
          ),
          FishCard(
            id: 'status-summary',
            // ★ 2026-11-28 工单【二、3】：这张卡里收的是「主人定的规矩 / 边界 /
            //   被纠正过的记录」，是**记得的事**，不是随手记的小事 ——
            //   所以名字跟着内容走（数据源那段正文自带的小标题也是「记得的事」）。
            title: '记得的事',
            note: _dayLabel(status.day),
            height: _trioHeight,
            interactive: false,
            child: _SummaryBody(status: status, expanded: _expanded, onToggle: () => setState(() => _expanded = !_expanded)),
          ),
        ],
      ),
      if (_thoughtOf(data) != null) _thoughtCard(context, data),
      FishCard(
        id: 'status-recent',
        title: '最近记录',
        note: status.history.length.toString() + ' 天',
        width: 1400,
        // ★ 2026-11-28 全站排查 C 类：原来 height: 240 是拍的。_RecentBody 是纯 Column
        //   （最多 5 行、每行 30 高，没有 Expanded / Spacer / 滚动）⇒ 高度交给内容算。
        interactive: false,
        child: _RecentBody(history: status.history),
      ),
    ];
  }
}

  _Thought? _thoughtOf(FishSnapshot data) {
    final insights = data.growth.items.where((g) => g.kind == 'insight' && g.status != 'retracted').toList()
      ..sort((a, b) => b.at.compareTo(a.at));
    if (insights.isNotEmpty) {
      final g = insights.first;
      return _Thought(text: g.text, source: '成长 · ' + _shortAt(g.at), target: g.id, route: NavRoute.growth);
    }
    final diaries = data.diary.items.where((d) => d.status != 'pending' && d.text.trim().isNotEmpty).toList()
      ..sort((a, b) => b.at.compareTo(a.at));
    if (diaries.isNotEmpty) {
      final d = diaries.first;
      final firstLine = d.text.trim().split(RegExp(r'[。！？\n]')).first.trim();
      return _Thought(text: firstLine.isEmpty ? d.text.trim() : firstLine, source: '日记 · ' + (d.date.isEmpty ? _shortAt(d.at) : d.date.substring(5)), target: d.date.isEmpty ? d.at.substring(0, 10) : d.date, route: NavRoute.diary);
    }
    final wishes = data.wishes.items.where((w) => w.status == 'pending').toList()..sort((a, b) => b.at.compareTo(a.at));
    if (wishes.isNotEmpty) {
      final w = wishes.first;
      return _Thought(text: w.text, source: '请求 · ' + _shortAt(w.at), target: w.id, route: NavRoute.wish);
    }
    return null;
  }

  String _dayLabel(String day) {
    if (day.trim().isEmpty) return '—';
    final now = DateTime.now();
    String two(int n) => n.toString().padLeft(2, '0');
    final today = now.year.toString() + '-' + two(now.month) + '-' + two(now.day);
    return day == today ? '今天' : '最后记录 ' + day;
  }

  String _shortAt(String at) {
    final t = DateTime.tryParse(at);
    if (t == null) return at;
    String two(int n) => n.toString().padLeft(2, '0');
    return two(t.month) + '-' + two(t.day) + ' ' + two(t.hour) + ':' + two(t.minute);
  }

  Widget _thoughtCard(BuildContext context, FishSnapshot data) {
    final thought = _thoughtOf(data)!;
    return FishCard(
      id: 'status-thought',
      title: '鱼的想法',
      note: thought.source,
      // ★ 2026-11-28 工单【一】：工单要的是「全宽（一句话要留白）」。
      //   1400 是布局层认的「整行」语义标记（见 FishCard.width 的说明）。
      width: 1400,
      // ★ 2026-11-28 全站排查 C 类**复查结论：保留**。_ThoughtBody 里正文包在 `Expanded`
      //   （:755，为了把「看全文 ›」压到卡底），Expanded 必须有界高度，不能 auto。
      height: 250,
      interactive: false,
      child: _ThoughtBody(thought: thought),
    );
  }

class _Hero extends StatelessWidget {
  final FishSnapshot data;
  final FishStage stage;
  final VoidCallback onRefresh;
  const _Hero({required this.data, required this.stage, required this.onRefresh});

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final status = data.status;
    final line = (status.oneLine.trim().isNotEmpty ? status.oneLine : data.mood.reason).trim();
    return Stack(
      fit: StackFit.expand,
      children: [
        // ★ 2026-11-21 修头像被裁 + 右边缘溢出细线：
        //
        // 原来是 `Positioned(right: 10, bottom: 0, child: FishAvatar(size: 230))`
        // —— 230 高的东西贴死在卡片底边，而卡片只有 height: 300 且里面还有 padding：
        //   · 垂直方向：头像上半截顶出内容区 ⇒ 只露下半张脸（看起来就是"被裁"）
        //   · 水平方向：right: 10 贴着圆角，圆角外的像素被卡片边框切出一条细线
        //
        // 改法：不贴死底部，改成**垂直居中 + 给足右侧留白**，
        // 并把头像缩到能塞进内容区（卡片内容区 ≈ 300 - 上下 padding ≈ 250）。
        // 用 Center 而不是 Positioned，让它跟着卡片高度自适应（展开成 520 时也不会歪）。
        Positioned(
          top: 0,
          bottom: 0,
          right: 14,
          child: Center(
            child: IgnorePointer(
              // 统一用本地头像：不再走 Image.network。
              // Web 上 Image.network 会生成 DOM 平台视图（<flt-platform-view>），
              // 它在部分浏览器/缓存状态下表现为整块白灰板并盖住卡片与头像；
              // 这不是 Flutter 的 BoxDecoration 颜色，grep Colors.white 永远找不到。
              //
              // 220 而不是 230：内容区高度 ≈ 250，留 30 的余量给圆角和边框，
              // 保证任何窗口宽度下都不贴边、不溢出。
              child: FishAvatar(profile: data.profile, size: WhaleTokens.avatarXl),
            ),
          ),
        ),
        Padding(
          // 右侧留白和头像宽度对齐（220 + 右边距 14 + 间隔 16）
          padding: const EdgeInsets.only(right: 250),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 620),
              child: Text(line.isEmpty ? '今天还没留下状态' : line,
                  maxLines: 1, overflow: TextOverflow.ellipsis,
                  style: TextStyle(fontSize: WhaleTokens.fsPage, height: 1.2, fontWeight: FontWeight.w600, color: scheme.onSurface, letterSpacing: -0.2)),
            ),
            const SizedBox(height: 12),
            InkWell(
              borderRadius: BorderRadius.circular(WhaleTokens.rPill),
              onTap: () => FishNav.go(NavRoute.growth),
              child: Container(
                padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                decoration: BoxDecoration(
                  color: scheme.primary.withValues(alpha: .10),
                  borderRadius: BorderRadius.circular(WhaleTokens.rPill),
                  border: Border.all(color: scheme.primary.withValues(alpha: .25)),
                ),
                child: Text(
                  (stage.name.isEmpty ? '鱼' : stage.name) + ' · 成长 ' + (stage.progress * 100).round().toString() + '%',
                  style: TextStyle(fontSize: WhaleTokens.fsSmall, color: scheme.primary),
                ),
              ),
            ),
            const Spacer(),
            Row(children: [
              _Mini(label: '今日', value: status.count.toString() + ' 条'),
              const SizedBox(width: 22),
              _Mini(label: '近', value: status.history.length.toString() + ' 天'),
              const SizedBox(width: 22),
              _Mini(label: '状态字数', value: status.chars.toString()),
            ]),
          ]),
        ),
        Positioned(
            top: 0,
            right: 0,
            child: IconButton(onPressed: onRefresh, icon: Icon(Icons.refresh, size: WhaleTokens.iconMd, color: scheme.onSurfaceVariant)),
          ),
      ],
    );
  }
}

class _Mini extends StatelessWidget {
  final String label;
  final String value;
  const _Mini({required this.label, required this.value});
  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Row(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.baseline, textBaseline: TextBaseline.alphabetic, children: [
      Text(label, style: TextStyle(fontSize: WhaleTokens.fsCaption, color: scheme.onSurfaceVariant)),
      const SizedBox(width: 6),
      Text(value, style: TextStyle(fontSize: WhaleTokens.fsSub, fontWeight: FontWeight.w600, color: scheme.onSurface, fontFeatures: const [FontFeature.tabularFigures()])),
    ]);
  }
}

/// 一行「标签 ←→ 值」：标签靠左、值右对齐到卡片右边缘，中间撑开。
///
/// ★ 2026-11-28 工单【二、2】按 a 方案重做。原来是
///   `标签(固定 84) + 进度条(Expanded) + 值(固定 70)`：进度条只有 2px 高，
///   track 又是 5% 白，三列之后整行读起来就是「label:value + 右半张空着」，
///   值还缩在一个 70 宽的盒子里，跟标签之间只剩一条看不见的线。
///   现在 label 左、value 右，中间 Spacer 撑开，四个值齐刷刷贴卡片右边缘
///   （等宽数字 + 同一边距 ⇒ 四条右边缘是一条线）。
///   进度条去掉，但每项的颜色标记留着（小圆点）——不然四项就只剩文字、
///   分不出哪个数是哪一维；颜色仍然从 WhaleTokens 的 stat* 取，不是新配色。
class _StatRow extends StatelessWidget {
  final String label;
  final String valueText;
  final Color color;
  const _StatRow({required this.label, required this.valueText, required this.color});

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 4),
      child: Row(children: [
        SizedBox(
          width: 6,
          height: 6,
          child: DecoratedBox(decoration: BoxDecoration(color: color, shape: BoxShape.circle)),
        ),
        const SizedBox(width: 8),
        // label 用 Expanded 而不是固定宽：宽度变了只压缩标签，值永远贴右边。
        Expanded(
          child: Text(label,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(fontSize: WhaleTokens.fsBody, color: scheme.onSurfaceVariant)),
        ),
        const SizedBox(width: 10),
        Text(valueText,
            textAlign: TextAlign.right,
            style: TextStyle(
                fontSize: WhaleTokens.fsSub,
                fontWeight: FontWeight.w600,
                color: scheme.onSurface,
                fontFeatures: const [FontFeature.tabularFigures()])),
      ]),
    );
  }
}

/// 三列卡底部的脚注（解释性文字）。
///
/// ★ 2026-11-28 工单【三、脚注弱化】：脚注要比正文明显弱一档。
///   统一成 fsSmall + 55% 的 muted（WhaleTokens.fishMutedFor），
///   并且用 [Spacer] 压到卡片底边 —— 三张卡的脚注因此落在同一条水平线上，
///   一眼分得出「这是解释不是内容」。太长时悬停看全文。
class _CardFootnote extends StatelessWidget {
  final String text;
  const _CardFootnote({required this.text});

  @override
  Widget build(BuildContext context) {
    final style = TextStyle(
      fontSize: WhaleTokens.fsSmall,
      height: 1.5,
      color: WhaleTokens.fishMutedFor(Theme.of(context).brightness),
    );
    return FishTooltip(
      message: text,
      child: Text(text, maxLines: 2, overflow: TextOverflow.ellipsis, style: style),
    );
  }
}

String _moodTime(int ms) {
  if (ms <= 0) return '';
  final t = DateTime.fromMillisecondsSinceEpoch(ms);
  return t.month.toString().padLeft(2, '0') + '-' + t.day.toString().padLeft(2, '0') + ' ' + t.hour.toString().padLeft(2, '0') + ':' + t.minute.toString().padLeft(2, '0');
}

const _moodLabels = <String, String>{
  'happy': '开心', 'calm': '平静', 'sweet': '甜', 'heartache': '心疼',
  'worry': '担心', 'sad': '难过', 'jealous': '吃醋',
};

class _MoodBody extends StatelessWidget {
  final FishMood mood;
  const _MoodBody({required this.mood});

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final value = mood.value ?? 0;
    // 大字号（textScale 1.5）下 数字行 + 维度条 + 事件列表 合计高出 282 定高卡 47px
    // （事件行露出卡外 32px）。布局让位：内容包可滚视口——1.0 时内容矮于视口、
    // 视口随内容收高后由外层 Expanded 撑满（视觉不变），1.5 时吃满可滚不再溢出。
    // 注意：本卡含 LayoutBuilder（维度条），intrinsic 量测抛错 → 下限锁默认高度（组件级已知边界）。
    return SingleChildScrollView(
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Row(crossAxisAlignment: CrossAxisAlignment.end, children: [
        Text(value.toString(),
            style: TextStyle(fontSize: WhaleTokens.fsHero, height: 1, fontWeight: FontWeight.w700, color: scheme.primary, fontFeatures: const [FontFeature.tabularFigures()])),
        const SizedBox(width: 8),
        Padding(
          padding: const EdgeInsets.only(bottom: 4),
          child: Text('心情', style: TextStyle(fontSize: WhaleTokens.fsSmall, color: scheme.onSurfaceVariant)),
        ),
        const SizedBox(width: 16),
        Expanded(
          child: Padding(
            padding: const EdgeInsets.only(bottom: 4),
            child: Text(mood.reason.isEmpty ? '—' : mood.reason,
                maxLines: 1, overflow: TextOverflow.ellipsis,
                style: TextStyle(fontSize: WhaleTokens.fsSmall, color: scheme.onSurface)),
          ),
        ),
      ]),
      const SizedBox(height: 8),
      Row(children: [
        for (final k in _moodLabels.keys)
          Expanded(
            child: Padding(
              padding: const EdgeInsets.only(right: 10),
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(_moodLabels[k]!, style: TextStyle(fontSize: WhaleTokens.fsCaption, color: scheme.onSurfaceVariant)),
                const SizedBox(height: 3),
                LayoutBuilder(builder: (_, bc) => ClipRRect(
                  borderRadius: BorderRadius.circular(WhaleTokens.rSm),
                  child: Stack(children: [
                    Container(width: bc.maxWidth, height: 6, color: scheme.onSurfaceVariant.withValues(alpha: 0.22)),
                    Container(width: bc.maxWidth * ((mood.dims[k] ?? 0) / 10).clamp(0.0, 1.0), height: 6, color: scheme.primary.withValues(alpha: 0.7)),
                  ]),
                )),
              ]),
            ),
          ),
      ]),
      const SizedBox(height: 8),
      SizedBox(height: 24, child: CustomPaint(painter: _MoodSpark(points: mood.timeline, color: scheme.primary.withValues(alpha: 0.65), fill: scheme.primary.withValues(alpha: 0.04)), size: const Size(double.infinity, 24))),
      const SizedBox(height: 8),
      for (final e in mood.events)
        Padding(
          padding: const EdgeInsets.only(bottom: 3),
          child: Row(children: [
            SizedBox(width: 78, child: Text(_moodTime(e.at), style: TextStyle(fontSize: WhaleTokens.fsCaption, color: scheme.onSurfaceVariant, fontFeatures: const [FontFeature.tabularFigures()]))),
            SizedBox(width: 30, child: Text((e.delta > 0 ? '+' : '') + e.delta.toString(), style: TextStyle(fontSize: WhaleTokens.fsCaption, color: e.delta >= 0 ? scheme.primary : scheme.onSurfaceVariant, fontFeatures: const [FontFeature.tabularFigures()]))),
            Expanded(child: Text(e.reason.isEmpty ? '—' : e.reason, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: WhaleTokens.fsCaption, color: scheme.onSurfaceVariant))),
          ]),
        ),
    ]),
    );
  }
}

class _MoodSpark extends CustomPainter {
  final List<FishMoodPoint> points;
  final Color color;
  final Color fill;
  _MoodSpark({required this.points, required this.color, required this.fill});

  @override
  void paint(Canvas canvas, Size size) {
    if (points.length < 2 || size.width <= 0) return;
    final minV = points.map((p) => p.mood).reduce((a, b) => a < b ? a : b).toDouble();
    final maxV = points.map((p) => p.mood).reduce((a, b) => a > b ? a : b).toDouble();
    final span = (maxV - minV) == 0 ? 1.0 : (maxV - minV);
    double x(int i) => size.width * i / (points.length - 1);
    double y(int v) => size.height - (v - minV) / span * (size.height - 2) - 1;
    final path = Path()..moveTo(x(0), y(points.first.mood));
    for (var i = 1; i < points.length; i++) path.lineTo(x(i), y(points[i].mood));
    final area = Path.from(path)
      ..lineTo(size.width, size.height)
      ..lineTo(0, size.height)
      ..close();
    canvas.drawPath(area, Paint()..color = fill..style = PaintingStyle.fill);
    canvas.drawPath(path, Paint()..color = color..strokeWidth = 1.4..style = PaintingStyle.stroke..strokeCap = StrokeCap.round);
  }

  @override
  bool shouldRepaint(covariant _MoodSpark old) => old.points != points || old.color != color;
}

class _PhysioBody extends StatelessWidget {
  final FishStatus status;
  const _PhysioBody({required this.status});

  @override
  Widget build(BuildContext context) {
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      _StatRow(label: '记录活跃', valueText: status.count.toString() + ' 条', color: WhaleTokens.statBlue),
      _StatRow(label: '文字负载', valueText: status.chars.toString(), color: WhaleTokens.statPink),
      _StatRow(label: '连续记录', valueText: status.history.length.toString() + ' 天', color: WhaleTokens.statAmber),
      _StatRow(label: '更新新鲜', valueText: _ago(status.at), color: WhaleTokens.statBlue),
      // 脚注压到卡片底边（三张卡因此齐底），中间留白由 Spacer 吃掉
      const Spacer(),
      const _CardFootnote(text: '用记录活跃度代替传感器：没有真实体征时，不编造精力 / 体温分数。'),
    ]);
  }
}

class _MindBody extends StatelessWidget {
  final FishSnapshot data;
  const _MindBody({required this.data});

  @override
  Widget build(BuildContext context) {
    final stage = data.growth.stage;
    final memory = data.memory;
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      _StatRow(label: '成长进度', valueText: (stage.progress * 100).round().toString() + '%', color: WhaleTokens.statBlue),
      _StatRow(label: '记忆条目', valueText: memory.memoriesTotal.toString() + ' 条', color: WhaleTokens.statPink),
      _StatRow(label: '知识库', valueText: memory.knowledgeEntries.toString() + ' 条', color: WhaleTokens.statAmber),
      _StatRow(label: '愿望', valueText: data.wishes.total.toString() + ' 条', color: WhaleTokens.statBlue),
      const Spacer(),
      const _CardFootnote(text: '成长、记忆、知识、愿望都是可核对的量；真实心情见上方「她此刻的心情」。'),
    ]);
  }
}

/// 「记得的事」：把状态正文按条目摊开，默认只露前 2 条。
///
/// ★ 2026-11-28 工单【二、3】。原来这里是把整段正文塞进一个 Text 里
///   （8 行截断 + 展开全文），三列之后一条就能占掉半张卡。现在：
///   · 数据一个字没动，只是**按行拆条目**（正文本身是「- 」开头的条目列表，
///     第一行那个【记得的事·按天更新】小标题跟卡名重复，不再重复显示）；
///   · 默认 2 条 ⇒ 高度跟另两张齐平；「展开全文」沿用原来的入口；
///   · 每条 2 行截断，完整内容走悬停（FishTooltip），不靠把卡撑高。
///
/// 注意：展开后**卡片高度不变**（三列必须等高），多出来的条目在卡内滚动，
/// 并带一条真滚动条（不是只靠滚轮猜）。
class _SummaryBody extends StatefulWidget {
  final FishStatus status;
  final bool expanded;
  final VoidCallback onToggle;
  const _SummaryBody({required this.status, required this.expanded, required this.onToggle});

  @override
  State<_SummaryBody> createState() => _SummaryBodyState();
}

class _SummaryBodyState extends State<_SummaryBody> {
  /// 默认露几条（工单：2 条）。
  static const int collapsedCount = 2;

  /// 展开后是**卡内滚动** —— 给一个真滚动条（跟视口同一个 controller），
  /// 别让人只能靠滚轮去猜「下面还有」。
  final ScrollController _scroll = ScrollController();

  @override
  void dispose() {
    _scroll.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final entries = _rememberedEntries(widget.status.text);
    if (entries.isEmpty) {
      // 注意：fish_common 和 ui_kit 各有一个 FishEmpty ⇒ 这里直接用 Text，别踩同名歧义。
      return Text('还没有记得的事。',
          style: TextStyle(fontSize: WhaleTokens.fsSmall, color: WhaleTokens.fishMutedFor(Theme.of(context).brightness)));
    }
    final shown = widget.expanded ? entries : entries.take(collapsedCount).toList();
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      // ★ 2026-11-28（第三版 · 按实况改）：这里**必须是 Flexible，不是 Expanded**。
      //   Expanded 会把剩余高度全吃掉 ⇒ 只有 2 条时正文下面空一大片，
      //   「展开全文」被压到卡片底边，看着跟正文断开了（截图里那块 ~100px 空白就是它）。
      //   Flexible（fit 默认 loose）是「最多占这么多」：内容矮就只占内容那么高，
      //   按钮紧跟正文；内容高（展开、条目全放出来）才吃满可用高度并在卡内滚动。
      //   ★ 留一句给人看：上一版这里代码是 Expanded、注释却写「按钮紧跟内容」——
      //     注释与实现对不上；本条按实况改代码，并把这段历史写进来，免得下一个人再被绕。
      Flexible(
        child: Scrollbar(
          controller: _scroll,
          child: SingleChildScrollView(
            controller: _scroll,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                for (final e in shown)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 8),
                    child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      // 小圆点当条目前导（不是新的装饰色，跟指标行同一档弱色）
                      Padding(
                        padding: const EdgeInsets.only(top: 7, right: 8),
                        child: SizedBox(
                          width: 4,
                          height: 4,
                          child: DecoratedBox(
                            decoration: BoxDecoration(color: scheme.onSurfaceVariant.withValues(alpha: .55), shape: BoxShape.circle),
                          ),
                        ),
                      ),
                      Expanded(
                        child: FishTooltip(
                          message: e,
                          child: Text(e,
                              maxLines: widget.expanded ? null : 2,
                              overflow: widget.expanded ? null : TextOverflow.ellipsis,
                              style: TextStyle(fontSize: WhaleTokens.fsBody, height: 1.55, color: scheme.onSurface)),
                        ),
                      ),
                    ]),
                  ),
              ],
            ),
          ),
        ),
      ),
      if (entries.length > collapsedCount)
        Align(
          alignment: Alignment.centerRight,
          child: TextButton(
            style: TextButton.styleFrom(padding: const EdgeInsets.symmetric(horizontal: 6), minimumSize: Size.zero, tapTargetSize: MaterialTapTargetSize.shrinkWrap),
            onPressed: widget.onToggle,
            child: Text(widget.expanded ? '收起' : '展开全文',
                style: TextStyle(fontSize: WhaleTokens.fsCaption, color: scheme.onSurfaceVariant)),
          ),
        ),
    ]);
  }
}

/// 把状态正文拆成条目：只认 `- ` / `· ` / `• ` / `* ` 开头的行。
///
/// 为什么按标记认而不是按行认：正文第一行是【记得的事·按天更新】这类小标题，
/// 按行认会把标题也当成一条。
///
/// 没有条目标记时整段算一条，但**先剔掉「整行只有一个【…】」的小标题行** ——
/// 卡名已经叫「记得的事」，正文再原样顶一行【记得的事·按天更新】就是标题重复
/// （这轮反复在修的就是这一类）。只剔整行就是【…】的，正文里嵌着的括号不动。
List<String> _rememberedEntries(String raw) {
  final marker = RegExp(r'^\s*[-·•*]\s+');
  final out = <String>[];
  for (final line in raw.split('\n')) {
    final t = line.trim();
    if (t.isEmpty) continue;
    if (marker.hasMatch(t)) {
      final body = t.replaceFirst(marker, '').trim();
      if (body.isNotEmpty) out.add(body);
    }
  }
  if (out.isNotEmpty) return out;
  // 没有条目标记 ⇒ 整段当一条（保留原有「一段话」的行为），但去掉纯标题行
  final headerOnly = RegExp(r'^【.*】$');
  final whole = raw
      .split('\n')
      .map((l) => l.trim())
      .where((l) => l.isNotEmpty && !headerOnly.hasMatch(l))
      .join('\n')
      .trim();
  return whole.isEmpty ? const <String>[] : <String>[whole];
}

class _RecentBody extends StatelessWidget {
  final List<FishDayCount> history;
  const _RecentBody({required this.history});
  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final dark = Theme.of(context).brightness == Brightness.dark;
    final track = dark ? WhaleTokens.trackDark : scheme.outlineVariant.withValues(alpha: 0.55);
    if (history.isEmpty) {
      return Text('还没有历史记录。', style: TextStyle(fontSize: WhaleTokens.fsSub, color: scheme.onSurfaceVariant));
    }
    final maxCount = history.fold<int>(1, (m, d) => d.count > m ? d.count : m);
    return Column(children: [
      for (final d in history.take(5))
        SizedBox(height: 30, child: Row(children: [
          SizedBox(width: 82, child: Text(d.day.isEmpty ? '—' : d.day, style: TextStyle(fontSize: WhaleTokens.fsSmall, color: scheme.onSurfaceVariant))),
          Expanded(child: ClipRRect(borderRadius: BorderRadius.circular(WhaleTokens.rSm), child: SizedBox(height: 2, child: Stack(children: [
            Positioned.fill(child: ColoredBox(color: track)),
            FractionallySizedBox(widthFactor: (d.count / maxCount).clamp(0.02, 1.0), alignment: Alignment.centerLeft,
                child: const DecoratedBox(decoration: BoxDecoration(color: WhaleTokens.statBlue, borderRadius: BorderRadius.all(Radius.circular(1))))),
          ])))),
          const SizedBox(width: 12),
          SizedBox(width: 42, child: Text(d.count.toString(), textAlign: TextAlign.right,
              style: TextStyle(fontSize: WhaleTokens.fsSub, fontWeight: FontWeight.w600, color: scheme.onSurface, fontFeatures: const [FontFeature.tabularFigures()]))),
        ])),
    ]);
  }
}

// ★ 2026-11-28：`_freshness()`（把天数折成 0~1 的进度条填充）随四行指标的
//   进度条一起去掉了 —— 「更新新鲜」这一行仍然显示同样的 `_ago()` 文本，
//   统计口径没动，少的只是那条 2px 的横线。留着就是死代码。

String _ago(String at) {
  try {
    final t = DateTime.parse(at);
    final d = DateTime.now().difference(t);
    if (d.inMinutes < 60) return d.inMinutes.toString() + ' 分钟前';
    if (d.inHours < 24) return d.inHours.toString() + ' 小时前';
    return d.inDays.toString() + ' 天前';
  } catch (_) {
    return '—';
  }
}

class _Thought {
  final String text;
  final String source;
  final String target;
  final NavRoute route;
  const _Thought({required this.text, required this.source, required this.target, required this.route});
}

class _ThoughtBody extends StatelessWidget {
  final _Thought thought;
  const _ThoughtBody({required this.thought});
  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Container(
      padding: const EdgeInsets.fromLTRB(14, 12, 14, 8),
      decoration: BoxDecoration(color: scheme.onSurface.withValues(alpha: .05), borderRadius: BorderRadius.circular(WhaleTokens.rLg)),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Expanded(
          child: FishTooltip(
            message: thought.text,
            child: Text(thought.text, maxLines: 6, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: WhaleTokens.fsSub, height: 1.7, color: scheme.onSurface)),
          ),
        ),
        Align(
          alignment: Alignment.centerRight,
          child: TextButton(
            style: TextButton.styleFrom(padding: const EdgeInsets.symmetric(horizontal: 6), minimumSize: Size.zero, tapTargetSize: MaterialTapTargetSize.shrinkWrap),
            onPressed: () => FishNav.go(thought.route, target: thought.target),
            child: Text('看全文 ›', style: TextStyle(fontSize: WhaleTokens.fsCaption, color: scheme.primary)),
          ),
        ),
      ]),
    );
  }
}
