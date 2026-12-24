# BuddyMux V3 — Application API & IPC Contracts

> 本文定义应用边界与契约形状，不绑定具体 Tauri 命令命名宏、序列化库或 Rust crate。实际实现需生成/维护前后端共享类型，避免手工漂移。

## 1. 契约设计原则

1. UI 通过 Application API 读写业务，不直连数据库、Credential Repository、文件系统或 Gateway 内部结构。
2. Query 与 Command 分开；读取 DTO 不暴露内部对象和 Secret。
3. 长任务返回 `operation_id`，进度通过事件订阅或查询获取。
4. 所有变更支持 `expected_revision` 或类似乐观并发字段。
5. 错误结构稳定且机器可读；用户文案可本地化。
6. Secret 写入采用专用 Command；任何 Query 都不返回明文。
7. 危险动作分为 Preview 与 Apply，不允许单次 IPC 直接覆盖客户端文件。

## 2. 通用类型

```ts
type Id = string;
type IsoDateTime = string;
type OperationStatus =
  | 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled' | 'needs_reconciliation';

type AppError = {
  code: string;
  message: string;          // safe, user-facing
  retryable: boolean;
  subject?: { type: string; id: Id };
  details?: Record<string, unknown>; // must be redacted
  correlationId?: string;
};

type Result<T> =
  | { ok: true; data: T }
  | { ok: false; error: AppError };

type OperationRef = {
  operationId: Id;
  status: OperationStatus;
};
```

IPC 传输层若使用异常机制，也必须映射为等价的稳定 `AppError`，避免前端解析不稳定的 Rust Debug 字符串。

## 3. Query 契约

```ts
interface SourceSummary {
  id: Id; name: string; driverId: string; baseUrlDisplay: string;
  status: 'active' | 'disabled' | 'needs_attention'; revision: number;
  credentialCount: number; modelCount: number; lastCheckedAt?: IsoDateTime;
}

interface CredentialSummary {
  id: Id; sourceId: Id; displayName: string; maskedHint: string;
  authMode: string; enabled: boolean; credentialRevision: number;
  authHealth: 'unknown' | 'healthy' | 'invalid' | 'transient_error';
  discoveredModelCount: number; lastTestedAt?: IsoDateTime;
  lastDiscoveredAt?: IsoDateTime;
}

interface ProviderModelView {
  id: Id; sourceId: Id; upstreamModelId: string;
  origin: 'discovered' | 'manual'; unifiedModelId?: Id;
  accessSummary: { discoveredCredentials: number; verifiedCredentials: number; untestedCredentials: number; deniedCredentials: number };
}

interface CredentialAccessView {
  credentialId: Id; providerModelId: Id;
  discoveryState: 'unknown' | 'discovered' | 'absent_from_latest_complete_run';
  invocationState: 'untested' | 'succeeded' | 'denied' | 'transient_failure';
  evidenceFreshness: 'current' | 'revalidation_suggested' | 'invalidated_by_revision' | 'revoked' | 'disabled';
  evidenceCredentialRevision: number; evidenceSourceRevision: number;
  evidenceValidUntil?: IsoDateTime; lastCompleteDiscoveryAt?: IsoDateTime;
  lastEvidenceAt?: IsoDateTime; verificationMethod?: string;
}

interface ClientRouteAssignmentView {
  id: Id; configTargetId: Id; routePolicyId: Id; publicModelId: string;
  enabled: boolean; sortOrder: number; clientModelIdOverride?: string;
  revision: number;
}

interface CapabilityEvidenceView {
  capability: string; value: unknown;
  provenance: 'provider_declared' | 'probe_verified' | 'user_asserted' | 'unknown';
  observedAt?: IsoDateTime;
}

interface UnifiedModelView {
  id: Id; displayName: string; publicAliases: string[];
  providerModelCount: number; usableCredentialCount: number;
  routeReadiness: 'ready' | 'blocked' | 'not_configured';
}

interface RoutePolicyView {
  id: Id; publicModelId: string; unifiedModelId: Id;
  strategy: 'primary_only' | 'ordered_fallback';
  status: 'draft' | 'ready' | 'blocked' | 'disabled';
  candidates: RouteCandidateView[]; revision: number;
  evidenceFreshnessNotice?: 'current' | 'revalidation_suggested';
}

interface RouteCandidateView {
  id: Id; providerModelId: Id; credentialId: Id;
  sourceName: string; credentialName: string; upstreamModelId: string;
  priority: number; enabled: boolean; role: 'primary' | 'fallback';
  firstUsePolicy: 'deny' | 'allow_unverified_once'; access: CredentialAccessView; readinessReasons: string[];
}
```

