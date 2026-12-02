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
