# Changelog — Review Revision 1.2 / ADR 初稿

日期：2026-12-23

## 新增

- 新增 ADR-001：模块化单体与 Control Plane / Data Plane 运行边界。
- 新增 ADR-002：模型身份、显式归一化、Credential Access 证据和候选完整性不变量。
- 新增 ADR-003：管理侧模型测试与一次性首次真实调用授权。
- 新增 ADR-004：Desired / Active / Last-good / Desired Run State、原子快照发布和 Credential Revocation Gate。
- 新增 ADR-005：macOS Keychain、Secret Store Port、SQLite 协调补偿、历史 Secret 迁移和加密备份。
- 新增 ADR-006：OpenAI Chat Completions、SSE、Tool Call 增量、Cancellation 与无自动 Fallback。
- 新增 ADR-007：持久化 Client Route Assignment、Desired / Last Applied / Observed 与 Adapter ownership。
- 新增 ADR-008：Config Target 锁、Sync Journal、指纹协调、原子替换和 Restore 事务。
- 新增 ADR-009：IPC 契约、Operation、事件序列和 Revision 并发控制。
- 新增 ADR-010：最小化诊断数据、身份归因和初始保留策略。
- 新增 ADR-011：技术预览范围及正式替代版本发布门槛。
- 新增 ADR Index 和 Decision Log，集中记录跨 ADR 不变量、延后能力及待产品确认假设。

## 修订

- README 更新为 Review Revision 1.2，加入 ADR 目录和冻结条件。
- REVIEW-RESOLUTION 加入 ADR 完成情况，并把冻结条件改为产品假设确认 + 一致性复审。
- Roadmap 阶段 0 指向 ADR Index / Decision Log。

## 重要声明

本次只更新全新 V3 目标蓝图；没有进行旧代码审计，没有改变用户本地项目，也没有声称已通过真实客户端或操作系统安全存储的实机验证。

## ADR 细化

- 明确 Preview 模型证据新鲜度默认值：发现证据 24 小时、调用验证证据 30 天；到期需要重新验证，不后台隐式发起付费请求。
- 明确 primary_only 恰好一个启用 Primary Candidate。
- 调整 Sync Journal 顺序：先持久化写入意图，再创建/验证备份并回填备份引用，确保备份之前中断也可识别操作阶段。
- 将 Roadmap 阶段 0 从“编写 ADR”改为“批准 ADR + 技术 Spike + 锁定实测客户端构建”。

- 将旧代码资产审计 Prompt 更新为读取 ADR-001 至 ADR-011，并删除过时的“ADR Required”状态判断。
- 将 System Architecture 中旧的“待建 ADR 清单”替换为已完成 ADR 索引及未锁定的具体实现选型清单。
- 将 README 冻结确认项数量从四项更新为五项。