所有 Query DTO 都不包含 Secret、SQLite 凭据记录内部定位细节、Authorization Header 或可复用令牌。

## 4. Source / Credential Commands

| Command | 输入 | 返回 | 语义 |
|---|---|---|---|
| `source.create` | name, driverId, baseUrl, protocolProfile | SourceSummary | 创建 Source，不自动探测 |
| `source.update` | sourceId, patch, expectedRevision | SourceSummary | 乐观并发更新 |
| `source.list` | filter, pagination | SourceSummary[] | 只读 |
| `source.testConnection` | sourceId, credentialId | OperationRef | 异步连接测试 |
| `credential.create` | sourceId, displayName?, authMode, secretInput? | CredentialSummary | Secret 写入本机 SQLite 凭据表；事务失败不得产生部分成功状态 |
| `credential.update` | credentialId, metadataPatch, expectedRevision | CredentialSummary | 不通过普通更新修改 Secret |
| `credential.rotateSecret` | credentialId, secretInput, expectedRevision | CredentialSummary | 轮换 Secret，返回掩码 |
| `credential.list` | sourceId, pagination | CredentialSummary[] | 独立列出凭证 |
| `credential.previewDisable` | credentialId | ImpactPreview | 列出受影响路由与目标 |
| `credential.setEnabled` | credentialId, enabled, expectedRevision | CredentialSummary + impact | 返回受影响路由；禁用立即阻止新请求 |
| `credential.previewDelete` | credentialId | ImpactPreview | 不执行删除 |
| `credential.delete` | credentialId, confirmImpactToken, expectedRevision | void | 引用检查后删除 |
| `credential.discoverModels` | credentialId, options | OperationRef | 每 Credential 独立发现 |
| `credential.testModelAccess` | credentialId, providerModelId, testProfile, feeConsent: { confirmed: true, noticeVersion } | OperationRef | 用户主动触发的独立模型验证；明确可能计费后才发送测试请求 |

`secretInput` 只能在写入型 Command 中传入，日志/错误/事件不得回显。输入成功后前端必须清除 Secret 表单状态。

## 5. Catalog Commands / Queries

- `catalog.createUnifiedModel(displayName, expectedRevision?)` — 空库首个 Unified Model 的创建入口。
- `catalog.createManualProviderModel(sourceId, upstreamModelId, displayName?)` — 手工录入上游模型，来源明确标为 manual。
- `catalog.listModels(filter, page)`
- `catalog.getModel(modelId)`
- `catalog.listProviderModels(sourceId, filter)`
- `catalog.getCredentialAccess(providerModelId)`
- `catalog.getCapabilityEvidence(providerModelId)`
- `catalog.suggestNormalization(providerModelIds)`
- `catalog.confirmBinding(providerModelId, unifiedModelId, expectedRevision)`
- `catalog.splitBinding(providerModelId, expectedRevision)`
- `catalog.updateUnifiedModel(modelId, patch, expectedRevision)`

归一化建议返回原因与置信度，但不得隐式执行绑定。模型能力元数据需附带来源/证据标记，例如 provider 声明、探测得到、用户手工确认。

## 6. Routing Commands / Queries

- `routing.listPolicies(filter)`
- `routing.getPolicy(policyId)`
- `routing.createPolicy(publicModelId, unifiedModelId)` — 校验 ID 全局唯一、区分大小写。
- `routing.addCandidate(policyId, providerModelId, credentialId, firstUsePolicy, expectedRevision)`
- `routing.removeCandidate(policyId, candidateId, expectedRevision)`
- `routing.reorderCandidates(policyId, orderedCandidateIds, expectedRevision)`
- `routing.updatePolicy(policyId, patch, expectedRevision)`
- `routing.validatePolicy(policyId)`
- `routing.authorizeFirstUse(candidateId, feeConsent: { confirmed: true, noticeVersion }, expectedRouteRevision)` → `FirstUseAuthorizationRef`：显示潜在费用/未验证提示后显式授权一次真实客户端调用；绑定当前 Source / Credential revisions，不能重复消费。
- `routing.publishPolicy(policyId, expectedRevision)` — 显式发布入口；运行中有效配置的常规保存也会后台自动尝试应用。
- `routing.disablePolicy(policyId, expectedRevision)`

