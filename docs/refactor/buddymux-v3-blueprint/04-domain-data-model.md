# BuddyMux V3 — Domain Model & Database Design

> 目标：定义稳定的业务概念与约束。逻辑模型先于物理表；字段类型和索引可在 ADR/实现阶段细化。

## 1. 领域分区（Bounded Contexts）

1. **Source Context**：Source、Provider Driver、Credential。
2. **Catalog Context**：Provider Model、Unified Model、Model Alias、Credential Access。
3. **Routing Context**：Route Policy、Route Candidate、模型 ID 映射和 readiness。
4. **Gateway Context**：Gateway Instance、Local Auth Credential、Runtime Revision、Request Trace。
5. **Client Context**：Client Adapter、Client Installation、Config Target、Sync Execution、Backup、Receipt。
6. **Operations Context**：Operation、Audit Event、Diagnostic Artifact。

这些是逻辑边界，不要求首版拆成独立进程或独立数据库。

## 2. 核心实体

### Source

代表一条上游接入配置。字段：

- `id`：稳定 ID。
- `name`：用户显示名。
- `driver_id`：Provider Driver 注册标识。
- `base_url`：端点地址。
- `protocol_profile`：协议方言/版本配置。
- `status`：active / disabled / needs_attention。
- `created_at` / `updated_at`。

约束：Source 是多个 Credential 的归属边界。若不同 Credential 必须使用不同 Base URL，应拆成不同 Source，避免同一 Source 内端点语义不一致。

### Credential

代表一个独立的上游访问身份。

- `id`、`source_id`、`display_name`（可空，由系统生成显示名）。
- `auth_mode`：bearer / api_key_header / custom / none 等由 Driver 支持的枚举。
- `secret_ref`：Secret Store 引用；No Auth 时为空。
- `fingerprint`：用于识别/掩码展示的非 Secret 指纹，不可反推出密钥。
- `status`：active / disabled / invalid / unknown。
- `last_tested_at`、`last_test_result`。

约束：密钥值不进入 SQLite 普通字段，不进入列表 DTO。No Auth 仍可以有一个 Credential 记录，以便模型发现/访问关系表达统一。

### Provider Model

代表某个 Source 暴露的真实上游模型实例。

- `id`、`source_id`、`upstream_model_id`。
- `display_name`、`raw_metadata`（经过大小/敏感字段过滤）。
- `first_seen_at`、`last_seen_at`。
- `availability_status`：unknown / discovered / verified / unavailable。

唯一性：`(source_id, upstream_model_id)`。不要用全局模型名作为唯一键。

### Unified Model

BuddyMux 面向用户和下游客户端的逻辑模型条目。

- `id`、`canonical_key`、`display_name`。
- `description`、`capabilities`（仅存有证据的能力）。
- `normalization_status`：unreviewed / confirmed / split_required。
- `created_at`、`updated_at`。

Unified Model 与 Provider Model 是显式映射关系。两个上游 ID 相同并不自动证明能力、上下文长度或行为一致；系统可建议归一化，用户确认后建立映射。

### Model Binding

`provider_model_id` 与 `unified_model_id` 的关联。允许同一 Unified Model 关联多个 Provider Model；同一 Provider Model 首版只绑定一个 Unified Model，未来如需多视图映射，应通过别名/虚拟模型扩展，而不是默默多重归属。

### Credential Access

表达某 Credential 是否能访问某 Provider Model。

字段：`credential_id`、`provider_model_id`、`discovery_run_id`、`discovered_at`、`verification_status`、`last_verified_at`、`last_error_code`。

验证状态：
- `discovered`：出现在该凭证的模型列表中。
- `verified`：通过指定的最小调用或明确验证流程。
- `failed`：已验证失败，并记录错误类别。
- `unknown`：没有证据。
- `revoked_or_disabled`：凭证或关系已禁用。

