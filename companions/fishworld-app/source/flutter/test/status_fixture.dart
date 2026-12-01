// 「鱼的状页」布局判据共用的数据夹具（2026-11-28）。
//
// 为什么单独一份：status_layout_test（判据）和 status_layout_shot_test（截图）
// 必须**画同一份数据**，否则截图和判据对不上，看图和看断言是两件事。
//
// 内容刻意做成现场的真实形状（不是 lorem）：
//   · status.text 是「记得的事」那种 `- ` 条目列表 + 一行小标题；
//   · 各指标的数字**互不相同**，测试才能靠唯一的字符串定位某个值。

import 'package:whale_girl/data/fish_data.dart';

/// 一份能撑起六张卡的完整快照。
///
/// [statusText] 可以换掉「记得的事」那段正文（判据要拿它试「没有 `- ` 条目」的形态）。
FishSnapshot statusFixture({String? statusText}) => FishSnapshot.fromJson({
      'ok': true,
      'status': {
        'day': '2026-11-28',
        // 别用「将来」的时间：更新新鲜那一行会算成 -193 分钟前，截图里很难看。
        'at': '2026-11-27T20:00:00.000Z',
        'count': 12,
        'chars': 1240,
        'text': statusText ?? '【记得的事·按天更新】\n'
            '- 规矩一：答之前先上网搜；搜不到就说不知道，不许凭印象硬编，也不许糊过去。\n'
            '- 规矩二：那些设计提示词是参考不是律令，别拿去判死刑，该管的是视觉噪音的面积。\n'
            '- 规矩三：负向拦截一律下沉到代码过滤器，不进人设、不进前缀、不进系统提示。\n'
            '- 规矩四：面板「好不好」的判定权在主人，AI 只做事实核查与经验提炼。\n',
        'history': [
          {'day': '2026-11-28', 'count': 12},
          {'day': '2026-11-27', 'count': 9},
          {'day': '2026-11-26', 'count': 14},
          {'day': '2026-11-25', 'count': 7},
          {'day': '2026-11-24', 'count': 4},
        ],
      },
      'mood': {
        'value': 88,
        'dims': {'happy': 6, 'calm': 7, 'sweet': 5, 'heartache': 2, 'worry': 3, 'sad': 2, 'jealous': 1},
        'reason': '在把状态页排成三列，卡片终于不用一张张全宽了。',
        'updatedAt': 1793167444996,
        'timeline': [
          {'at': 1793167203944, 'mood': 84},
          {'at': 1793167251642, 'mood': 91},
          {'at': 1793167400452, 'mood': 86},
          {'at': 1793167444996, 'mood': 88},
        ],
        'events': [
          {'at': 1793167444996, 'delta': 2, 'reason': '三列排齐了，脚注也压到底边'},
          {'at': 1793167400452, 'delta': -5, 'reason': '第一版忘了去掉后两张卡的定宽'},
          {'at': 1793167251642, 'delta': 7, 'reason': '主人说这一版看着对味'},
        ],
      },
      'growth': {
        'stage': {'id': 'fry', 'name': '幼鱼', 'progress': 0.33},
        'items': [
          {
            'id': 'g-1',
            'day': '2026-11-27',
            'at': '2026-11-27T10:00:00.000Z',
            'kind': 'insight',
            'text': '并排比全宽更像一页：同构的两张卡挨着放，眼睛不用来回扫。',
            'status': 'ok',
          },
        ],
      },
      'memory': {
        'knowledge': {'entries': 3200, 'chars': 91000},
        'memories': {'total': 42, 'items': <Map<String, dynamic>>[]},
      },
      'wishes': {'total': 3, 'pending': 1, 'items': <Map<String, dynamic>>[]},
      'diary': {'items': <Map<String, dynamic>>[]},
      'profile': <String, dynamic>{},
      'collections': {
        'gallery': {'items': <Map<String, dynamic>>[]},
        'links': {'items': <Map<String, dynamic>>[]},
      },
      'overview': <String, dynamic>{},
    });