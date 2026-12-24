# Prompt — BuddyMux V3 旧代码资产评估（历史审计方法）

> **归档状态：历史材料。** 本次 V3 只读旧代码资产审计已完成，最终报告位于 `docs/migration/CURRENT-STATE-ASSET-AUDIT.md`。本文件只用于追溯当时的审计范围和方法；不得作为当前开发指令，不得重新执行其中的任务清单。

本文件保留的是审计执行时使用的历史提示词。当前开发依据为：

- 仓库工作规则：`AGENTS.md`
- 当前工程阶段与执行门槛：`docs/engineering/DEVELOPMENT-GUIDE.md`
- 冻结产品与架构基线：`docs/blueprint/v3/`

以下正文是历史上下文，不代表当前任务。若与上面的当前入口或当前仓库状态不一致，以当前入口为准。

---

你正在评估 BuddyMux 现有仓库，目标不是让旧代码决定新架构，而是判断哪些工程资产可以安全地为已经确定的 V3 蓝图服务。

## 必读目标文档

先完整阅读 `docs/blueprint/v3/README.md`、`docs/blueprint/v3/ADR-INDEX.md`、`docs/blueprint/v3/ADR-DECISION-LOG.md`、`docs/blueprint/v3/REVIEW-RESOLUTION.md`、`docs/blueprint/v3/adr/ADR-001` 至 `docs/blueprint/v3/adr/ADR-011` 以及 `docs/blueprint/v3/01`–`08` 全部文件。所有路径均相对于仓库根目录。以 Frozen Blueprint Baseline 1.2.2 为目标基线。

## 历史工作规则

1. 第一阶段只读审计，不修改任何源码、配置、数据库、锁文件或客户端配置。
2. 不得因为旧代码已有某种模块、表或接口，就把它当成 V3 必须保留的设计。
3. 不得用“复用成本低”作为唯一复用理由；必须评估边界、测试、耦合、安全和长期维护成本。
4. 所有结论必须引用真实文件路径、符号名、调用关系或测试证据；禁止根据文件名猜测实现。
5. 无法确认的内容标记 `Unknown / Needs Runtime Verification`，不得推断为已支持。
6. 对不兼容项提出建议，但不得自行修改目标蓝图。

## 历史审计输出

当时唯一允许新增/修改的文件为 `docs/migration/CURRENT-STATE-ASSET-AUDIT.md`。报告应包括 Repository/Runtime Map、Stack Inventory、11-domain Capability Matrix、Adopt/Wrap/Rewrite/Drop、数据迁移评估、安全与可靠性、测试缺口、迁移切片和 Unknowns。

## 历史审计限制

完成报告后停止，不创建分支、不提交代码、不自动修复、不迁移数据，也不因旧代码差异直接改写 V3 蓝图。该审计已完成；当前不要重复执行。
