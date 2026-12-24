# Prompt — BuddyMux V3 旧代码资产评估（历史审计方法）

> 状态：历史操作提示词。旧代码只读资产审计已完成，最终报告位于 `docs/migration/CURRENT-STATE-ASSET-AUDIT.md`。本文件保留当时采用的审计方法，不能作为当前开发阶段的操作指令。

你正在评估 BuddyMux 现有仓库，目标不是让旧代码决定新架构，而是判断哪些工程资产可以安全地为已经确定的 V3 蓝图服务。

## 必读目标文档

先完整阅读 `docs/blueprint/v3/README.md`、`docs/blueprint/v3/ADR-INDEX.md`、`docs/blueprint/v3/ADR-DECISION-LOG.md`、`docs/blueprint/v3/REVIEW-RESOLUTION.md`、`docs/blueprint/v3/adr/ADR-001` 至 `docs/blueprint/v3/adr/ADR-011` 以及 `docs/blueprint/v3/01`–`08` 全部文件。所有路径均相对于仓库根目录。以当前冻结的 Frozen Blueprint Baseline 1.2.2 为目标基线（产品与架构决定以 Review Revision 1.2.1 为主体，路线图和审计入口包含 PR #2 的一致性修订）：Accepted ADR 和 01–08 的一致规则必须遵守；ADR 中标记 Deferred 的项目保持后置。`ADR-DECISION-LOG.md` 中列出的产品决定已经确认，不得重新标记为待确认或自行替换；只有文档明确标注为 Deferred、尚未决策或存在冲突的事项，才列入 Unknowns / Questions，并说明证据。

## 工作规则

1. 第一阶段只读审计，不修改任何源码、配置、数据库、锁文件或客户端配置。
2. 不得因为旧代码已有某种模块、表或接口，就把它当成 V3 必须保留的设计。
3. 不得用“复用成本低”作为唯一复用理由；必须评估边界、测试、耦合、安全和长期维护成本。
4. 所有结论必须引用真实文件路径、符号名、调用关系或测试证据；禁止根据文件名猜测实现。
5. 无法确认的内容标记 `Unknown / Needs Runtime Verification`，不得推断为已支持。
6. 对不兼容项提出建议，但不得自行修改目标蓝图。若认为蓝图需要变化，单独写 Design Change Proposal。

## 审计任务

### A. 技术资产盘点

盘点前端、Tauri、Rust、数据库、网络/协议、Secret Store、文件系统适配、测试、构建和发布工具。

### B. 业务能力盘点

对 Source、Credential、Provider Model、Unified Model、Credential Access、Routing、Gateway、Client Adapter、Config Target、Sync、Activity 分别标记：Implemented / Partial / Missing / Unknown。

### C. 资产分类

每个可识别模块按以下四类给出唯一首选建议：

- `Adopt`：边界清晰、职责符合目标、测试与安全证据充分，可直接复用。
- `Wrap`：功能可用但接口/内部结构不符合目标，需要隔离封装。
- `Rewrite`：业务模型、耦合、可靠性或安全设计不符合目标，应按新架构重做。
- `Drop`：无产品价值、重复或会增加风险，应退役。

每项必须列出：证据、与目标文档的差距、复用收益、重构成本、风险、测试缺口和建议。

### D. 数据与用户资产评估

只读检查现有数据结构和客户端配置格式，识别可能需要迁移的数据。不得自动迁移或修改真实配置文件。提出 Import Adapter 映射表、冲突处理和回滚方案。

### E. 风险评估

至少审查：Secret 泄露路径、Gateway 默认监听与鉴权、模型访问关系准确性、流式请求重试、路径探测歧义、配置写入原子性、并发写入、日志隐私、数据迁移失败恢复。

## 输出文件

在 `docs/migration/CURRENT-STATE-ASSET-AUDIT.md` 生成审计报告（这是本次只读审计唯一允许新增/修改的文件），结构：

1. Executive Summary
2. Repository / Runtime Map
3. Stack & Infrastructure Inventory
4. Capability Matrix（按 Source、Credential、Provider Model、Unified Model、Credential Access、Routing、Gateway、Client Adapter、Config Target、Sync、Activity 共 11 个领域对象/能力）
5. Adopt / Wrap / Rewrite / Drop Decision Matrix
6. Data & Client Config Migration Assessment
7. Security & Reliability Findings（按严重程度）
8. Test Coverage & Verification Gaps
9. Recommended Migration Slices（仅计划，不实施）
10. Unknowns / Questions
11. Design Change Proposals（如有，必须与资产评估分开）

## 评估特别注意

- 验证 `public_model_id` 唯一性、Route Candidate 到 Unified Model 的绑定约束、Credential / Source evidence revision。
- 检查 Credential rotation / disable 对运行时快照和新请求的即时影响。
- 检查 `Client Route Assignment`、托管归属识别、Sync Journal、替换后回执缺失协调和 Restore Preview。
- 个人本机桌面端以 ADR-005 的 SQLite 凭据存储作为目标基线；检查目录/数据库权限、普通 DTO/日志脱敏和备份敏感性，不得建议未经确认切回 OS Secure Store。
- 首个 V3 Preview 的支持范围以 ADR-011 为准；WorkBuddy 与 CodeBuddy 的具体 Edition / Build / Config Target 必须分别在真实测试记录中填写；不要从旧实现或格式相似推定兼容矩阵。

## 最终限制

完成报告后停止。不要创建分支、不要提交代码、不要自动修复、不要迁移数据，也不要因为发现旧代码差异而直接改写 V3 蓝图。等待产品/架构负责人审阅并批准资产分类和迁移切片后再进入实施阶段。
