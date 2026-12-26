# BuddyMux V3 — Domain Model & Database Design

> Revision 1.1。目标领域模型独立于现有实现。逻辑模型先于物理表；状态、证据和运行版本不能压缩成单一健康字段。

## 1. 领域分区

1. **Source Context**：Source、Credential、Provider Driver、连接修订。
2. **Catalog Context**：Discovery Run、Provider Model、Unified Model、Model Binding、Credential Access、Capability Evidence。
3. **Routing Context**：Route Policy、Route Candidate、对外模型身份、Readiness。
4. **Gateway Context**：Local Gateway Credential、Desired / Active / Last-good Runtime Revision、Request Trace。
5. **Client Context**：Client Adapter、Installation、Config Target、Client Route Assignment、Sync Journal、Backup、Receipt。
6. **Operations Context**：Operation、Activity Event、Audit Event。

所有分区首期位于同一模块化单体和本地数据库中，不要求微服务化。

## 2. 核心实体与不变量

### 2.1 Source

一条上游接入定义，包含稳定端点与协议配置。关键字段：`id`、`name`、`driver_id`、`base_url`、`protocol_profile`、`enabled`、`connection_revision`、创建/更新时间。

`connection_revision` 在 Base URL、协议方言、认证传输规则或任何影响上游身份/请求语义的设置变更时递增；仅显示名变更不递增。一个 Source 内的 Credentials 共享此连接配置；需要不同端点或协议时建立不同 Source。

### 2.2 Credential

一份独立访问身份，字段：`id`、`source_id`、可选 `display_name`、`auth_mode`、SQLite 凭据表中的 Secret 关联、不可逆 `fingerprint`、`enabled`、`credential_revision`、`auth_health`、最近测试时间与结果。No Auth 仍可建立 Credential 记录，但没有 Secret 内容。

`credential_revision` 在 Secret 轮换或会改变身份的认证配置更新时递增；仅改显示名不递增。`enabled` 表示用户启停意图，`auth_health` 表示最近连接鉴权事实，两者不得合并。按已确认的个人本机方案，Secret 原文只允许存于应用私有 SQLite 凭据表；不得出现在普通 DTO、事件、日志或诊断导出中。

### 2.3 Discovery Run

一次独立模型发现事实，字段：`id`、`source_id`、`credential_id`、启动时捕获的 `source_connection_revision`、`credential_revision`、状态、开始/完成时间、分页完整性、发现数量、错误类别和取消信息。只有成功且完整遍历的批次，才能用于标记模型“本次未出现”；部分失败/取消不能批量清除既有访问关系。

### 2.4 Provider Model

某 Source 暴露的原始上游模型实例，字段：`id`、`source_id`、`upstream_model_id`、`display_name`、`origin`（discovered / manual）、安全过滤后的元数据、首次/最近发现时间。唯一键为 `(source_id, upstream_model_id)`。同一上游 ID 在不同 Source 是不同 Provider Model。

手工录入的模型必须标记 `origin=manual`，不能伪装成发现结果。

### 2.5 Unified Model

BuddyMux 的逻辑模型条目，字段：`id`、可变 `display_name`、可选描述、状态、创建/更新时间。Unified Model ID 稳定；显示名不作为路由身份。它可显式归一化多个 Provider Model，但不意味着这些上游实现拥有完全相同能力。

### 2.6 Model Binding

`provider_model_id` 到 `unified_model_id` 的显式关系。首版一个 Provider Model 只能绑定一个 Unified Model；一个 Unified Model 可包含多个 Provider Model。跨 Source 的同名/相似模型只生成建议，不自动合并。绑定、拆分、删除前必须检查 Route Policy 和 Client Route Assignment 的影响。

### 2.7 Credential Access 与证据有效性

访问关系的主键为 `(credential_id, provider_model_id)`，且 Credential 与 Provider Model 必须属于同一 Source。不要用一个枚举同时表示发现、鉴权、调用和启停；使用相互独立的事实字段：

