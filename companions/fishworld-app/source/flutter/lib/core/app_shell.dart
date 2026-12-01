import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../ui/sidebar.dart';
import '../ui/fish_nav.dart';
import '../ui/chat_panel.dart';
import '../ui/pages.dart';
import '../theme/whale_tokens.dart';
import 'window_title_bar.dart';
import 'window_chrome_stub.dart' if (dart.library.io) 'window_chrome_io.dart' as chrome;
import 'feedback.dart';
import 'page_visibility.dart';

/// 响应式外壳（2026-11-06 ~ 11-07）：
///   · 宽屏（>=900）：左侧栏（可选中）+ 内容区；内容区里「对话」= 立绘 + 聊天面板，
///     其它页 = 该页占位；
///   · 窄屏（手机）：抽屉导航 + 单栏（对话或当前页）。
/// 侧栏点击**真的切页**（之前 onTap 是空的）。
class AppShell extends StatefulWidget {
  const AppShell({super.key});

  @override
  State<AppShell> createState() => _AppShellState();
}

class _AppShellState extends State<AppShell> {
  static const double _wideBreakpoint = 900;

  NavRoute _route = NavRoute.chat;
  final _scaffoldKey = GlobalKey<ScaffoldState>();

  /// 已建过的页（懒保活栈）。
  ///
  /// ★ 2026-11-29 工单（切页不闪/不卡）阶段二：原来内容区是
  ///   `RoutePageOverlay(key: ValueKey('page-${_route.name}'), ...)` —— key 随路由变，
  ///   切页就整棵 dispose、新页从零建（滚动/展开/二级 tab/草稿全丢，还要再付一次首建成本）。
  ///   现在：第一次点到某页才把它放进栈里，之后只改可见性（IndexedStack），不 dispose。
  ///   ★ 代价：首次切到那页仍有一次首建成本 —— 所以阶段一（首帧用缓存）必须留着。
  final List<NavRoute> _stack = <NavRoute>[NavRoute.chat];

  /// 切页的唯一入口（侧栏点击、快捷键、深链、FishNav 跨页跳转都走它）。
  /// 只在这里维护 [_stack] —— 别的地方直接 setState(_route) 会让页面不在栈里。
  void _goTo(NavRoute r) {
    setState(() {
      _route = r;
      if (!_stack.contains(r)) _stack.add(r);
    });
  }

  @override
  void initState() {
    super.initState();
    FishNav.onNavigate = () {
      if (!mounted) return;
      final r = FishNav.takeRoute();
      if (r != null) {
        _goTo(r);
        WidgetsBinding.instance.addPostFrameCallback((_) => FishNav.kick());
      }
    };
    // 深链：?route=memory 直接打开某页（便于分享/截图/测试）
    try {
      final name = Uri.base.queryParameters['route'];
      if (name != null) {
        for (final r in NavRoute.values) {
          if (r.name == name) {
            _goTo(r);
            break;
          }
        }
      }
    } catch (_) {}
    WidgetsBinding.instance.addPostFrameCallback((_) => sayFeedback('欢迎回来~'));
  }

  void _select(NavRoute r) {
    _goTo(r);
    // 手机端：选完自动收起抽屉
    _scaffoldKey.currentState?.closeDrawer();
  }

  /// 一页的壳：可见性（TickerMode 停动画 + PageVisibility 停轮询）由外壳统一给。
  Widget _pageFor(NavRoute r, {required bool visible, Widget? leading}) {
    final Widget child = r == NavRoute.chat
        // 2026-11-07：对话区不再放那块大立绘（有桌宠就够了）⇒ 聊天直接占满
        ? ChatPanel(width: double.infinity, leading: leading)
        : RoutePageOverlay(
            key: ValueKey('page-${r.name}'),
            child: RoutePage(route: r, leading: leading),
          );
    return TickerMode(
      enabled: visible,
      child: PageVisibility(visible: visible, child: child),
    );
  }

  /// 内容区：栈里所有已访问页一起挂在 IndexedStack 上，只显示当前那张。
  ///
  /// ★ IndexedStack 会**布局**所有子页（只画一个）：所以不可见页的动画要靠
  ///   TickerMode 停掉，轮询要靠 PageVisibility 停掉，否则保活就变成「后台一直跑」。
  Widget _stackedContent({Widget? leading}) {
    final idx = _stack.indexOf(_route);
    return IndexedStack(
      index: idx < 0 ? 0 : idx,
      children: [
        for (final r in _stack)
          _pageFor(r, visible: r == _route, leading: leading),
      ],
    );
  }

  // 2026-11-09：笔记与记忆不再强制浅色主题。用户反馈深色模式下这两页「主题穿透」：
  // 画布纯白、记忆册纯白，只有侧栏是深的。两页内部颜色已全部改为从 Theme 派生，
  // 这里只负责画布底色 —— 不再套第二层 Theme（嵌套主题会丢 CJK 字体回退）。
  Widget _routeTheme(BuildContext context, Widget page) {
    return _canvas(context, page);
  }

