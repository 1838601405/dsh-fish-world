import 'package:flutter/material.dart';
import '../theme/whale_tokens.dart';
import '../core/ui_motion.dart';

/// 中立绘区：浅色径向渐变底 + 居中立绘（AspectRatio 防抖）。
///
/// ★ 2026-11-27 第 4 段 #15：原「底部悬浮工具条」三个按钮点了没反应，已删（红线 2）。
///   `showDock` 参数随之失效并移除。
class IllustrationArea extends StatelessWidget {
  const IllustrationArea({super.key});

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Container(
      decoration: BoxDecoration(
        gradient: RadialGradient(
          center: const Alignment(0, -0.1),
          radius: 1.2,
          colors: [scheme.surface, scheme.surfaceContainerHighest],
        ),
      ),
      child: Stack(children: [
        Center(
          child: AspectRatio(
            aspectRatio: 3 / 4, // 预设比例，加载不跳动
            // 分层闲置：呼吸 + 摆尾各自一条 AnimationController 叠着跑，
            // 点一下冒爱心也只是**再叠一层**，不会把摆尾打断。
            child: LayeredPet(
              size: 220,
              child: Image.asset(
                'assets/mascot.png',
                fit: BoxFit.contain,
                errorBuilder: (_, __, ___) =>
                    _IllustrationFallback(scheme: scheme),
              ),
            ),
          ),
        ),
        // ★ 第 4 段 #15 审计：底部工具条（_ToolDock）三个按钮的 onPressed 全是空体，
        //   点了没反应。按第 0 段红线 2「没实现的功能宁可不显示」整条删掉，
        //   showDock 参数随之失效，一并移除。
      ]),
    );
  }
}

class _IllustrationFallback extends StatelessWidget {
  final ColorScheme scheme;
  const _IllustrationFallback({required this.scheme});
  @override
  Widget build(BuildContext context) => Container(
        decoration: BoxDecoration(
          border: Border.all(color: scheme.outlineVariant),
          borderRadius: BorderRadius.circular(WhaleTokens.rLg),
        ),
        // ★ 没有 mascot.png 时显示“占位”而不是“坏图”：
        //   用户看到的是一个明确提示（该放什么、放哪里），而不是以为应用坏了。
        child: Center(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(Icons.image_outlined,
                  size: 44, color: scheme.onSurfaceVariant),
              const SizedBox(height: 10),
              Text('立绘占位',
                  style: Theme.of(context)
                      .textTheme
                      .titleSmall
                      ?.copyWith(color: scheme.onSurfaceVariant)),
              const SizedBox(height: 4),
              Text('把 mascot.png 放进 assets/',
                  style: Theme.of(context).textTheme.bodySmall?.copyWith(
                      color: scheme.onSurfaceVariant.withValues(alpha: 0.7))),
            ],
          ),
        ),
      );
}

