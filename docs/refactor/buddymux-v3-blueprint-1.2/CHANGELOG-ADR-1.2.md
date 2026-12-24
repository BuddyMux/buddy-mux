# Changelog — Review Revision 1.2 / ADR 初稿

日期：2026-12-23

## 新增

- 新增 ADR-001：模块化单体与 Control Plane / Data Plane 运行边界。
- 新增 ADR-002：模型身份、显式归一化、Credential Access 证据和候选完整性不变量。
- 新增 ADR-003：管理侧模型测试与一次性首次真实调用授权。
- 新增 ADR-004：Desired / Active / Last-good / Desired Run State、原子快照发布和 Credential Revocation Gate。
- 新增 ADR-005：个人本机 SQLite 凭据存储、数据库敏感性、凭据事务与备份保护；明确不默认使用 Keychain / Secure Store。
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

## 已确认产品决定修订

- 首次真实调用：保存/添加凭据/刷新目录不发推理；模型测试主动点击；可选一次性首次请求授权，明确费用与上游目标。
- 技术预览：WorkBuddy 与 CodeBuddy 均纳入验证，按构建逐项声明支持。
- Gateway：运行中保存有效配置后台自动尝试应用；应用失败显示未生效，客户端配置写入仍独立预览确认。
- 协议：补充 `GET /v1/models`、未知字段安全透传/警告/必要拒绝和 DeskDive 风格互通验收。
- IPC：补齐 Source revision、凭据更新/轮换 expected revision 和模型测试费用确认字段。

## ADR 细化

- 明确 Preview 模型证据提示阈值：发现 24 小时、调用验证 30 天仅用于显示新鲜度提示；经过时间本身不阻断路由，版本变化仍立即使证据失效。
- 明确 primary_only 恰好一个启用 Primary Candidate。
- 调整 Sync Journal 顺序：先持久化写入意图，再创建/验证备份并回填备份引用，确保备份之前中断也可识别操作阶段。
- 将 Roadmap 阶段 0 从“编写 ADR”改为“批准 ADR + 技术 Spike + 锁定实测客户端构建”。

- 将旧代码资产审计 Prompt 更新为读取 ADR-001 至 ADR-011，并删除过时的“ADR Required”状态判断。
- 将 System Architecture 中旧的“待建 ADR 清单”替换为已完成 ADR 索引及未锁定的具体实现选型清单。
- 将 README 冻结状态改为已确认产品决定落实后的一致性复审；WorkBuddy 与 CodeBuddy 构建分别实测。
