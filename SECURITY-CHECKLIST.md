# 发布前安全检查清单（2026-12-02 · 安全同类问题二 A4）

> 公开仓发布前逐条过；命中即停，改完再来。

- [ ] `node tools/secret-scan.mjs --staged` 无命中（密钥/手机号/私钥块/密码赋值）。
- [ ] `.gitignore` 覆盖：世界数据（鱼的*）、`记录/`、`安全与审计/`、`attachments/`、`sessions/`、`*.zstd`、`qq-bridge-config.json`、`fish-world-*.json`、`*.bak*`、`var/`。
- [ ] `git status` 里没有世界根数据 / 会话 / 附件 / 备份 / 归档被暂存。
- [ ] 没有真实 API key / NapCat 令牌 / 桥令牌 进任何被提交文件（只写「存放位置」）。
- [ ] 发布产物 sha 与源码对齐（release-both 全 OK）。
- [ ] 依赖升级有来源记录、`npm audit` 无高危（供应链 D1，P1）。

## 建议接进提交钩子（可选）

`.git/hooks/pre-commit` 里加一行：`node tools/secret-scan.mjs --staged || exit 1`（与既有 20KB 大文件钩子并存）。


## 令牌与鉴权 · 位置与生效（2026-12-03 半夜补 · B3）

| 位置 | 现在是什么 | 生效条件 |
|---|---|---|
| SnowLuma `D:\deepseek-qq\snowluma\config\onebot_457310173.json` → `networks.httpServers[0].accessToken` | 已设随机 43 位令牌（备份 `.bak-napcat-token-*`） | **SnowLuma 重启后**开始校验 |
| 桥配置 `D:\DSH-home\qq-bridge-config.json` → `令牌` | 已同步为同一令牌（备份 `.bak-token-*`） | **桥/DSH 重启后**，桥调 NapCat 时带 `Authorization: Bearer <令牌>` |
| 插件配置 `fish-world-config.json` → `security.localToken` | 空 = 本机写路由放行（/send /config /fish/profile） | 设了才校验；**与桥「令牌」分开**，桥一动不会把面板 403 |
| from-bridge 鉴权 | 读桥「令牌」；填了要求 `?token=` | 桥重启后生效（目前没有调用方，无影响） |
| MAGPIE 网关 `127.0.0.1:3425` | **不校验 key**（错误 key/无 key 都 200） | 软件不支持校验；只能靠「只监听 127.0.0.1」 |

**重启顺序（无风险）**：先重启 DSH（桥带令牌 → SnowLuma 旧实例不校验，通）→ 再重启 SnowLuma（开始校验，桥已带对令牌，通）。