| 维度 | 字段/状态 | 含义 |
|---|---|---|
| 发现事实 | `discovery_state` | unknown / discovered / absent_from_latest_complete_run |
| 调用事实 | `invocation_state` | untested / succeeded / denied / transient_failure |
| 用户与凭证控制 | 由 Credential `enabled`、Source `enabled` 决定 | 是否允许新请求使用 |
| 证据版本 | `source_connection_revision_at_evidence`、`credential_revision_at_evidence` | 证据由哪一版端点和凭证产生 |
| 时间与提示阈值 | `discovered_at`、`last_access_tested_at`、`last_invoked_at`、可选 `revalidation_suggested_at` | 区分目录发现、显式访问验证、实际调用与 UI 重验提示；提示阈值不决定路由资格 |
| 来源 | `last_complete_discovery_run_id`、`verification_method` | 发现批次与验证方式 |
| 访问授权 | 独立 `first_use_authorizations` 记录 | 用户是否明确批准一次未验证的真实请求；是否已消费 |

当前资格由应用层计算：Source 和 Credential 均启用、没有明确拒绝/撤销，且符合 Route 的首次请求策略。证据版本变化会使证据失效；单纯超过展示阈值只显示 `revalidation_suggested`，仍可按既有验证事实继续服务。旧版本证据保留供审计，但不得作为当前修订验证成功。

规则：
- `/models` 发现仅建立 `discovery_state=discovered`，不自动变成 `invocation_state=succeeded`。
- 模型验证成功必须绑定具体 Credential、Provider Model、Source Revision、Credential Revision、验证方式和时间。
- 密钥轮换、端点/认证身份/关键协议配置修订变化使旧证据标记为 `invalidated_by_revision`；单纯经过 24 小时/30 天提示阈值只标记 `revalidation_suggested`；显示名修改不影响证据。
- 迟到的 Discovery Run 若捕获版本与当前版本不一致，只能作为历史结果，不得恢复当前访问资格。
- 超时、限流、取消等暂态失败不等价于永久无权；它只更新调用健康事实，不把模型标记为 denied。显式鉴权拒绝或明确模型不存在可记录 `denied`；后续模型列表再次出现不能清除拒绝，必须由用户显式发起新的模型访问验证。
- 只有成功且完整的 Discovery Run 才能把模型标记为 `absent_from_latest_complete_run`。这不删除历史 Provider Model、Credential Access 或调用证据。未完整的发现任务不得推断 absent。
- UI 显示发现/验证时间，并可按发现 24 小时、调用验证 30 天作为提示阈值展示“较久未验证/建议重验”；阈值到期不改变调用资格，不阻断新请求或运行中 Route。Credential、Source 端点、认证身份或关键协议配置修订变化时，相关证据立即标记为 `invalidated_by_revision` 并须重新验证。不得因提示阈值到期后台发起付费重验。

### 2.8 Capability Evidence

能力元数据按 ADR-012 拆分为 `model_kind`（单选主要类别）、`input_modalities`、`output_modalities`、`tasks` 和 `features`；上下文长度、最大输出 Token 等数值限制独立维护。Provider 缺少字段时按规范化模型名称自动查询外部资料并缓存；同名模型可复用共享基础资料，但该名称复用不改变 Provider Model 身份、不创建 Model Binding。

有效能力按字段计算，优先级为：用户手工覆盖 > Provider-specific 声明 > 外部模型基础资料 > unknown。每个字段保留来源和原始值；用户只覆盖所编辑字段，自动刷新不得覆盖该字段，撤销覆盖后恢复自动计算。能力补全不触发推理请求、不改变 Credential Access 或调用验证状态。

Unified Model 不取不同 Provider Model 能力的并集；Route Candidate 投影其 Provider Model 的有效能力。Primary-only 首期直接按 Primary 事实投影；未来多候选策略使用所有可选候选的共同支持能力（交集）。能力仅用于分类、搜索、筛选、标签和兼容性提示，不用于 BuddyMux 智能选型或自动改写路由。

### 2.9 Route Policy — 对外模型身份

Route Policy 定义 Gateway 的对外模型 ID：`id`、`public_model_id`、`unified_model_id`、`strategy`、`status`、`revision`。

关键规则：
- `public_model_id` 全局唯一、区分大小写、完整字符串精确匹配；数据库按 binary/case-sensitive 语义唯一。
- 修改显示名称不改变 `public_model_id`。修改/重绑 Unified Model 必须重新验证所有 Candidate。
- 首个预览版本只实现 `primary_only`，必须且只能有一个启用 Primary Candidate。未实现策略不得通过 API/UI 创建。
- 未来策略类型可以预留，但不能宣称已支持。

### 2.10 Route Candidate — 同一逻辑模型约束

