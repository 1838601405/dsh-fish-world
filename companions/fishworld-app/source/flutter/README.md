# 鱼的世界新版（别名「大肥鱼」）

`flutter/` 是**一个单独的程序**，不是蓝鲸娘的一端、皮肤或主题 —— 蓝鲸娘是仓库根那个 Electron 程序，两者只共用**只读数据**。

- Dart 包名 `whale_girl`（历史名，改它要动全部 import，先不改）
- 版号 2.4.0（`pubspec.yaml`）
- 程序名：**鱼的世界新版** · 别名：**大肥鱼** · 里面那只角色仍叫**蓝鲸娘**（程序名 ≠ 角色名）

## 怎么跑

```bat
cd /d E:\WhaleGirl\flutter
E:\tools\flutter\bin\flutter.bat pub get
E:\tools\flutter\bin\flutter.bat analyze
E:\tools\flutter\bin\flutter.bat test
E:\tools\flutter\bin\flutter.bat build web --release
```

- 判据：`node ..\tools\fluttercheck.mjs`（analyze 0 issues + 全测试过，共 4 项）
- 预览：`预览-启动.bat`（起 `build\web` 静态服务 → http://127.0.0.1:8899/）

## 桌面版发布

```bat
node ..\tools\release-desktop.mjs
```

构建 → 备份 → 同步到 `D:\鱼的世界新版` 与 `发布\鱼的世界新版-2.4\鱼的世界新版-2.4-便携版` → 校验 app.so sha256 → 写 `..\tools\release-desktop.json`。

✗ 别再手工复制：手工复制会漏一处，桌面快捷方式就还跑旧程序（2026-11-15 就是这么漏的：build 是 11-15 的，D 盘那份停在 11-09）。

## 数据从哪来

只读，两类，都由蓝鲸娘侧提供：

1. 快照：`assets/data/*.json`（`node ..\tools\export_flutter_data.mjs` 从蓝鲸娘 userData 导出）
2. 桥：蓝鲸娘主进程的 `GET /api/fish/*`（端口 7799..7790 依次回退）

取数三档：**桥 → 快照 → 空态**（桥连不上会如实提示"没连上主程序"，不假成功）。

✗ 不许本程序自己去读 Electron 的 userData；要新字段先改蓝鲸娘侧聚合或桥。

## 边界

- ✗ 不 import Electron 侧的 JS / 不共享窗口 / 进程 / IPC
- ✗ 判据不共用：本程序跑 `fluttercheck`，蓝鲸娘跑 `..\tools\gate.js`
- 归属与命名的完整口径：`..\docs\鱼的世界新版-归属与命名-20261109.md`