`validatePolicy` 返回阻塞原因列表，例如 Candidate Provider Model 未绑定到目标 Unified Model、Credential 不存在、Access 证据因依赖修订变化而失效/未知、Source 不匹配、模型被拒绝、Driver 不支持下游协议能力。单纯超过新鲜度提示阈值只返回 `revalidation_suggested` 提示，不构成阻塞。`primary_only` 必须且只能有一个启用的 Primary Candidate。对于 discovered/manual 且 untested 的候选，用户可选择 `firstUsePolicy=allow_unverified_once` 并创建绑定当前 revisions 的单次授权；发布/首请求门槛必须验证该授权仍有效。此授权在第一次上游调用前原子消费，不能被重复请求使用。

`publishPolicy` 只发布通过 readiness gate 的内容 revision，并更新独立 Runtime Revision；发布动作本身不递增 Route Policy 内容 revision。这样已绑定当前内容 revision 的一次性授权不会因纯发布动作而失效；任何 Route Policy 或 Candidate 内容编辑仍会使旧授权失效。用户保存有效配置且 Gateway 正在运行时，应用必须在后台自动尝试应用新快照；失败保留旧 Active，并提供真实失败状态和重试入口。

## 7. Gateway Commands / Queries

- `gateway.listModels()` → OpenAI-compatible `GET /v1/models` response; returns only currently exposed public model IDs and safe display metadata.
- `gateway.getStatus()`
- `gateway.start(options)` → OperationRef / status
- `gateway.stop()` → OperationRef
- `gateway.updateSettings(patch, expectedRevision)`
- `gateway.rotateLocalCredential()` → 仅返回新密钥一次或使用显式安全显示流程
- `gateway.getClientConnectionInfo()` → base URL、模型 ID、masked key、copy capability（不再次暴露明文）

本地 Gateway Key 与上游 Credential Secret 不可共用 DTO 或管理界面。

## 8. Client Integration Contracts

### 检测与预览

- `clients.listAdapters()`
- `clients.detectInstallations(adapterId?)` → OperationRef
- `clients.listInstallations()`
- `clients.listTargets(installationId)`
- `clients.listAssignments(targetId)`
- `clients.upsertAssignment(targetId, routePolicyId, assignment, expectedRevision)`
- `clients.removeAssignment(targetId, assignmentId, expectedRevision)` — 只解除分配，不自动清理文件条目。
- `clients.previewStopManaging(targetId)` / `clients.stopManaging(targetId, confirmation)`
- `clients.previewCleanupManagedEntries(targetId)` — 与停止管理分开。
- `clients.confirmTarget(targetId, path)`
- `clients.previewSync(targetId, syncPlan)` → `DiffPreview`
- `clients.applySync(previewId, confirmation)` → OperationRef
- `clients.getSyncReceipt(receiptId)`
- `clients.listBackups(targetId, pagination)`
- `clients.previewRestore(backupId, targetId)` → `RestorePreview`
- `clients.applyRestore(previewId, confirmation)` → OperationRef

`DiffPreview` 至少含：

```ts
type DiffPreview = {
  previewId: Id;
  targetId: Id;
  targetPathDisplay: string;
  originalFingerprint: string | null;
  generatedFingerprint: string;
  expiresAt: IsoDateTime;
  changes: Array<{ path: string; kind: 'add'|'remove'|'change'; before?: unknown; after?: unknown }>;
  risks: Array<{ code: string; severity: 'info'|'warning'|'blocking'; message: string }>;
  backupPlan: { required: boolean; locationDisplay: string };
};
```

真实敏感值需要在 Diff 中掩码或摘要化。`previewId` 绑定目标文件指纹、生成内容和配置版本；内容/文件变化后预览失效。

`applySync` 必须引用预览 ID 和明确确认 token；后端再次读取目标文件并校验指纹，校验不一致则拒绝写入。每个 Target 仅允许一个 Apply/Restore；写入前先持久化 Journal，Journal 的状态可供恢复协调读取。

### 写入回执