关键规则：`/models` 返回模型只能建立 discovered 证据；不能自动标记为 verified。

### Route Policy

定义下游 model ID 的解析规则。

- `id`、`public_model_id`（客户端请求的模型 ID）、`unified_model_id`。
- `strategy`：primary_only / ordered_fallback（首期只实现其中经过验证的策略）。
- `status`：draft / ready / blocked / disabled。
- `revision`、`created_at`、`updated_at`。

### Route Candidate

某 Route Policy 下的一个执行候选。

- `id`、`route_policy_id`、`provider_model_id`、`credential_id`。
- `priority`、`enabled`。
- 可选 `constraint`（例如协议能力限制）。

复合约束：Candidate 所引用的 Credential 必须属于 Provider Model 所属 Source；且存在有效 Credential Access 关系。不可绕过此约束强行路由。

### Gateway Settings / Local Gateway Credential

Gateway Settings 保存 loopback host、port、协议入口开关等非 Secret 配置。Local Gateway Credential 保存本地客户端访问 Gateway 的密钥引用/轮换元数据，与上游 Credential 完全独立。

### Client Adapter

定义一个客户端产品或配置格式适配器。

字段：`id`、`name`、`config_format`、`supported_capabilities`、`support_status`、`adapter_version`。

支持状态必须细分：adapter_implemented、path_preset_supported、write_verified、client_refresh_verified、runtime_verified。

### Client Installation

某客户端产品在本机的安装/配置实例，可包含 Edition、安装目录、检测结果和检测时间。不要把国内版/国际版是否共享配置路径，简化成未经验证的结论。

### Config Target

一份实际配置文件或配置存储目标。

字段：`id`、`installation_id`、`target_kind`、`path`、`path_source`（preset/manual/detected）、`last_detected_at`、`last_fingerprint`、`user_confirmed`。

同一个 Installation 可有多个 Config Target。路径预设与配置格式 Adapter 分离。

### Sync Execution / Backup / Receipt

- Sync Execution：一次预览/应用任务的生命周期。
- Backup：写入前的目标文件备份及其校验信息。
- Receipt：最终结果、写入的 Target、前后指纹、备份位置、验证等级、时间和恢复入口。

### Operation / Activity Event

Operation 表示长任务；Activity Event 表示可追踪事件。Gateway Request Trace 是特殊的请求链路记录，需控制保留期。

## 3. ER 关系图

```mermaid
erDiagram
  SOURCE ||--o{ CREDENTIAL : owns
  SOURCE ||--o{ PROVIDER_MODEL : exposes
  CREDENTIAL ||--o{ CREDENTIAL_ACCESS : has
  PROVIDER_MODEL ||--o{ CREDENTIAL_ACCESS : accessible_through
  PROVIDER_MODEL ||--o| MODEL_BINDING : normalized_as
  UNIFIED_MODEL ||--o{ MODEL_BINDING : groups
  UNIFIED_MODEL ||--o{ ROUTE_POLICY : targeted_by
  ROUTE_POLICY ||--o{ ROUTE_CANDIDATE : contains
  PROVIDER_MODEL ||--o{ ROUTE_CANDIDATE : executes_as
  CREDENTIAL ||--o{ ROUTE_CANDIDATE : authenticates_with
  CLIENT_ADAPTER ||--o{ CLIENT_INSTALLATION : identifies
  CLIENT_INSTALLATION ||--o{ CONFIG_TARGET : has
  CONFIG_TARGET ||--o{ SYNC_EXECUTION : receives
  SYNC_EXECUTION ||--o| CONFIG_BACKUP : creates
  SYNC_EXECUTION ||--o| SYNC_RECEIPT : emits
  OPERATION ||--o{ ACTIVITY_EVENT : emits
```

## 4. 逻辑表设计建议