候选字段：`id`、`route_policy_id`、`provider_model_id`、`credential_id`、`role`（primary / fallback）、`priority`、`enabled`、`first_use_policy`（deny / allow_unverified_once）。`allow_unverified_once` 不是永久信任开关：必须先通过独立 IPC 产生一条绑定当前 Route / Source / Credential revision 的单次授权记录，且授权在第一次上游请求尝试前原子消费。

发布前同时验证：
1. Candidate Provider Model 具有 Model Binding，且绑定的 Unified Model 等于 Route Policy 的 Unified Model。
2. Credential 与 Provider Model 属于同一 Source。
3. Credential Access 对应当前 Source / Credential 修订。
4. Credential 和 Source 当前启用。
5. 协议能力满足该路由的请求入口要求。
6. 若调用证据为 untested，只有 `first_use_policy=allow_unverified_once` 且存在匹配当前 Route / Source / Credential revision 的、未消费的用户单次授权时，才允许首次真实请求；授权必须在向上游发出请求前原子消费。即使该次请求超时或暂态失败，也不自动重试、不复用授权；下一次尝试需要显式重新授权或先完成管理侧验证。

一个 Credential 能访问 Model Y，不代表可以被用来执行当前绑定 Model X 的 Candidate。

### 2.10.1 First-use Authorization — 首次真实请求单次授权

当 Credential Access 尚无当前修订的调用验证证据时，用户可在 Route Candidate 明确选择 `allow_unverified_once`，但这只是允许发起授权流程，不是永久放行。单次授权记录至少包含：`id`、`route_candidate_id`、`route_policy_revision`、`source_connection_revision`、`credential_revision`、`consent_notice_version`、`granted_at`、`expires_at`、`consumed_at`、`outcome`。

授权需绑定 Candidate ID、Route Policy 内容 revision、Source 与 Credential 的当前修订；任何相关内容修订变化、路由候选修改、用户撤销或到期都会使授权失效。Route Policy 的发布只激活该内容 revision 对应的 Runtime Revision，不递增 Route Policy 内容 revision，因此单纯发布不使刚授予的单次授权失效。Gateway 在发送上游请求前，以事务/原子 compare-and-set 消费授权。授权只覆盖一次上游请求尝试；取消、超时、限流或网络错误仍然消费授权，但不自动转化为 `denied`。用户再次尝试时，必须重新明确授权，或先通过独立的 `credential.testModelAccess` 建立当前修订的调用验证证据。所有授权事件可审计，但不得记录 Secret。

### 2.11 Gateway Runtime Revision

持久化 `desired_revision`、`active_revision`、`last_good_revision` 和 `desired_gateway_state`。Runtime Snapshot 记录 Route / Source / Credential 的 ID 与修订号，不存 Secret 明文。Credential 停用、撤销或轮换必须使旧快照中的对应候选对新请求立即失效。

### 2.12 Client Adapter / Installation / Config Target

- **Client Adapter**：客户端格式、字段语义、可安全托管范围、能力声明、版本和支持验证等级。
- **Client Installation**：本机客户端实例，edition / version 仅在能可靠识别时填充。
- **Config Target**：一个具体配置文件/配置位置，含路径来源、用户确认、规范化路径身份、最新文件指纹、上次观察时间。一个 Installation 可以有多个 Target。路径预设与配置格式分离。

Adapter 必须声明托管边界与冲突规则。不能无歧义识别归属的条目不得自动修改；未知字段必须保留。

### 2.13 Client Route Assignment

新增持久化实体，将 `config_target_id` 关联到稳定的 `route_policy_id`。字段：`id`、`config_target_id`、`route_policy_id`、`enabled`、`sort_order`、可选 `client_model_id_override`、版本化 `projection_options`、`revision`。

这表示用户希望某个目标暴露哪些路由，与临时 Sync Plan、上次写入内容和外部文件观察是不同事实。停止管理时保留还是删除分配必须有明确动作；禁用 Assignment 不等于删除客户端文件条目。

### 2.14 Sync Journal / Backup / Receipt

Sync Execution 在文件修改前创建 Journal，字段至少含 Operation ID、Target ID、规范化目标身份、原始指纹（支持 `file_absent`）、预期新指纹、备份引用、当前执行阶段和时间。

执行阶段：`intent_prepared` → `backup_verified` → `temp_written` → `replaced` → `post_write_verified` → `receipt_committed`；异常时可进入 `needs_reconciliation`。

Receipt 不可覆盖历史记录，记录最终状态、前后指纹、备份、验证等级和操作阶段。回执缺失时不得假定写入失败或成功，必须先协调核对。

