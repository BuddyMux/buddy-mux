# BuddyMux V3 Blueprint — Review 1.1 Changelog

本次依据 `buddymux-v3-blueprint-review.md` 修订。

- 统一 `public_model_id` 唯一、大小写敏感、精确匹配规则。
- 加入 Route Candidate → Provider Model → Model Binding → Route Unified Model 一致性约束。
- 拆分 Credential 启停意图、连接健康、模型发现、调用验证和证据版本/有效期；完整发现缺失不清除调用历史，明确拒绝不因重新发现而清除。
- 增加空库创建 Unified Model、手工录入 Model ID、绑定当前修订的一次性首次真实请求授权；授权在上游请求前消费，暂态失败不自动重用。
- 定义 Desired / Active / Last-good Runtime Revision 与异常重启行为。
- 新增持久化 Client Route Assignment 和 Desired / Last Applied / Observed 三态。
- 引入 Client Adapter 文件所有权分类、托管冲突阻断、停止管理与清理分离。
- 引入写入前 Sync Journal、指纹协调、回执缺失恢复和受保护 Restore Preview。
- 当时曾建议发行构建采用 OS Secure Store；该历史建议已由后续用户确认的 SQLite 本机凭据决定取代，现行规则见 ADR-005。
- 当时建议单一 WorkBuddy 构建作为 Preview；该历史建议已由后续确认的 WorkBuddy + CodeBuddy 分别实测决定取代，协议与流式验收原则保留。
- 补全 IPC / Query / Command、分页、事件顺序、能力 provenance 与客户端归因 unknown 规则。
- 将安全验收红线措辞改为明确的禁止发布条件。