```ts
type SyncReceipt = {
  id: Id; targetId: Id;
  status: 'applied'|'failed'|'restored'|'needs_reconciliation';
  journalStage: 'intent_prepared'|'backup_verified'|'temp_written'|'replaced'|'post_write_verified'|'receipt_committed'|'needs_reconciliation';
  backupId?: Id; beforeFingerprint: string | null; afterFingerprint?: string;
  writtenAt?: IsoDateTime; verificationLevel:
    | 'file_written' | 'client_refresh_verified' | 'runtime_verified' | 'not_verified';
  warnings: string[];
};

type RestorePreview = {
  previewId: Id; targetId: Id; currentFingerprint: string | null;
  backupFingerprint: string; restoreWouldDeleteNewFile: boolean;
  risks: Array<{ code: string; severity: 'info'|'warning'|'blocking'; message: string }>;
  expiresAt: IsoDateTime;
};
```

不得默认把 `file_written` 提升为 `runtime_verified`。

## 9. Activity 与 Operation

- `operations.list(filter, pagination)` / `operations.get(operationId)` / `operations.cancel(operationId)`
- `operations.getResult(operationId)` — 页面重载/切换后查询最终结果
- 分页必须使用稳定排序（含唯一 ID 作为 tie-breaker）和 cursor；事件包含单调 sequence / revision，迟到事件不得覆盖新事实。取消响应必须返回是否已到不可取消边界。
- `activity.list(filter, page)`
- `activity.getRequestTrace(traceId)`
- `activity.exportDiagnostics(filter, redactionProfile)` → OperationRef

诊断导出必须在生成前显示内容范围、保存位置和脱敏策略摘要。

## 10. Event Contracts

事件用于更新 UI，不替代 Query 的最终事实来源。建议事件：

- `operation.updated`
- `credential.connection_tested`
- `credential.discovery_progress`
- `catalog.updated`
- `routing.revision_published`
- `gateway.status_changed`
- `gateway.request_completed`
- `client.target_detected`
- `client.sync_progress`
- `client.sync_completed`

通用事件封套：

```ts
type AppEvent<T> = {
  eventId: Id; occurredAt: IsoDateTime; eventType: string;
  subject?: { type: string; id: Id };
  operationId?: Id; payload: T;
};
```

事件不能包含 Secret、完整 Header、完整 Prompt / Response 或未脱敏路径信息。

## 11. 错误码初始目录

| Code | 含义 | 可重试 |
|---|---|---|
| `SOURCE_NOT_FOUND` | Source 不存在 | 否 |
| `DRIVER_UNSUPPORTED` | 未安装/未实现驱动 | 否 |
| `CREDENTIAL_INVALID` | 凭证无效或鉴权失败 | 否/更新 Secret 后 |
| `CREDENTIAL_DISABLED` | 凭证已禁用 | 否 |
| `MODEL_ACCESS_UNKNOWN` | 没有模型访问证据 | 需验证 |
| `MODEL_NOT_ACCESSIBLE` | 模型访问验证失败 | 视错误类别 |
| `ROUTE_NOT_READY` | 路由未就绪 | 修复配置后 |
| `PROTOCOL_CAPABILITY_UNSUPPORTED` | 协议能力不兼容 | 否 |
| `GATEWAY_AUTH_FAILED` | 本地 Gateway 鉴权失败 | 更新本地客户端配置 |
| `TARGET_AMBIGUOUS` | 找到多个配置目标 | 用户选择 |
| `TARGET_CHANGED_SINCE_PREVIEW` | 预览后文件变化 | 重新预览 |
| `BACKUP_FAILED` | 写入前备份失败 | 视原因 |
| `ATOMIC_WRITE_FAILED` | 原子写入失败 | 视原因 |
| `RESTORE_FAILED` | 恢复失败 | 需人工处理 |
| `OPERATION_CANCELLED` | 操作取消 | 视操作 |
| `MODEL_BINDING_MISMATCH` | 上游模型未绑定到路由指定的统一模型 | 否 |
| `PUBLIC_MODEL_ID_CONFLICT` | 对外模型 ID 已被占用（大小写敏感精确比较） | 修改 ID 后 |
| `MODEL_ACCESS_EVIDENCE_STALE` | 模型调用证据对应的凭据/端点/关键协议修订已变化 | 需重新验证 |
| `FIRST_USE_AUTH_REQUIRED` | 未验证模型缺少当前版本的一次性授权 | 用户确认后 |
| `FIRST_USE_AUTH_EXPIRED` | 一次性授权过期或依赖修订变化 | 用户重新确认 |
| `FIRST_USE_AUTH_CONSUMED` | 一次性授权已被消费 | 用户重新确认或完成验证 |
| `SYNC_NEEDS_RECONCILIATION` | 文件状态与 Journal 指纹不一致，需要核对 | 否，先人工核对 |
| `CREDENTIAL_DATA_UNAVAILABLE` | 本机 SQLite 中凭据字段不可用或损坏 | 修复数据库或重新录入凭据 |