### 2.15 Operation / Activity / Request Trace

Operation 表示可查询/可取消的长任务；Activity Event 表示审计和活动事实；Request Trace 表示一次 Gateway 请求。事件具备稳定顺序标识。客户端归因可为 `unknown`；共享 Gateway Key 不能证明客户端身份。默认不持久化 Prompt / Response。

## 3. ER 关系图

```mermaid
erDiagram
  SOURCE ||--o{ CREDENTIAL : owns
  SOURCE ||--o{ PROVIDER_MODEL : exposes
  CREDENTIAL ||--o{ DISCOVERY_RUN : executes
  SOURCE ||--o{ DISCOVERY_RUN : scopes
  PROVIDER_MODEL ||--o{ CREDENTIAL_ACCESS : has
  CREDENTIAL ||--o{ CREDENTIAL_ACCESS : grants
  CREDENTIAL ||--o{ FIRST_USE_AUTHORIZATION : authorizes
  PROVIDER_MODEL ||--o{ FIRST_USE_AUTHORIZATION : targets
  ROUTE_CANDIDATE ||--o{ FIRST_USE_AUTHORIZATION : scopes
  PROVIDER_MODEL ||--o| MODEL_BINDING : bound_as
  UNIFIED_MODEL ||--o{ MODEL_BINDING : groups
  PROVIDER_MODEL ||--o{ CAPABILITY_EVIDENCE : declares
  UNIFIED_MODEL ||--o{ ROUTE_POLICY : exposes
  ROUTE_POLICY ||--o{ ROUTE_CANDIDATE : contains
  PROVIDER_MODEL ||--o{ ROUTE_CANDIDATE : targets
  CREDENTIAL ||--o{ ROUTE_CANDIDATE : authenticates
  CLIENT_ADAPTER ||--o{ CLIENT_INSTALLATION : identifies
  CLIENT_INSTALLATION ||--o{ CONFIG_TARGET : has
  CONFIG_TARGET ||--o{ CLIENT_ROUTE_ASSIGNMENT : projects
  ROUTE_POLICY ||--o{ CLIENT_ROUTE_ASSIGNMENT : assigned_to
  CONFIG_TARGET ||--o{ SYNC_EXECUTION : receives
  SYNC_EXECUTION ||--o| CONFIG_BACKUP : creates
  SYNC_EXECUTION ||--o| SYNC_RECEIPT : concludes
  OPERATION ||--o{ ACTIVITY_EVENT : emits
```

## 4. 逻辑表与唯一约束建议

| 表 | 关键唯一约束 / 索引 |
|---|---|
| `sources` | driver/status index；`connection_revision` |
| `credentials` | FK source；source/status index；`credential_revision`；凭据字段按本机 SQLite 存储决定保护与访问 |
| `discovery_runs` | credential/started_at index；记录版本快照和 complete 标志 |
| `provider_models` | unique(source_id, upstream_model_id)；origin index |
| `unified_models` | display name 非唯一；canonical ID 稳定 |
| `model_bindings` | unique(provider_model_id)（首版） |
| `credential_access` | unique(credential_id, provider_model_id)；evidence revision/status/last_access_tested_at/revalidation_suggested_at index |
| `first_use_authorizations` | credential/provider_model/route/revision tuple + consumed_at index；单次消费不可复用 |
| `model_profiles` | unique(normalized_model_name)；缓存外部资料来源、更新时间和获取时间 |
| `provider_model_capability_declarations` | unique(provider_model_id, capability_key, declaration_revision)；保存 Provider 原始声明 |
| `provider_model_capability_overrides` | unique(provider_model_id, capability_key)；保存用户字段级覆盖及更新时间 |
| `route_policies` | unique(public_model_id) binary/case-sensitive；revision index |
| `route_candidates` | unique(route_policy_id, priority)；Primary-only 强制一个 enabled primary |
| `client_route_assignments` | unique(config_target_id, route_policy_id)；target/revision index |
| `config_targets` | installation/path identity index；file fingerprint |
| `sync_executions` | target/created_at/status index；包含恢复 Journal 阶段 |
| `config_backups` | execution index；hash/size/protected storage path |
| `sync_receipts` | unique(execution_id)；追加式不可覆盖 |
| `operations` | status/created_at/subject index |
| `activity_events` | occurred_at/kind/trace/sequence index + retention |
| `gateway_request_traces` | started_at/public_model_id/outcome/trace index + retention |

## 5. 核心完整性约束