| 表 | 关键约束 / 索引 |
|---|---|
| `sources` | unique name 可选按用户体验决定；index driver/status |
| `credentials` | FK source；index source/status；Secret 只存 ref |
| `provider_models` | unique(source_id, upstream_model_id) |
| `unified_models` | unique(canonical_key)；canonical_key 需可重命名策略 |
| `model_bindings` | unique(provider_model_id)（首版） |
| `credential_access` | unique(credential_id, provider_model_id)；index status |
| `route_policies` | unique(public_model_id)（若不支持按客户端覆盖）；index unified_model_id/status |
| `route_candidates` | unique(route_policy_id, priority)；FK + 应用层一致性验证 |
| `client_adapters` | unique(id) |
| `client_installations` | index adapter_id/status |
| `config_targets` | index installation_id/path；路径规范化后防重复 |
| `sync_executions` | index target_id/created_at/status |
| `config_backups` | index execution_id；保留 hash / size / storage path |
| `sync_receipts` | unique(execution_id) |
| `operations` | index status/created_at/subject_id |
| `activity_events` | index occurred_at/kind/trace_id；设置 retention |
| `gateway_request_traces` | index started_at/public_model_id/outcome/trace_id；设置 retention |

## 5. 关键完整性规则

1. Credential 必须属于一个 Source。
2. Provider Model 必须属于一个 Source。
3. Credential Access 只能引用同一 Source 下的 Credential 和 Provider Model。
4. Route Candidate 的 Credential 必须有对应 Provider Model 的有效 Access 证据。
5. 被 Route Policy 引用的 Credential 不允许无提示删除；先要求禁用、替换或明确删除路由。
6. Model Binding 改动必须检查所有 Route Policy 与 Client Mapping 的影响。
7. Config Target 写入必须基于预览时记录的文件指纹；目标发生变化则 Diff 失效。
8. Sync Receipt 不可覆盖历史记录；恢复行为生成新的 Operation / Receipt。
9. Secret 永不写入业务表、普通审计字段和导出包。
10. 状态字段需要定义状态转换，不允许任意字符串。

## 6. 发现与归一化

模型发现是一批可重复执行的事实采集：`Discovery Run` 记录来源、Credential、时间、结果和错误。Provider Model upsert 按 Source + upstream ID 幂等。Credential Access upsert 为 discovered，不自动覆盖已有 verified 状态为较低状态。

模型去重分三层：

- **同一 Source 的同一 upstream ID**：确定性去重。
- **不同 Source 的相同/相似名称**：只产生匹配建议。
- **Unified Model 合并**：需要用户确认或明确可信映射规则，并记录审计事件。

## 7. 删除与停用语义

- Source 删除前检查 Credential、Provider Model、Route 和 Activity 引用；默认采用归档/禁用，而非级联硬删除。
- Credential 停用后 Route Readiness 立即重新计算。
- Credential 删除前 Secret Store 引用安全清理；若仍被路由引用，必须先解决引用。
- Unified Model 删除前检查 Route Policy、Model Binding、Client Mapping。
- Config Target 移除不删除目标文件。

## 8. 迁移策略原则

目标数据库 Schema 从此模型独立设计。后续若需要从旧数据库迁移，应建立一次性 Import/Compatibility Adapter：先读取、映射、报告冲突，由用户确认后写入新 Schema。不得让新领域模型永久携带旧字段和旧表名以维持兼容。

## 9. 数据模型验收用例

- 一个 Source 下有两把 Key；各自发现不同模型。
- 两把 Key 发现同一 Provider Model，Access 关系分别保存。
- 两个 Source 提供相同 upstream ID，不自动当作同一个 Provider Model。
- 两个 Provider Model 经确认后归一到一个 Unified Model。
- 一个 Credential 被禁用后，依赖它的 Route 变为 blocked，不能继续显示 ready。
- No Auth Source 能完成发现与路由，但没有 Secret 引用。
- 从配置预览到写入期间文件变化，写入被阻止并要求重新 Diff。
