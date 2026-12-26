# BuddyMux V3 — Application API & IPC Contracts

> 本文定义应用边界与契约形状，不绑定具体 Tauri 命令命名宏、序列化库或 Rust crate。实际实现需生成/维护前后端共享类型，避免手工漂移。
>
> 本文第 14–18 节是对既有目录的规范补充：它们明确跨 IPC 通用语义并标记尚缺的逐命令字段。若旧章节中的简写与补充冲突，以明确标记的规则为准；标为 Pending 的内容不得由实现者自行补成产品语义。本文不是生产 DTO 已完整或运行时已实现的声明。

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
  | 'queued' | 'running' | 'cancelling' | 'succeeded' | 'failed' | 'cancelled' | 'needs_reconciliation';

type AppError = {
  code: AppErrorCode;
  message: string;          // safe, user-facing and localizable
  retryable: boolean;
  subject?: { type: string; id: Id };
  details?: AppErrorDetails; // closed, code-specific allowlist; never arbitrary provider data
  correlationId?: string;
};

type AppErrorCode =
  | 'SOURCE_NOT_FOUND' | 'DRIVER_UNSUPPORTED' | 'CREDENTIAL_INVALID'
  | 'CREDENTIAL_DISABLED' | 'MODEL_ACCESS_UNKNOWN' | 'MODEL_NOT_ACCESSIBLE'
  | 'ROUTE_NOT_READY' | 'PROTOCOL_CAPABILITY_UNSUPPORTED' | 'GATEWAY_AUTH_FAILED'
  | 'TARGET_AMBIGUOUS' | 'TARGET_CHANGED_SINCE_PREVIEW' | 'BACKUP_FAILED'
  | 'ATOMIC_WRITE_FAILED' | 'RESTORE_FAILED' | 'OPERATION_CANCELLED'
  | 'MODEL_BINDING_MISMATCH' | 'PUBLIC_MODEL_ID_CONFLICT'
  | 'MODEL_ACCESS_EVIDENCE_STALE' | 'FIRST_USE_AUTH_REQUIRED'
  | 'FIRST_USE_AUTH_EXPIRED' | 'FIRST_USE_AUTH_CONSUMED'
  | 'SYNC_NEEDS_RECONCILIATION' | 'CREDENTIAL_DATA_UNAVAILABLE'
  | 'REVISION_CONFLICT'
  | 'OPERATION_NOT_FOUND' | 'OPERATION_ALREADY_EXISTS'
  | 'OPERATION_DATA_CORRUPT' | 'OPERATION_STORE_UNAVAILABLE'
  | 'OPERATION_INVALID_TRANSITION' | 'OPERATION_REVISION_EXHAUSTED'
  | 'OPERATION_ID_INVALID';

// Each AppErrorCode has a dedicated allowlisted detail shape. Dynamic JSON is
// reserved for explicitly declared evidence fields and is bounded at runtime.
type AppErrorDetails =
  | { kind: 'revision_conflict'; currentRevision: number }
  | { kind: 'validation'; fieldErrors: Array<{ field: string; code: string }> }
  | { kind: 'impact'; affectedRouteIds: Id[]; affectedTargetIds: Id[] }
  | { kind: 'correlation'; referenceId: Id };

// Normative rule: each AppErrorCode maps to exactly one allowed detail shape
// (or no details). This illustrative union is not permission to cross-use kinds.
// Operation lifecycle and store errors use no details. They must never expose
// raw persistence content, filesystem paths, or internal exception text.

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

type ModelKind =
  | 'chat' | 'image_generation' | 'audio' | 'video_generation'
  | 'embedding' | 'rerank' | 'other' | 'unknown';
type Modality = 'text' | 'image' | 'audio' | 'video';
type ModelTask =
  | 'chat' | 'image_understanding' | 'image_generation'
  | 'audio_transcription' | 'text_to_speech'
  | 'video_understanding' | 'video_generation'
  | 'embeddings' | 'rerank';
type ModelFeature = 'tool_call' | 'structured_output' | 'streaming' | 'reasoning';
type CapabilityProvenance =
  | 'provider_declared' | 'external_catalog' | 'user_override' | 'unknown';

