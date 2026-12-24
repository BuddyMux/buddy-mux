# ADR-002 — 模型身份、显式归一化与访问证据

- 状态：**Accepted**
- 决策日期：2026-12-23
- 影响文档：01、02、03、04、05、06、08

## 背景

不同 Source 可能暴露同名模型；同一 Source 下不同 Credential 的可访问模型也可能不同。模型发现只证明某次目录响应包含一个 ID，不证明该身份当前能成功调用它。

## 决策

### 1. 三层模型身份

- `ProviderModel`：唯一键为 `(source_id, upstream_model_id)`，保留上游原始 ID 和来源。
- `UnifiedModel`：BuddyMux 的逻辑目录实体，可关联多个 ProviderModel。
- `public_model_id`：下游客户端请求的模型 ID，在 Gateway 命名空间内全局唯一、区分大小写、按完整字符串精确匹配。

`display_name` 只用于展示，修改显示名不改变 `public_model_id`。

### 2. 归一化必须显式

同名、相似名或相同字符串只能产生归一化建议，不能自动建立跨 Source Binding。用户确认后建立 `ModelBinding`，记录操作者、时间、理由和变更前后关系。一个 ProviderModel 首版最多绑定一个 UnifiedModel。

### 3. Credential Access 是独立证据，不是模型属性

访问关系以 `(credential_id, provider_model_id)` 为键。至少分开记录：

- Credential 用户意图：enabled / disabled / revocation_pending。
- 鉴权健康：unknown / healthy / invalid / transient_error。
- 目录发现事实：last_seen_run、last_seen_at、complete_run_not_seen。
- 模型调用验证：untested / succeeded / denied / transient_failure。目录是否发现模型由独立的发现事实表达，不混入调用验证状态。
- 证据版本与时间：credential_revision、source_connection_revision、auth_profile_revision、driver_contract_version、discovered_at、last_access_tested_at、可选 revalidation_suggested_at。访问证据新鲜度由当前修订与提示阈值计算；不使用硬性 expires_at。单次首次调用授权自己的 expires_at 仍保留。

某个 Key 的发现或验证结果不得推断给同 Provider 的其他 Key。

### 4. 证据更新规则

- `/models` 返回模型只记录 `discovered`，不自动升级为 `verified`。
- 只有完整成功的发现批次才可记录 `not_seen_in_latest_complete_run`；失败、取消、超时的批次不得批量删除关系。
- 401/明确无效凭证、403/明确模型拒绝等确定性拒绝单独记录；429、超时、连接错误作为暂态失败，不推断永久无权。
- Credential Secret 轮换、Source Base URL / 认证配置变更、影响鉴权身份的协议配置变更，会使旧访问证据失效；只改显示名不失效。
- 发现与调用验证证据必须记录发生时间；UI 可显示新鲜度提示和建议重新验证时间。初始展示阈值可按 24 小时（发现）与 30 天（调用验证）提示，但不是可用性硬门槛。
- 证据经过展示阈值后标记为 `revalidation_suggested` / “建议重新验证”，保留历史；单凭时间经过不得阻断新请求、撤销已发布 Route 或令运行中 Route 不可用。只有 Credential、Source 端点、认证身份或影响请求语义的关键协议配置修订变化，才使相关证据标记为 `invalidated_by_revision` 并要求重新验证。过期提示不得后台隐式发起付费请求。
- Provider Model 的能力元数据必须有 provenance。Primary-only 路由只投影其实际候选的能力；未来多候选策略投影所有可选候选能力的交集，不得取并集。

首发 `primary_only` 必须恰好有一个启用的 Primary Candidate；禁用、删除或失去访问资格后 Route 立即变为 blocked，不自动寻找别的 Key。

## 路由完整性不变量

每个 Route Candidate 必须同时满足：

1. Candidate 的 ProviderModel 通过 Binding 关联到该 Route Policy 指定的 UnifiedModel。
2. Credential 与 ProviderModel 属于同一个 Source。
3. Credential Access 存在且满足当前策略的证据门槛。
4. Credential 未禁用、未撤销，且 Source / Driver / 协议能力匹配。

Route 发布前在事务内再次校验这些条件。

## 后果与权衡

- 用户能追溯模型来自哪里、哪把 Key 具备访问证据。
- 模型合并需要一次明确操作，减少错误路由风险，但增加初次整理步骤。
- 访问证据要随 Credential / Source 修订版本管理，不能只保存一个 `is_available` 布尔值。

## 验收

- Source A 与 Source B 都暴露 `model-x`，但分别保留 ProviderModel 实例。
- 两个 ProviderModel 只有在用户确认后才归一到同一个 UnifiedModel。
- Credential A 验证成功不改变 Credential B 的访问状态。
- Credential 轮换后旧验证证据不能继续使 Route Ready。
- 发现或调用证据超过展示阈值时显示重新验证提示，但不单独阻断路由；关联凭据、端点或关键协议配置修订变化时必须失效。
- Credential 只访问 Model Y 时，不能作为 Model X 的 Route Candidate。