1. Credential、Provider Model 必须属于同一个 Source，Credential Access 不得跨 Source。
2. Route Candidate 的 Provider Model 必须绑定到 Route Policy 指定的 Unified Model。
3. Route Candidate 的 Credential 必须具备与当前 Source / Credential 修订相匹配的访问证据，或通过显式 `allow_unverified_once` 首次调用策略。
4. `public_model_id` 必须全局唯一、区分大小写、完整匹配。
5. `primary_only` Route Policy 必须恰有一个启用 Primary Candidate。
6. 密钥轮换、端点/协议身份变更使旧访问证据 `invalidated_by_revision`；迟到任务不能复活旧证据。
7. Source / Credential 禁用、撤销或轮换后，依赖它们的路由重新计算；旧 Runtime Snapshot 不得继续选择该凭证处理新请求。
8. Client Route Assignment 持久化用户期望，并引用稳定 Route Policy；目标删除/归档要检查引用。
9. Config Target 写入基于 Preview 指纹；文件变化使预览失效。
10. 每次 Apply / Restore 都有 Journal、备份证据和不可覆盖 Receipt。
11. Secret 按已确认决定存于应用私有 SQLite 凭据表；不得进入普通 DTO、活动事件、日志或诊断导出。数据库与备份按敏感文件管理，权限不等于加密。
12. 能力必须带来源证据，不能在 Unified Model 上无依据地取并集。

## 6. 模型创建、发现与归一化

支持三种 Provider Model 创建方式：完整模型发现（origin=discovered）、手工录入（origin=manual）、经支持的导入流程。发现必须关联 Discovery Run。手工模型没有发现证据，但用户可在路由 Candidate 中显式授权首次真实请求验证。

只有成功且完整的 Discovery Run 才能将“此次未返回”记录为 absent；分页失败、取消和超时不能把原访问关系批量标记失效。

模型关系处理：
- 同一 Source 的相同 upstream ID：确定性 upsert。
- 不同 Source 的相同/相似 ID：仅生成归一化建议。
- Unified Model 绑定/合并：显式用户确认，审计记录前后归属。
- 拆分/重绑：重算所有 Route Policy，检查 Client Assignment 和有效 Runtime Revision。

## 7. 禁用、轮换与删除语义

- 禁用 Source / Credential 立即阻止新请求选择它；不必删除历史发现与 Trace。
- Secret 轮换创建新的 credential revision；旧 Access 证据变为 `invalidated_by_revision`，必须重新发现/验证或通过明确首次请求策略。已消费的一次性授权随 revision 变更失效。
- 删除被 Route Candidate 引用的 Credential 前，必须预览影响并先移除/替换引用；不得级联删除路由。
- 删除 Unified Model 前检查 Model Binding、Route Policy 和 Client Route Assignment。
- “停止管理 Config Target”与“清理文件中的托管条目”是两种独立操作。

## 8. 新库、备份与导入原则

目标 Schema 独立于任何既有数据库结构。旧数据导入是一项单独、可预览、可确认的 Import Job：只读解析、映射报告、冲突处理、用户批准后写入；不把旧表名、旧字段和兼容逻辑永久引入新领域模型。数据库备份可能包含本机凭据，必须按敏感数据处理；若恢复后凭据字段缺失或损坏，Credential 进入 Needs Attention 并要求用户重新录入，不能静默生成新密钥或声称恢复完整。

## 9. 数据模型验收用例

- 一个 Source 两把 Credential 独立发现不同模型，结果不互相覆盖。
- 两把 Credential 发现同一 Provider Model 时只有一个实例、两条 Access 关系。
- 不同 Source 同名 Provider Model 不自动合并。
- Candidate 指向 Model Y 的 Credential 不能发布在 Unified Model X 的 Route Policy 下。
- Secret 轮换后旧发现/验证证据变为 `invalidated_by_revision`，迟到的旧 Discovery Run 不能恢复资格。
- discovered-but-untested 和 manual 模型只有显式确认首次真实请求后才可参与 Primary 路由；单次授权在上游尝试前消费，暂态失败不自动重放。
- `public_model_id` 区分大小写并且唯一；大小写不同不发生模糊匹配。
- Client Route Assignment 重启后仍存在，两个 Config Target 可分配不同 Route Policy。
- 文件替换成功但回执落库前中断，能够通过 Journal 和指纹核对，而不自动重写。
- 恢复预览后外部文件发生修改，恢复 Apply 必须被拒绝。
