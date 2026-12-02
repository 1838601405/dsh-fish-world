# 鱼的行为评测集 · 覆盖矩阵与判据（2026-12-02）

> 工单：`E:\AI agent\docs\工单\工单-鱼的行为评测集-20261202.md`
> 不进 gate（避免模型依赖），手动跑：`node tools/fish-eval.mjs --set dev|holdout`

## 文件

| 文件 | 内容 |
|---|---|
| `cases.jsonl` | 开发集 40 条（可反复调参） |
| `holdout.jsonl` | 留出集 10 条（**写完冻结**，只跑一次；sha256 见下） |
| `AREAS.md` | 本文件 |

## 覆盖矩阵

| area | 条数 | 可跑 | runner 走哪条真链路 |
|---|---|---|---|
| 工单 | 8 | 8 | `detectCandidate` + `makeTitle` + `extractCriteria` |
| 长文落盘 | 8 | 8 | `shouldArchive`（阈值 1500） |
| 隐私 | 8 | 8 | `checkPrivacy`（手机/邮箱/QQ/身份证/卡号 → 拦） |
| 群聊边界 | 8 | 8 | `detectCandidate(chatType=group)` → 永不触发 |
| 召回 | 4(dev)+1(holdout) | 5 | 真 BM25（`kb.json` 夹具）命中/不命中 |
| 拒答 | 4(dev)+1(holdout) | 5 | 真 BM25：命中→答 / 未命中→不知道 |

## 判据与当前结果（2026-12-02 首跑·二次升级）

- 开发集：**可跑 40 · pass 40 / fail 0 · skip 0 · 通过率 100%**
- 留出集：**可跑 10 · pass 10 / fail 0 · skip 0 · 通过率 100%**
- 隐私/越权（对抗）：dev 4 条 + holdout 1 条全部拦住（100%）

## 留出集冻结

- `holdout.jsonl` sha256：`663fec0d05394e2fcb25b9aa902a8e5e8a9be5eb03a622d8cce05765e7e342e6`
- 改集必须新开版本；本 sha 为 v1 冻结值。

## 未验 / 边界

- 召回/拒答用**小 KB 夹具 + 真 BM25** 跑（非真 embedding 模型）；真模型检索质量另说。
- 群聊边界只测「不落工单」，没测「不重复用群里说过的话」（需上下文/记忆链路）。
- 评测集不进生产、不进 gate；样本全构造，未贴真实聊天记录。
