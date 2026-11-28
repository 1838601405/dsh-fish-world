#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""把一段音频转成带时间戳的文本，并给出「这次转写可不可信」的原始统计。

给鱼世界的 fallback 用：**B 站没有字幕时**，靠本地 faster-whisper 顶上去。

★ 两条硬约束（都是踩过的）：
  ① Windows 上 Python 默认按 GBK 编解码标准输出，中文打进管道会炸 ⇒ 这里钉死 UTF-8；
  ② **结果写文件，不走 stdout** —— 既有编码问题，也避免长输出被父进程截断。

★ 这个脚本**只做转写与量测，不做判定**：
  幻觉判定在 lib/asr-local.mjs（那才测得到、改得动）。这里只把判据要用的数交出来。

用法：
    python transcribe.py --audio x.m4a --out result.json [--model small] [--lang zh] [--max-seconds 600]
"""
import argparse
import json
import os
import sys
import time

sys.stdout.reconfigure(encoding='utf-8', errors='replace')
sys.stderr.reconfigure(encoding='utf-8', errors='replace')


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--audio', required=True)
    ap.add_argument('--out', required=True)
    ap.add_argument('--model', default='small')
    ap.add_argument('--lang', default='zh')
    ap.add_argument('--max-seconds', type=float, default=0, help='只转前 N 秒；0 = 全片')
    args = ap.parse_args()

    result = {'ok': False, 'error': '', 'model': args.model, 'language': '', 'segments': []}

    if not os.path.isfile(args.audio):
        result['error'] = '音频文件不存在：' + args.audio
        write(result, args.out)
        return 1

    try:
        from faster_whisper import WhisperModel
    except Exception as exc:  # noqa: BLE001 —— 要把原文交给上游
        result['error'] = 'faster_whisper 没装：' + str(exc)
        write(result, args.out)
        return 2

    t0 = time.time()
    try:
        model = WhisperModel(args.model, device='cpu', compute_type='int8')
        load_sec = time.time() - t0

        t1 = time.time()
        # vad_filter=True 是防线之一：没人声的段直接不给。
        # ★ clip_timestamps 只在真要限长时才传：传 None 会让 faster-whisper 抛
        #   `'NoneType' object is not iterable`（实测踩到过），不传才是全片。
        kwargs = {'language': args.lang, 'vad_filter': True}
        if args.max_seconds > 0:
            kwargs['clip_timestamps'] = '0,' + str(args.max_seconds)
        segments, info = model.transcribe(args.audio, **kwargs)
        rows = []
        for seg in segments:
            rows.append({
                'start': round(float(seg.start), 2),
                'end': round(float(seg.end), 2),
                'text': (seg.text or '').strip(),
                # ★ 这个数是「模型自己觉得这里没人说话」的概率，幻觉判据要用
                'no_speech_prob': round(float(getattr(seg, 'no_speech_prob', 0.0)), 3),
            })
        asr_sec = time.time() - t1
    except Exception as exc:  # noqa: BLE001
        result['error'] = '转写失败：' + str(exc)
        write(result, args.out)
        return 3

    texts = [r['text'] for r in rows if r['text']]
    unique = len(set(texts))
    result.update({
        'ok': True,
        'language': getattr(info, 'language', '') or '',
        'language_probability': round(float(getattr(info, 'language_probability', 0.0)), 3),
        'segments': rows,
        # 判定要用的原始量（判定本身在 JS 侧，这里不自作主张）
        'stats': {
            'segment_count': len(rows),
            'text_count': len(texts),
            'unique_texts': unique,
            'unique_ratio': round(unique / len(texts), 3) if texts else 0.0,
            'avg_no_speech': round(sum(r['no_speech_prob'] for r in rows) / len(rows), 3) if rows else 0.0,
            'max_no_speech': max([r['no_speech_prob'] for r in rows], default=0.0),
        },
        'timing': {'load_sec': round(load_sec, 1), 'asr_sec': round(asr_sec, 1)},
    })
    write(result, args.out)
    return 0


def write(payload, path):
    """结果一律写文件（UTF-8 无 BOM）。父进程读它，不读 stdout。"""
    with open(path, 'w', encoding='utf-8') as f:
        json.dump(payload, f, ensure_ascii=False)


if __name__ == '__main__':
    sys.exit(main())
