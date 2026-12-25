# BuddyMux V3 — ADR 决策日志

本日志记录已确认决策、推荐取舍及其代价。除非条目标明 Deferred，ADR-INDEX 中状态为 Accepted 的规则用于 V3 设计与实现；实现默认值不构成新的产品待确认项。

| 主题 | 推荐决策 | 重要代价 / 说明 |
|---|---|---|
| 架构形态 | 本地模块化单体，Control Plane / Data Plane 逻辑分离 | 不首期拆微服务；模块边界通过 Ports 与契约保障 |
| 未验证模型 | 默认不可直接 Ready；可显式做管理侧测试，或签发一次性首次请求授权 | 可能计费；授权一次性消费，即使超时也不复用 |
| 模型归一化 | 跨 Source 不自动合并；能力资料可按模型名称跨 Provider 复用 | 模型身份仍由 ADR-002 显式绑定；能力资料复用不创建 Model Binding |\n| 模型能力元数据 | Provider 缺少能力字段时，按模型名称自动查询外部资料；用户可字段级修正 | 接受自动匹配不完全准确；用户覆盖优先且不被自动刷新覆盖 |
| 凭证安全 | 个人本机桌面端沿用 SQLite 凭据存储 | 不默认使用 Keychain / Secure Store；本机数据库与备份按敏感文件保护，权限不等于加密 |
| 证据新鲜度 | 展示发现/验证时间与到期提示 | 30 天未调用本身不阻断可用路由；凭据、端点或关键协议配置变更立即使证据失效 |
| Gateway 生命周期 | Desired / Active / Last-good / Run Intent 四态 | Gateway 运行中保存有效配置自动后台应用；失败显示“已保存但未生效”，停止时不自启 |
| 凭证撤销 | Revocation Gate + 持久化 intent + 启动前协调 | 增加日志/锁/恢复复杂度，换取旧快照不能绕过撤销 |
| 流式协议 | Chat Completions SSE + Tool Call delta + cancellation 纳入预览 | 安全可保留的未知字段优先透传；语义不确定时警告，只有无法保真或违反安全约束才拒绝 |
| 自动 Fallback | 延后 | 需要幂等性、费用、副作用与响应提交边界的独立设计 |
| 客户端文件 | Manifest 证明托管归属；未知/冲突停止写入 | 某些格式可能只能检测和预览，不可安全写入 |
| 文件恢复 | Sync Journal + hash reconciliation；Restore 重新 Preview | 无法判定时交给用户，不盲目覆盖 |
| 诊断数据 | 最小元数据、默认无 Prompt / Response | 极少数故障需要额外的用户主动诊断 |
| Preview 范围 | macOS Apple Silicon；WorkBuddy 与 CodeBuddy 分别纳入兼容验证；单 Source 双 Credential、Primary-only | 各客户端的实际 Edition / Build / Target 分别实测；未验证构建不宣称兼容 |

## 已确认的产品决策与非阻塞默认值

以下产品口径已确认，必须在 ADR 与实施验收中保持一致：

1. 保存、添加凭据、刷新目录不发送推理请求；用户主动点击模型测试，或单独确认一次首次真实客户端请求。确认时说明潜在费用、上游来源及 Prompt 将发送到该上游。
2. 技术预览同时调查 WorkBuddy 与 CodeBuddy；具体 Edition / Build / Config Target 分别完成实测后，才列为已支持。
3. 桌面端凭据默认沿用 SQLite 本机存储，不切回 Keychain / Secure Store；本机明文及备份敏感性须如实披露。
4. 30 天未验证只显示过期/建议重新验证，不单独判模型不可用或阻断新请求/已运行路由；凭据、端点或关键协议配置改变会立即使旧证据失效。
5. Trace、Operation/安全事件、Receipt 和 Backup 的保留期限可作为可调整默认值，不阻塞架构冻结。
