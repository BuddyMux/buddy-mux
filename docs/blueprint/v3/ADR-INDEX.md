# BuddyMux V3 — Architecture Decision Records

> ADR（Architecture Decision Record）记录影响多个模块、具有长期约束力的架构决策。
> 本目录的决策以 BuddyMux V3 Greenfield 目标为依据，不因旧代码当前实现而改变。

## 决策状态

- **Accepted**：作为 V3 目标设计基线，实施时必须遵守。
- **Accepted（Preview）**：对技术预览有效；其他平台/后续版本需另行扩展。
- **Deferred**：明确后置，不得被实现者自行提前加入首发范围。

## ADR 清单

| ADR | 决策 | 状态 |
|---|---|---|
| [001](adr/ADR-001-modular-monolith-and-runtime-boundaries.md) | 模块化单体与运行边界 | Accepted |
| [002](adr/ADR-002-model-identity-and-access-evidence.md) | 模型身份、显式归一化与访问证据 | Accepted |
| [003](adr/ADR-003-first-use-verification-and-explicit-consent.md) | 未验证模型首次调用与明确授权 | Accepted |
| [004](adr/ADR-004-runtime-revisions-and-credential-revocation.md) | Gateway 运行版本与凭证撤销闸门 | Accepted |
| [005](adr/ADR-005-local-sqlite-credential-storage.md) | 本机 SQLite 凭据存储与备份保护 | Accepted（个人本机桌面端） |
| [006](adr/ADR-006-openai-chat-completions-protocol-profile.md) | 首发 Chat Completions 协议与流式语义 | Accepted（Preview） |
| [007](adr/ADR-007-client-assignment-and-ownership.md) | 客户端分配与配置归属 | Accepted |
| [008](adr/ADR-008-config-file-transaction-and-recovery.md) | 配置文件事务与恢复 | Accepted（macOS Preview） |
| [009](adr/ADR-009-ipc-operations-and-event-consistency.md) | IPC、长任务与事件一致性 | Accepted（契约原则和受限工具链，生产采用须满足 Blueprint 05 §18） |
| [010](adr/ADR-010-privacy-and-retention.md) | 活动诊断、隐私与保留策略 | Accepted（默认值） |
| [011](adr/ADR-011-technical-preview-scope-and-release-gates.md) | 技术预览范围与正式替代门槛 | Accepted（Preview Scope） |
| [012](adr/ADR-012-model-capability-auto-enrichment.md) | 模型能力元数据自动补全与用户修正 | Accepted |

## 跨 ADR 不变量

1. 公开 `public_model_id` 只由 Route Policy 声明，并全局唯一、区分大小写、精确匹配。
2. 每个 Route Candidate 必须绑定属于 Route Unified Model 的 ProviderModel，并有同 Source 的 Credential Access。
3. 模型发现不等于调用验证；首次未验证请求必须使用有范围、有期限、一次性消费的显式授权。
4. Desired、Active、Last-good 和 Desired Run State 不能合并成一个状态字段。
5. Credential Revocation Gate 的优先级高于任何旧 Runtime Snapshot。
6. 客户端用户分配持久化；Desired / Last Applied / Observed 必须分开。
7. 配置 Apply / Restore 都是可预览、可确认、可备份、可协调的事务；不确定状态不自动覆盖。
8. 个人本机桌面端凭据按已确认决定存于 SQLite；不依赖 OS Secure Store，且明确说明本机/备份敏感性。
9. SSE、Tool Call 增量和 Cancellation 是基础协议能力；自动 Fallback 不属于首发。
10. Prompt / Response 默认不持久化；无法证明客户端身份时标记 unknown。

## 明确后置（Deferred）

具体 crate、HTTP/SQLite 库、Rust async Runtime、Schema 代码生成工具属于实现选型，按 Roadmap 的技术 Spike 决定；不得改变已 Accepted 的模块与安全契约。

- 自动跨 Credential Fallback、轮询、负载均衡、智能成本调度。
- Responses API、Anthropic Messages、Embeddings、Image / Audio 等额外协议端点。
- Windows / Linux 凭据目录权限、备份与文件事务行为，需各自验收后才声明支持。
- 远程 Gateway、云同步、MCP / Skills / Prompt 生态。

## 冻结门槛

完成文档一致性检查，并按以下已确认产品决定作为首发基线：

1. 已确认：保存、添加凭据、刷新目录不触发推理；模型测试由用户主动发起；也可选择一次性首次真实请求授权，并明确提示潜在费用、实际 Prompt 上送对象。
2. 已确认：技术预览兼顾 WorkBuddy 与 CodeBuddy 的兼容验证，具体 Edition / Build / Target 分别实测后才能声明支持。
3. 已确认：个人本机桌面端沿用 SQLite 凭据存储，不默认使用 Secure Store / Keychain；备份保护与恢复不依赖 Secure Store，且须明确披露敏感性和限制。
4. 已确认：发现/验证证据显示时间和过期提示；单凭经过 30 天不得判模型不可用或阻断新请求/运行中路由。凭据、端点或关键协议配置变化仍立即使旧证据失效。
5. ADR-010 的活动/备份保留值作为可调整的本地默认值，不作为阻塞冻结的产品问题。

冻结后才执行旧代码只读资产评估。任何与旧实现的差距只能形成 Adopt / Wrap / Rewrite / Drop 资产结论，不能静默改变本蓝图。
