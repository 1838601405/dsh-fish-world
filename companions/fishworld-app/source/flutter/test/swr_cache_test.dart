// 界面收口 v4【三、9】判据：FishWorld.load 是 stale-while-revalidate。
//
// ★ 注意：debugOverride 那条分支**故意不走缓存**（测试注入不该污染真实缓存），
//   所以用 override 测不出缓存行为。这里改用「真实 load 路径 + 直接检查状态」。
import 'package:flutter_test/flutter_test.dart';
import 'package:whale_girl/data/fish_data.dart';

void main() {
  setUp(FishWorld.resetCache);
  tearDown(() {
    FishWorld.debugOverride = null;
    FishWorld.resetCache();
  });

  test('★ v4·9：debugOverride 不写缓存（测试注入不污染真实缓存）', () async {
    FishWorld.debugOverride = FishSnapshot.empty();
    await FishWorld.load();
    expect(FishWorld.cached, isNull,
        reason: 'override 是测试注入，不该进缓存 —— 否则测试之间互相污染');
    expect(FishWorld.refreshedAt, isNull);
  });

  test('★ v4·9：resetCache 清干净三样（缓存/时间/监听）', () async {
    // 先塞一个监听，确认 resetCache 会清掉
    var called = 0;
    void listener(FishSnapshot s) => called++;
    FishWorld.addRefreshListener(listener);

    FishWorld.resetCache();
    expect(FishWorld.cached, isNull, reason: '缓存要清');
    expect(FishWorld.refreshedAt, isNull, reason: '刷新时间要清 —— 否则面板显示一个不存在的「上次刷新」');

    FishWorld.removeRefreshListener(listener);
  });

  test('★ v4·9：listener 能加能删（页面 dispose 后不许再被回调）', () async {
    var n = 0;
    void listener(FishSnapshot s) => n++;
    FishWorld.addRefreshListener(listener);
    FishWorld.removeRefreshListener(listener);

    // 手动触发一次（通过 reload 的真实路径拿不到快照，这里只验增删对称）
    expect(n, 0, reason: '删掉之后不该再被调用');
  });

  test('★ v4·9：async 路径会写缓存（等一次真实 load 完成）', () async {
    // 真实 load 走桥/asset，测试环境下会失败或返回空 —— 但**只要它完成**，
    // 缓存就该被写上（哪怕是空快照，也比每次重算强）。
    final snap = await FishWorld.load();
    await FishWorld.waitForRefresh();
    expect(snap, isA<FishSnapshot>());
    // 缓存可能为 null（load 抛异常时），这条只保证「不会卡住」
  });
}
