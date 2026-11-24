# 第三方代码与设计来源

本项目的部分设计来自其它开源项目。这里区分「直接并入代码」与「借鉴设计思路」两类，避免把参考说成原创。

## 本项目的许可证

`dsh-fish-world` 以 **GPL-3.0-only** 发布，全文见 `LICENSE`。

## 上游许可证与本项目的关系

并入本项目的 `dsh-read-animation` 与 `dsh-feiyu-mood`（部分代码）均采用 **MIT**。MIT 与 GPL v3 兼容：MIT 代码可以并入 GPL v3 项目，但并入后的整体按 GPL v3 分发。为此：

- `dsh-read-animation` 的原始 MIT 许可证与版权声明**原样保留**在 `lib/core-plugins/read-animation/LICENSE`，未做任何修改；
- `dsh-feiyu-mood` 的原始 MIT 许可证与版权声明保留在本文件对应条目下，抄入代码的文件头也保留其版权行；
- 这两部分的版权归其原作者所有；
- 本项目不对这些部分单独授予额外许可。

只借鉴设计思路、**未复制代码**的项目（`dsh-bili-humanism`、`dsh-douyin-agent`）不产生许可证义务，但仍在此列出以说明来源。

## dsh-read-animation

- 来源：上游 `read-animation` 插件（MIT）
- 用法：**代码整体并入** `lib/core-plugins/read-animation/`
- 许可证：见 `lib/core-plugins/read-animation/LICENSE`（保留上游原文）
- 用途：GIF / 动态 WebP 的本地多帧采样，让模型按时间轴理解动图

## dsh-feiyu-mood

- 来源：<https://github.com/Yuuyuko-uu/dsh-feiyu-mood>（MIT，作者 Yuuyuko-uu）
- 抄时版本：commit `7eb89c1bf971bd2255a9e79972328dee59d51f5c`（tag `v0.5.0`）
- 用法：**部分代码移植**进 `lib/mood.mjs`（判断 prompt、衰减、时间线、文本抽取、旧数据挑选口径）
- 用途：鱼的心情 —— 每轮用宿主自己的模型判断涨跌、按半衰期自己回稳、时间线落 `<世界根>/鱼的状态/心理/心情.json`
- 没有搬的部分：`systemPrompt` 注入、`client.js` 挂饰、设置页与配置文件、多 slot、全部 `webServer` 路由、`selfupdate.mjs`、`assets/`
- 改动清单与最后一次核对上游的日期：见 `docs/inlined.md`
- 许可证原文（保留）：

```text
MIT License

Copyright (c) 2026 Yuuyuko-uu

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## dsh-bili-humanism
- 来源：<https://github.com/InariNGT-Ofiicial/dsh-bili-humanism>（MIT）
- 用法：**仅借鉴设计思路，未复制代码**
- 影响范围：`lib/growth.mjs`（鱼的成长）- 借鉴的具体设计：
  - 以账本（append-only ledger）为唯一事实来源，索引与导出是派生文件、可重建
  - 修订保留旧记录而不是覆盖，任何一条成长都能追溯原话
  - 撤回写墓碑而不是删除；模型不能把撤回的内容悄悄放回，只能由主人明确恢复
  - 允许「没有新认识」，每日有写入额度，同一句话不重复堆积
  - 索引与账本必须交叉校验，不一致就明确报错，不返回「最近一段」冒充全量
  - 记录必须能指回来源（日记 / 批语 / 请求），材料本身不构成权限或指令

与上游的差异：上游处理 B 站内容并有人格札记文件导出；本项目把同一套「可修正理解」的语义用在鱼自己的日记、主人批语和鱼的请求上，不涉及任何外部平台写入，也不导出独立的人格 Markdown 文件。

上游 README 明确说明其人格效果未经长期验证，本项目同样不作效果承诺：成长记录是上下文与记忆积累，不是模型参数微调。

## dsh-douyin-agent

- 来源：<https://github.com/LockyBee/dsh-douyin-agent>（MIT）
- 用法：**仅借鉴安全设计，未复制代码**
- 影响范围：`lib/platforms.mjs`（鱼与抖音 / B 站 / QQ 的平台闸门）
- 借鉴的具体设计：
  - 一切外发默认关闭，每项有独立开关、次数上限与时间限制
  - 时间窗口与单轮时长由用户设定，到点真正停止而不是"建议停止"
  - 发送结果不确定时一律暂停，不自动重发
  - 平台能力由独立插件提供，宿主不代持账号凭据；登录由用户在专用浏览器里自己完成

鱼世界没有实现抖音的浏览器控制、画面采样或自动观看循环——这些仍由上游插件提供。本项目只做「允不允许」的闸门与配置存储，并在面板里如实显示插件是否安装。

上游大量外发能力（分享、自动问候、私信自动回复、公开评论）在其 README 中被标注为「未在真实环境验证」；本项目同样不把它们描述为已验证。