interface CapabilityFieldView<T> {
  value: T;
  provenance: CapabilityProvenance;
  manuallyOverridden: boolean;
  observedAt?: IsoDateTime;
  sourceLabel?: string; sourceReference?: string; // canonical public HTTPS reference; strip query and fragment, never expose lookup URLs
}
interface ModelCapabilitiesView {
  modelKind: CapabilityFieldView<ModelKind>;
  inputModalities: CapabilityFieldView<Modality[]>;
  outputModalities: CapabilityFieldView<Modality[]>;
  tasks: CapabilityFieldView<ModelTask[]>;
  features: CapabilityFieldView<ModelFeature[]>;
  contextLength?: CapabilityFieldView<number>;
  maxOutputTokens?: CapabilityFieldView<number>;
}
interface CapabilityEvidenceView {
  providerModelId: Id;
  modelName: string;
  capabilities: ModelCapabilitiesView; // effective field-level projection
  profileUpdatedAt?: IsoDateTime;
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
| `source.testConnection` | sourceId, credentialId | OperationRef | 使用指定 Credential 对 Source 执行认证/访问测试；不承诺仅测试 endpoint 可达性 |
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
- `catalog.getCapabilities(providerModelId)` → `ModelCapabilitiesView`；返回有效能力及每字段来源/手工覆盖状态。旧 `catalog.getCapabilityEvidence` 仅作为迁移期兼容别名，不再返回单一 capability/value 结构。
- `catalog.updateCapabilityOverrides(providerModelId, patch, expectedRevision)` → `ModelCapabilitiesView`；只更新明确提交的字段，字段值支持显式清除覆盖。
- `catalog.clearCapabilityOverrides(providerModelId, fields, expectedRevision)` → `ModelCapabilitiesView`；撤销指定字段覆盖并重新计算有效值。
- `catalog.getCapabilityEnrichmentSettings()` → `CapabilityEnrichmentSettingsView`。
- `catalog.updateCapabilityEnrichmentSettings({ enabled, sourceOverrides? }, expectedRevision)` → `CapabilityEnrichmentSettingsView`；用户可全局关闭或按 Source 禁用外部资料查询。
- `catalog.suggestNormalization(providerModelIds)`
- `catalog.bindProviderModel(providerModelId, unifiedModelId, expectedRevision)`
- `catalog.unbindProviderModel(providerModelId, expectedRevision)`
- `catalog.updateUnifiedModel(modelId, patch, expectedRevision)`

归一化建议返回原因与置信度，但不得隐式执行绑定。模型能力元数据按字段附带来源标记（provider_declared / external_catalog / user_override / unknown）、手工覆盖状态及可选的公开来源引用；本能力资料来源标记不代表模型调用验证状态。

interface CapabilityEnrichmentSettingsView {
  enabled: boolean;
  sourceOverrides: Array<{ sourceId: Id; enabled: boolean }>;
  revision: number;
}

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

`OperationView` 是 `operations.get` 返回的只读快照：

```ts
type OperationView = {
  id: Id;
  status: OperationStatus;
  revision: number; // positive aggregate revision
  sequence: number; // last committed per-Operation event sequence; zero before first event
};
```

- `operations.list(filter, pagination)` / `operations.get(operationId)` / `operations.cancel(operationId)`
- `operations.get` 返回 `OperationView | null`；不存在的 ID 返回 `null`，不作为传输异常。

### Operation 错误映射（规范）

Operation Application / Repository 当前可达的内部错误必须按下表映射为稳定 `AppErrorCode`。`message` 只能使用表内安全文案；`details` 均省略，除 `REVISION_CONFLICT` 外不得携带任何内部值。`subject` 可包含调用中的 Operation ID，但不得包含文件路径或持久化内容。

| Internal Rust error | Stable code | Safe user-facing message | Retryable | Details | Current contract |
|---|---|---|---|---|---|
| `OperationStoreError::NotFound` when a command requires existence | `OPERATION_NOT_FOUND` | `Operation 不存在或已被删除。` | 否 | 无 | PR #27 新增 |
| `OperationStoreError::AlreadyExists` | `OPERATION_ALREADY_EXISTS` | `Operation ID 已存在，无法重复创建。` | 否 | 无 | PR #27 新增 |
| `OperationStoreError::CorruptRecord` | `OPERATION_DATA_CORRUPT` | `Operation 数据不可读，需要修复本地存储。` | 否 | 无 | PR #27 新增 |
| `OperationStoreError::Persistence(String)` | `OPERATION_STORE_UNAVAILABLE` | `Operation 存储暂时不可用，请稍后重试。` | 是 | 无 | PR #27 新增 |
| `OperationServiceError::RevisionConflict { current }` or `OperationStoreError::RevisionConflict { current }` | `REVISION_CONFLICT` | `Operation 已发生变化，请重新读取后再试。` | 是 | `{ kind: "revision_conflict", currentRevision }` | 已有；details 复用现有 allowlist |
| `DomainError::InvalidOperationTransition { .. }` | `OPERATION_INVALID_TRANSITION` | `Operation 当前状态不允许此操作。` | 否 | 无 | PR #27 新增 |
| `DomainError::RevisionOverflow` | `OPERATION_REVISION_EXHAUSTED` | `Operation 修订号无法继续递增，需要修复本地数据。` | 否 | 无 | PR #27 新增 |
| `IPC operationId rejected by EntityId::new (DomainError::EmptyIdentifier)` | `OPERATION_ID_INVALID` | `Operation ID 无效。` | 否 | 无 | PR #28 新增 |

`OperationStoreError::NotFound` is intentionally not used for `operations.get`: that query returns `ok: true, data: null` as specified above. `OperationStoreError::Persistence(String)` is classified as unavailable regardless of the platform error text; the string is never serialized. `AlreadyExists` is a duplicate-create failure and is not mapped to a source, credential, or gateway code. `DomainError::EmptyIdentifier` is mapped to `OPERATION_ID_INVALID` only when validating the raw IPC `operationId`; it cannot escape the current `OperationService` API because its methods accept an already-constructed `EntityId`, and it is not evidence of persisted-data corruption. `DomainError::ZeroRevision` is likewise not produced by the current service API. `OPERATION_CANCELLED` remains a shared public code for operations whose failure contract explicitly models cancellation as an error; the current Operation API represents cancellation as a successful `CancelDisposition` and lifecycle state, so it does not emit this error code. No other `OperationService` error variants currently exist; future variants require a reviewed v1 contract change before crossing IPC.

- `operations.getResult(operationId)` — 页面重载/切换后查询最终结果
- `operations.cancel` 返回请求处置结果：`cancelled_immediately`、`cancellation_requested`、`already_cancelling` 或 `already_terminal`。该响应只确认取消请求如何被处理，不代表回滚或最终状态；最终结果以 `operations.get` / `getResult` 为准。
- 分页必须使用稳定排序（含唯一 ID 作为 tie-breaker）和 cursor；事件包含单调 sequence / revision，迟到事件不得覆盖新事实。
- `activity.list(filter, page)`
- `activity.getRequestTrace(traceId)`
- `activity.exportDiagnostics(filter, redactionProfile)` → OperationRef

诊断导出必须在生成前显示内容范围、保存位置和脱敏策略摘要。

## 10. Event Contracts

事件用于更新 UI，不替代 Query 的最终事实来源。建议事件：

- `operation.updated`
- `credential.connection_tested`
- `credential.discovery_progress`
- `catalog.provider_model_updated`
- `catalog.unified_model_updated`
- `catalog.model_binding_updated`
- `routing.revision_published`
- `gateway.status_changed`
- `gateway.request_completed`
- `client.target_detected`
- `client.sync_progress`
- `client.sync_completed`

通用事件封套：

```ts
type EventSubject = { type: EventSubjectType; id: Id };
type EventEnvelopeBase = {
  contractVersion: 'v1';
  eventId: Id;
  occurredAt: IsoDateTime;
  subject: EventSubject;             // required for every event
  subjectRevision?: number;          // only for revisioned subjects
  sequence: number;                  // positive, monotonic within this subject stream
  operationId?: Id;                  // correlation/reference; never substitutes for subject
};

// Closed discriminated union per contract version. The production schema in
// contracts/ is authoritative; this table is the normative event inventory.
type AppEvent =
  | (EventEnvelopeBase & { eventType: 'operation.updated'; payload: OperationUpdatedPayload })
  | (EventEnvelopeBase & { eventType: 'credential.connection_tested'; payload: CredentialConnectionTestedPayload })
  | (EventEnvelopeBase & { eventType: 'credential.discovery_progress'; payload: CredentialDiscoveryProgressPayload })
  | (EventEnvelopeBase & { eventType: 'catalog.provider_model_updated'; payload: ProviderModelUpdatedPayload })
  | (EventEnvelopeBase & { eventType: 'catalog.unified_model_updated'; payload: UnifiedModelUpdatedPayload })
  | (EventEnvelopeBase & { eventType: 'catalog.model_binding_updated'; payload: ModelBindingUpdatedPayload })
  | (EventEnvelopeBase & { eventType: 'routing.revision_published'; payload: RoutingRevisionPublishedPayload })
  | (EventEnvelopeBase & { eventType: 'gateway.status_changed'; payload: GatewayStatusChangedPayload })
  | (EventEnvelopeBase & { eventType: 'gateway.request_completed'; payload: GatewayRequestCompletedPayload })
  | (EventEnvelopeBase & { eventType: 'client.target_detected'; payload: ClientTargetDetectedPayload })
  | (EventEnvelopeBase & { eventType: 'client.sync_progress'; payload: ClientSyncProgressPayload })
  | (EventEnvelopeBase & { eventType: 'client.sync_completed'; payload: ClientSyncCompletedPayload });

// EventSubjectType and the payload DTOs are defined by the production contract
// source in contracts/; they are not left to consumer-specific interpretation.
// Unknown contract versions/types are ignored safely and trigger authoritative
// re-query/resynchronization where possible.

// Subject mapping: operation.updated/client.sync_completed -> Operation;
// credential.connection_tested -> Credential; catalog.* -> corresponding
// ProviderModel / UnifiedModel / ModelBinding; gateway.request_completed ->
// GatewayRequest. Other event subjects are their owning domain identity.
```

事件不能包含 Secret、完整 Header、完整 Prompt / Response 或未脱敏路径信息。

事件约束：`sequence` 必须为正整数，并在同一 subject 的事件流内单调递增；不同 subject 的 sequence 不可互相比较。`subjectRevision` 仅用于拥有 Revision 的 subject，不能由 sequence 推导。`eventId` 用于去重，时间戳不用于排序。发现序号缺口、重复冲突或 revision 不一致时，消费者必须重新 Query 权威快照。事件序列分配必须可跨进程重启持久化，并与导致事件的状态变更及 Outbox 记录在同一事务中原子提交；该要求不构成事件 replay 或跨进程投递保证。

| Event | Subject | Context / correlation |
|---|---|---|
| `operation.updated` | Operation | — |
| `credential.connection_tested` | Credential | Source、operationId |
| `credential.discovery_progress` | Credential | operationId |
| `catalog.provider_model_updated` | ProviderModel | Source / UnifiedModel |
| `catalog.unified_model_updated` | UnifiedModel | ProviderModel |
| `catalog.model_binding_updated` | ModelBinding | ProviderModel、UnifiedModel |
| `routing.revision_published` | RoutePolicy | Runtime revision / operationId |
| `gateway.status_changed` | Gateway state identity | operationId |
| `gateway.request_completed` | GatewayRequest | Route / Candidate / Operation |
| `client.target_detected` | ConfigTarget | Installation / detection Operation |
| `client.sync_progress` | Operation | Target |
| `client.sync_completed` | Operation | Target、SyncReceipt |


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
| `REVISION_CONFLICT` | 目标聚合版本已变化，拒绝覆盖 | 重新读取并由用户决定 |
| `OPERATION_NOT_FOUND` | 指定 Operation 不存在；仅用于要求 Operation 必须存在的命令，`operations.get` 仍按 §9 返回 `null` | 否 |
| `OPERATION_ALREADY_EXISTS` | 指定 Operation ID 已存在，无法重复创建 | 否；调用方应使用幂等键或查询已有 Operation |
| `OPERATION_DATA_CORRUPT` | Operation 持久化记录或其一致性校验失败 | 否，需修复或恢复本地存储 |
| `OPERATION_STORE_UNAVAILABLE` | Operation 存储无法读取或写入 | 是，修复存储可用性后重试 |
| `OPERATION_INVALID_TRANSITION` | Operation 当前状态不允许请求的生命周期转换 | 否；先查询当前状态 |
| `OPERATION_REVISION_EXHAUSTED` | Operation 修订号无法继续递增 | 否，需人工处理存储/数据问题 |

## 12. 契约治理

- 契约有明确版本；破坏性字段变化需迁移期。`contractVersion` 标识事件封套版本；语义破坏变更必须升级版本并制定迁移策略。
- 每个版本的事件集合是封闭的判别联合。消费者不得把未知事件强转为已知类型；应安全忽略，并在可确定受影响上下文时触发 Query 重新同步。
- 从单一契约源生成 Rust/TypeScript 类型，或用兼容测试验证手工 DTO 一致。
- 所有 Command 都有权限/输入校验/错误测试；AppError details 必须按错误码 allowlist 定义，不接受任意 `Record<string, unknown>`。
- 动态 Capability Evidence 使用专门的递归 JSON 值类型，实施深度、编码大小、对象属性数、数组项数和字符串长度限制；数值阈值在真实 Provider fixtures / 资源预算采样后另行批准。超限必须拒绝，不得静默截断。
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

- `source.get(sourceId)`、`source.archive(sourceId, expectedRevision)`、`source.previewArchive(sourceId)`；本范围不提供 Source hard-delete，归档不得级联删除 Credential、模型、绑定或历史记录。
- Credential 的 `list`、`previewDisable`、`previewDelete` 仅在 §4 定义一次；本节不重复声明。
- 每个异步 Discovery Run 返回捕获的 Source / Credential 修订号；完成事件必须包含 `operationId`、`sequence`、批次完整性和最终结果引用，并遵守 §10 统一事件封套。

### 13.3 路由与模型首次创建

- `catalog.createUnifiedModel` 与 `catalog.createManualProviderModel` 必须支持空库接入。
- `catalog.bindProviderModel` 和 `catalog.unbindProviderModel` 必须校验绑定影响，并返回引用该模型的 Route / Assignment 清单；这也是 §5 唯一规范命令名。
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

## 14. Cross-cutting mutation contract

以下规则是所有后续 Command DTO 的规范基线；命令签名中的简写不得削弱这些规则。

| Mutation class | expectedRevision | idempotencyKey | Operation / preview rule | Stable failure |
|---|---|---|---|---|
| Update existing revisioned aggregate | Required for every affected aggregate | Required when a transport retry could repeat a side effect | Synchronous result unless the command starts external I/O | `REVISION_CONFLICT` |
| Create aggregate | Not required for the new object; required for any mutated parent/collection revision | Required when retry could create duplicate work | Return created view or `OperationRef` as specified by the command | `REVISION_CONFLICT` / validation code |
| Multi-aggregate mutation | One expected revision per affected aggregate, or a server-issued Preview/Confirmation token bound to all revisions and fingerprints | Required for retryable side effects | Apply must revalidate every bound revision/fingerprint | `REVISION_CONFLICT` or `TARGET_CHANGED_SINCE_PREVIEW` |
| Preview | Captures the revisions/fingerprints it returns | Not a substitute for concurrency protection | No mutation; returns a single-use or expiry-bound preview reference where applicable | Stable validation/conflict code |
| Apply / Restore | Revalidates the preview token, every bound revision and target fingerprint | Required | Returns `OperationRef` for asynchronous work; no direct file overwrite without Preview/Confirm | `TARGET_CHANGED_SINCE_PREVIEW`, `REVISION_CONFLICT` |
| `operations.cancel` | Operation identity is the target; cancellation is idempotent | The `operationId` is not an idempotency key | Returns only `CancelDisposition`; final state comes from Query/event | `OPERATION_NOT_FOUND` where existence is required |

`expectedRevision`, `idempotencyKey` and `operationId` are independent fields. A retry with the same idempotency key and semantically identical request returns the original outcome; the same key with a different semantic request is rejected. Key scope, persistence and retention are implementation requirements that remain **Pending per command** until the matrix is reviewed; implementations must not silently invent a retention policy.

For a command affecting multiple independent aggregates, one scalar revision is never sufficient. The request must enumerate all revisions or use a server-issued token whose payload binds them. Revalidation happens at Apply/commit time, not only when the preview is generated.

## 15. Patch, null, omitted and clear semantics

Unless a command explicitly says otherwise, patch objects use the following closed semantics:

- **Omitted field:** leave the stored value unchanged; it is not permission to write a default.
- **Explicit `null`:** clear a nullable field only where that field is declared nullable; otherwise reject validation. `null` is not the same as omission.
- **Explicit empty array:** replace the collection with an empty collection where the field permits it; it is not omission.
- **Explicit empty object:** replace the object with an empty object only where the field's schema permits an empty object; it is not a recursive no-op.
- **Ordinary value:** replace the field after validation and revision checks.
- **Capability override patch:** each named field is independently updated. A field value in `patch` creates/replaces that field's user override, including an explicit nullable value only if the field permits it.
- **Capability override clear:** `clearCapabilityOverrides.fields` explicitly removes the listed user overrides; it does not clear the effective Provider or external value. An empty `fields` array is a no-op, not “clear all”.

`CapabilityFieldView.value` is the effective value and its `manuallyOverridden` flag identifies an active user override. The source layers remain stored separately and are recomputed after a patch or clear according to ADR-012 priority. The exact field-level patch DTO, allowed nullable fields and unknown-field handling must be defined before production DTO generation; this is **Pending**, not an invitation to infer `Record<string, unknown>`.

## 16. Pagination and cursor semantics

Every list Query that supports pagination uses a request object containing `pageSize` and an opaque `cursor` rather than page-number arithmetic. The server applies a bounded default and maximum page size approved by the implementation contract. A cursor is bound to the complete filter, sort key and contract version; changing any of them invalidates the cursor. Ordering is deterministic and includes a unique ID tie-breaker. Responses return `items`, `nextCursor` (nullable) and the applied ordering metadata. Invalid, expired or mismatched cursors return a stable validation error; they must not silently restart from the first page.

Concrete filter fields, page-size bounds, cursor encoding and expiry remain **Pending** for each surface. The rule above is normative; the numeric limits are not.

## 17. Gateway HTTP boundary

`GET /v1/models` and `POST /v1/chat/completions` are Gateway HTTP contracts, not Desktop IPC commands. They use the authentication, public model identity and streaming/error semantics defined by ADR-006. Gateway responses must not expose upstream Credential identifiers, Secret material, internal Provider Model IDs or unprojected metadata. Unsupported endpoints return an explicit protocol error; no automatic fallback is implied.

The HTTP request/response DTOs, status-code mapping, SSE event DTOs and redaction tests are a separate contract set from Tauri IPC. They must not be counted as implemented merely because the IPC inventory lists the route.

## 18. Normative completeness gate and unresolved items

Before production-wide schema generation or generated Rust/TypeScript DTOs are accepted, every command and query in §§3–9 and 13 must have a field-complete request/response/error mapping, including required/optional/nullable/default/unknown-field behavior and affected aggregate revisions.

The following remain explicitly unresolved:

- **C-04 / repeated Credential entries:** editorial deduplication remains Pending; no product operation semantics are changed here.
- **C-07 per-command matrix:** the cross-cutting rule is accepted, but exact aggregate targets, idempotency scope/storage/retention and preview-token binding for each command remain Pending.
- **C-08 numeric bounds:** candidate SafeJsonValue resource limits are not accepted; approve them only after representative payload and resource-budget evidence.
- **C-02 delivery:** durable replay, cross-process delivery, failure handling and retention/replay windows are separate decisions; atomic state/sequence/outbox commit is not delivery.
- **Source purge/retention:** archive is the supported lifecycle action in this scope; permanent purge and retention duration remain Deferred.
- **ADR-009 tooling:** the versioned toolchain decision is recorded in [ADR-009](adr/ADR-009-ipc-operations-and-event-consistency.md). Production DTO release still requires the field-completeness gate above.

These unresolved items are gates, not hidden defaults. They must be carried into the engineering inventory and the production contract implementation plan.