## 12. 契约治理

- 契约有版本；破坏性字段变化需迁移期。
- 从单一契约源生成 Rust/TypeScript 类型，或用兼容测试验证手工 DTO 一致。
- 所有 Command 都有权限/输入校验/错误测试。
- 对 Secret 输入和配置写入操作进行专项安全测试。


## 13. Review Revision 1.1 — 补齐契约缺口

### 13.1 单次首次请求授权

```ts
type FirstUseAuthorizationRef = {
  authorizationId: Id;
  candidateId: Id;
  routeRevision: number;
  sourceConnectionRevision: number;
  credentialRevision: number;
  expiresAt: IsoDateTime;
  status: 'authorized' | 'consumed' | 'expired' | 'revoked';
};
```

`routing.authorizeFirstUse` 必须接收并校验 `feeConsent.confirmed === true` 与费用提示版本，展示并记录目标模型、上游来源、Credential 掩码标识及当前修订。Gateway 在首次上游调用前原子消费；一个授权只覆盖一个 Candidate 的一次上游请求尝试，不允许在超时、限流或取消后自动复用。显式 `credential.testModelAccess` 成功则建立当前修订的调用证据，不需要后续首次请求授权。


### 13.2 Source 与 Credential 补充 Query / Command

- `source.get(sourceId)`、`source.archive(sourceId, expectedRevision)`、`source.previewDelete(sourceId)`；不得在有依赖时级联删除。
- `credential.list(sourceId, pagination)`、`credential.previewDisable(credentialId)`、`credential.previewDelete(credentialId)`。
- 每个异步 Discovery Run 返回捕获的 Source / Credential 修订号；完成事件必须包含 `operationId`、`sequence`、批次完整性和最终结果引用。

### 13.3 路由与模型首次创建

- `catalog.createUnifiedModel` 与 `catalog.createManualProviderModel` 必须支持空库接入。
- `catalog.bindProviderModel` 和 `catalog.unbindProviderModel` 必须校验绑定影响，并返回引用该模型的 Route / Assignment 清单。
- `routing.addCandidate / removeCandidate / reorderCandidates` 都必须带 `expectedRevision`。
- `public_model_id` 采用精确、区分大小写的唯一规则。模型显示名称不能作为请求解析身份。
- `credential.testModelAccess` 是用户主动触发的潜在付费风险操作；输入必须包含费用提示确认版本，Operation 记录其范围与确认事实。没有确认不得发送测试请求。打开页面、保存、添加凭据和普通刷新不得调用。

### 13.4 客户端分配与托管规则

`clients.upsertAssignment` 持久化目标对 Route Policy 的选择。Preview DTO 必须展示 Desired Assignment、Last Applied Managed Projection、Observed External State 三者差异。Adapter 必须返回每个条目的 ownership classification：managed_by_this_instance / user_owned / foreign_or_unknown / conflict。若出现归属冲突或未知字段无法安全保留，Apply 返回 blocking risk。

### 13.5 同步 Journal 与恢复 API

- `clients.getSyncJournal(executionId)`、`clients.reconcileSync(executionId)` 提供恢复后核对能力。
- `clients.previewRestore(backupId, targetId)` 和 `clients.applyRestore(previewId, confirmation)` 是规范恢复路径。Apply Restore 必须再次验证当前指纹，先备份现状，写入后校验并产生新的 Receipt。
- 若原文件不存在，Preview 必须明确展示恢复将删除 BuddyMux 创建的文件；只有当前文件指纹与原写入后的指纹完全一致时才允许该动作。

### 13.6 能力证据、分页与归因

Capability DTO 必须携带 provenance；模型能力从具体 Route Candidate 的证据投影，不得把多个 Provider 的能力取并集。分页 cursor 必须绑定筛选条件与稳定排序。事件顺序以 sequence / revision 为准，不以客户端接收顺序为准。Request Trace 的 `clientIdentity` 可为 `unknown`，除非有独立且已验证的客户端身份凭证。
