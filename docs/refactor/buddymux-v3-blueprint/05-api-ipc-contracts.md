# BuddyMux V3 — Application API & IPC Contracts

> 本文定义应用边界与契约形状，不绑定具体 Tauri 命令命名宏、序列化库或 Rust crate。实际实现需生成/维护前后端共享类型，避免手工漂移。

## 1. 契约设计原则

1. UI 通过 Application API 读写业务，不直连数据库、Secret Store、文件系统或 Gateway 内部结构。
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
  | 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';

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
  status: 'active' | 'disabled' | 'needs_attention';
  credentialCount: number; modelCount: number; lastCheckedAt?: IsoDateTime;
}

interface CredentialSummary {
  id: Id; sourceId: Id; displayName: string; maskedHint: string;
  authMode: string; status: 'active' | 'disabled' | 'invalid' | 'unknown';
  discoveredModelCount: number; lastTestedAt?: IsoDateTime;
  lastDiscoveredAt?: IsoDateTime;
}

interface ProviderModelView {
  id: Id; sourceId: Id; upstreamModelId: string;
  unifiedModelId?: Id; accessSummary: {
    discoveredCredentials: number; verifiedCredentials: number; failedCredentials: number;
  };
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
}

interface RouteCandidateView {
  id: Id; providerModelId: Id; credentialId: Id;
  sourceName: string; credentialName: string; upstreamModelId: string;
  priority: number; enabled: boolean; accessStatus: string; readinessReasons: string[];
}
```

所有 Query DTO 都不包含 Secret、Secret Store 原始 ID 的敏感实现细节、Authorization Header 或可复用令牌。

## 4. Source / Credential Commands

| Command | 输入 | 返回 | 语义 |
|---|---|---|---|
| `source.create` | name, driverId, baseUrl, protocolProfile | SourceSummary | 创建 Source，不自动探测 |
| `source.update` | sourceId, patch, expectedRevision | SourceSummary | 乐观并发更新 |
| `source.list` | filter, pagination | SourceSummary[] | 只读 |
| `source.testConnection` | sourceId, credentialId | OperationRef | 异步连接测试 |
| `credential.create` | sourceId, displayName?, authMode, secretInput? | CredentialSummary | Secret 单独安全写入 |
| `credential.update` | credentialId, metadataPatch | CredentialSummary | 不通过普通更新修改 Secret |
| `credential.rotateSecret` | credentialId, secretInput | CredentialSummary | 轮换 Secret，返回掩码 |
| `credential.setEnabled` | credentialId, enabled, expectedRevision | CredentialSummary + impact | 返回受影响路由 |
| `credential.delete` | credentialId, confirmImpactToken | void | 引用检查后删除 |
| `credential.discoverModels` | credentialId, options | OperationRef | 每 Credential 独立发现 |
| `credential.testModelAccess` | credentialId, providerModelId, testProfile | OperationRef | 独立模型验证 |

`secretInput` 只能在写入型 Command 中传入，日志/错误/事件不得回显。输入成功后前端必须清除 Secret 表单状态。

## 5. Catalog Commands / Queries

- `catalog.listModels(filter, page)`
- `catalog.getModel(modelId)`
- `catalog.listProviderModels(sourceId, filter)`
- `catalog.getCredentialAccess(providerModelId)`
- `catalog.suggestNormalization(providerModelIds)`
- `catalog.confirmBinding(providerModelId, unifiedModelId, expectedRevision)`
- `catalog.splitBinding(providerModelId, expectedRevision)`
- `catalog.updateUnifiedModel(modelId, patch, expectedRevision)`

归一化建议返回原因与置信度，但不得隐式执行绑定。模型能力元数据需附带来源/证据标记，例如 provider 声明、探测得到、用户手工确认。

## 6. Routing Commands / Queries

- `routing.listPolicies(filter)`
- `routing.getPolicy(policyId)`
- `routing.createPolicy(publicModelId, unifiedModelId)`
- `routing.updatePolicy(policyId, patch, expectedRevision)`
- `routing.validatePolicy(policyId)`
- `routing.publishPolicy(policyId, expectedRevision)`
- `routing.disablePolicy(policyId, expectedRevision)`

`validatePolicy` 返回阻塞原因列表，例如 Credential 不存在、没有 Access 证据、Source 不匹配、模型不可用、Driver 不支持下游协议能力。

`publishPolicy` 只发布通过 readiness gate 的版本，并更新 Runtime Revision。

## 7. Gateway Commands / Queries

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
- `clients.confirmTarget(targetId, path)`
- `clients.previewSync(targetId, syncPlan)` → `DiffPreview`
- `clients.applySync(previewId, confirmation)` → OperationRef
- `clients.getSyncReceipt(receiptId)`
- `clients.restoreBackup(receiptId, confirmation)` → OperationRef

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

`applySync` 必须引用预览 ID 和明确确认 token；后端再次读取目标文件并校验指纹，校验不一致则拒绝写入。

### 写入回执

```ts
type SyncReceipt = {
  id: Id; targetId: Id; status: 'applied'|'failed'|'rolled_back';
  backupId?: Id; beforeFingerprint?: string; afterFingerprint?: string;
  writtenAt?: IsoDateTime; verificationLevel:
    | 'file_written' | 'client_refresh_verified' | 'runtime_verified' | 'not_verified';
  warnings: string[];
};
```

不得默认把 `file_written` 提升为 `runtime_verified`。

## 9. Activity 与 Operation

- `operations.list(filter)` / `operations.get(operationId)` / `operations.cancel(operationId)`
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

## 12. 契约治理

- 契约有版本；破坏性字段变化需迁移期。
- 从单一契约源生成 Rust/TypeScript 类型，或用兼容测试验证手工 DTO 一致。
- 所有 Command 都有权限/输入校验/错误测试。
- 对 Secret 输入和配置写入操作进行专项安全测试。
