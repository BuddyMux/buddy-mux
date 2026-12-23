# BuddyMux V3 — ADR 决策日志

本日志记录决策背后的推荐项、代价和仍需产品负责人知情的边界。除非条目标明 Deferred，ADR-INDEX 中状态为 Accepted 的规则用于 V3 设计与实现。

| 主题 | 推荐决策 | 重要代价 / 说明 |
|---|---|---|
| 架构形态 | 本地模块化单体，Control Plane / Data Plane 逻辑分离 | 不首期拆微服务；模块边界通过 Ports 与契约保障 |
| 未验证模型 | 默认不可直接 Ready；可显式做管理侧测试，或签发一次性首次请求授权 | 可能计费；授权一次性消费，即使超时也不复用 |
| 模型归一化 | 跨 Source 不自动合并 | 多一步确认，避免不同能力的同名模型被错误混同 |
| 凭证安全 | macOS Preview 使用 Keychain，Secure Store 故障 fail-closed | 不提供明文兼容回退；其他平台需独立实现 |
| 证据新鲜度 | Preview 默认发现证据 24 小时、调用验证证据 30 天 | 到期需要重验；不后台隐式发起付费请求 |
| Gateway 生命周期 | Desired / Active / Last-good / Run Intent 四态 | 保存成功不代表已应用；用户需要看懂“已保存但未生效” |
| 凭证撤销 | Revocation Gate + 持久化 intent + 启动前协调 | 增加日志/锁/恢复复杂度，换取旧快照不能绕过撤销 |
| 流式协议 | Chat Completions SSE + Tool Call delta + cancellation 纳入预览 | 不支持的协议/字段必须明确拒绝，不静默丢弃 |
| 自动 Fallback | 延后 | 需要幂等性、费用、副作用与响应提交边界的独立设计 |
| 客户端文件 | Manifest 证明托管归属；未知/冲突停止写入 | 某些格式可能只能检测和预览，不可安全写入 |
| 文件恢复 | Sync Journal + hash reconciliation；Restore 重新 Preview | 无法判定时交给用户，不盲目覆盖 |
| 诊断数据 | 最小元数据、默认无 Prompt / Response | 极少数故障需要额外的用户主动诊断 |
| Preview 范围 | macOS Apple Silicon、WorkBuddy 单一实测构建、单 Source 双 Credential、Primary-only | 不代表 CodeBuddy 或其他客户端正式兼容 |

## 需要产品负责人最终知情确认的假设

这些决策不阻止 ADR 初稿完成，但在进入技术预览开发前应作为冻结确认项：

1. 一次性首次调用授权是否符合期望 UX（推荐默认关闭、用户显式打开）。
2. 首发技术预览先验证 WorkBuddy，而不是同时承诺 WorkBuddy + CodeBuddy。
3. 本机 Secure Store 故障时宁可拒绝使用需要 Secret 的来源，也不降级保存明文。
4. 默认 Trace 保留 30 天、Operation/安全事件 90 天、Receipt 180 天；Target Backup 默认 10 份/30 天且不删除恢复点。