  /// 画布：本体是「藏青辉光 → 近黑」的径向渐变（renderer/style.css body）。
  Widget _canvas(BuildContext context, Widget child) {
    final dark = Theme.of(context).brightness == Brightness.dark;
    return DecoratedBox(
      decoration: BoxDecoration(
        gradient: RadialGradient(
          center: const Alignment(0.15, -1.0),
          radius: 0.8,
          stops: const [0, 0.62, 1],
          colors: dark
              ? [
                  Color.lerp(WhaleTokens.glowDark, WhaleTokens.canvasDark, 0.18)!,
                  WhaleTokens.canvasDark,
                  WhaleTokens.canvasDark
                ]
              : [
                  Color.lerp(WhaleTokens.canvasGlowLight, WhaleTokens.bgLight, 0.18)!,
                  WhaleTokens.bgLight,
                  WhaleTokens.bgLight
                ],
        ),
      ),
      child: child,
    );
  }

  Widget _withPageShortcuts(Widget child) {
    // ★ 2026-11-30：补全到全部 13 页 —— 之前只有 9 页有快捷键，最后 4 页（设定/鱼与世界/设置/关于）
    //   只能靠点击，而真机上点击打不进 Flutter 视图（截图验收时卡住）。现在：
    //   Alt+1..9 前九页；Alt+0 设定；Alt+Shift+1/2/3 = 鱼与世界 / 设置 / 关于。
    const visible = [
      NavRoute.chat, NavRoute.overview, NavRoute.notes, NavRoute.diary, NavRoute.wish,
      NavRoute.growth, NavRoute.memory, NavRoute.status, NavRoute.collections,
      NavRoute.profile, NavRoute.platforms, NavRoute.settings, NavRoute.about,
    ];
    const keys = [LogicalKeyboardKey.digit1, LogicalKeyboardKey.digit2, LogicalKeyboardKey.digit3, LogicalKeyboardKey.digit4, LogicalKeyboardKey.digit5, LogicalKeyboardKey.digit6, LogicalKeyboardKey.digit7, LogicalKeyboardKey.digit8, LogicalKeyboardKey.digit9];
    final bindings = <ShortcutActivator, VoidCallback>{};
    for (var i = 0; i < keys.length; i++) {
      bindings[SingleActivator(keys[i], alt: true)] = () => _select(visible[i]);
    }
    // ★ Alt+0 会被 Windows 菜单加速键吃掉（实测：按了停在对话页）⇒ 第 10 页改用 Alt+Shift+4。
    // ★ Alt+Shift+数字 会和 Windows 输入法切换抢（截到任务切换器）⇒ 给常用页单独的 Alt+字母。
    bindings[const SingleActivator(LogicalKeyboardKey.keyW, alt: true)] = () => _select(NavRoute.platforms);
    bindings[const SingleActivator(LogicalKeyboardKey.keyE, alt: true)] = () => _select(NavRoute.settings);
    bindings[const SingleActivator(LogicalKeyboardKey.keyR, alt: true)] = () => _select(NavRoute.about);
    bindings[const SingleActivator(LogicalKeyboardKey.keyT, alt: true)] = () => _select(NavRoute.profile);
    bindings[const SingleActivator(LogicalKeyboardKey.digit4, alt: true, shift: true)] = () => _select(visible[9]);
    bindings[const SingleActivator(LogicalKeyboardKey.digit1, alt: true, shift: true)] = () => _select(visible[10]);
    bindings[const SingleActivator(LogicalKeyboardKey.digit2, alt: true, shift: true)] = () => _select(visible[11]);
    bindings[const SingleActivator(LogicalKeyboardKey.digit3, alt: true, shift: true)] = () => _select(visible[12]);
    return CallbackShortcuts(bindings: bindings, child: Focus(autofocus: true, child: child));
  }

  @override
  Widget build(BuildContext context) {
    final body = LayoutBuilder(
        builder: (ctx, c) {
          if (c.maxWidth >= _wideBreakpoint) {
            final page = Scaffold(
              body: Row(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  // 聊天页的侧栏是透明的（底下有渐变画布）；其它页用默认底色
                  Sidebar(width: 240, background: _route == NavRoute.chat ? Colors.transparent : null, selected: _route, onSelect: _select),
                  Expanded(child: _stackedContent()),
                ],
              ),
            );
            return _withPageShortcuts(_routeTheme(context, page));
          }
          // 窄屏
          final menu = IconButton(
            icon: const Icon(Icons.menu),
            tooltip: '打开导航',
            onPressed: () => _scaffoldKey.currentState?.openDrawer(),
          );
          final page = Scaffold(
            key: _scaffoldKey,
            drawer: Drawer(
              child: Sidebar(width: 280, selected: _route, onSelect: _select),
            ),
            body: _stackedContent(leading: menu),
          );
          return _withPageShortcuts(_routeTheme(context, page));
        },
      );
    if (!chrome.supportsCustomChrome) return body;
    return WindowResizeEdges(child: Column(children: [const WindowTitleBar(), Expanded(child: body)]));
  }
}

/// 每个路由页独立的 Overlay：拖拽 feedback / Tooltip 都挂在页内。
/// 切页时 ValueKey 换掉，旧 Overlay 整个 dispose，不会把浮层带到新页面。
class RoutePageOverlay extends StatefulWidget {
  final Widget child;
  const RoutePageOverlay({super.key, required this.child});

  @override
  State<RoutePageOverlay> createState() => RoutePageOverlayState();
}

class RoutePageOverlayState extends State<RoutePageOverlay> {
  late final OverlayEntry _entry = OverlayEntry(builder: (_) => widget.child);

  @override
  void didUpdateWidget(covariant RoutePageOverlay oldWidget) {
    super.didUpdateWidget(oldWidget);
    _entry.markNeedsBuild();
  }

  @override
  Widget build(BuildContext context) => Overlay(initialEntries: [_entry]);
}
