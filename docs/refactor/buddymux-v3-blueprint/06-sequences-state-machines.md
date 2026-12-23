# BuddyMux V3 — Sequence Diagrams & State Machines

> 本文把核心行为从页面操作落实到后端执行边界。所有 Mermaid 图均可在支持 Mermaid 的 Markdown 工具中渲染。

## 1. Source 与 Credential 创建

```mermaid
sequenceDiagram
  actor User
  participant UI as Desktop UI
  participant App as Application Service
  participant Driver as Provider Driver
  participant Vault as Secure Store
  participant DB as Database

  User->>UI: Create Source
  UI->>App: source.create(metadata)
  App->>DB: persist Source
  DB-->>App: sourceId
  App-->>UI: Source created
  User->>UI: Add Credential + Secret
  UI->>App: credential.create(metadata, secretInput)
  App->>Vault: store Secret
  Vault-->>App: secretRef
  App->>DB: persist Credential(secretRef)
  DB-->>App: credentialId
  App-->>UI: masked CredentialSummary
```

**约束**：创建 Source 不代表连接成功；创建 Credential 不代表鉴权成功。Secret 输入只传递一次，成功后 UI 清空。

## 2. 每把 Credential 独立发现模型

```mermaid
sequenceDiagram
  actor User
  participant UI
  participant App
  participant Ops as Operation Manager
  participant Driver as Provider Driver
  participant Vault as Secure Store
  participant DB

  User->>UI: Discover models for Credential A
  UI->>App: credential.discoverModels(A)
  App->>Ops: enqueue operation
  Ops-->>UI: operationId
  Ops->>DB: load Source + Credential metadata
  Ops->>Vault: resolve Credential A Secret
  Vault-->>Ops: secret (scoped)
  Ops->>Driver: discover_models(Source, A)
  Driver-->>Ops: upstream model IDs
  loop each discovered model
    Ops->>DB: upsert ProviderModel
    Ops->>DB: upsert CredentialAccess(A, ProviderModel, discovered)
  end
  Ops->>Vault: release scoped secret material
  Ops->>DB: complete Discovery Run
  Ops-->>UI: progress + final result
```

Credential B 必须建立独立 Discovery Run 和 Access 关系；不能把 A 的发现结果复制给 B。相同 Provider Model 可关联多条 Credential Access。

## 3. 路由就绪校验与发布

```mermaid
sequenceDiagram
  actor User
  participant UI
  participant App
  participant Domain as Routing Domain
  participant DB
  participant Pub as Runtime Publisher
  participant GW as Gateway Runtime

  User->>UI: Save Route Policy
  UI->>App: routing.updatePolicy
  App->>Domain: validate(policy)
  Domain->>DB: load Model, ProviderModel, CredentialAccess
  DB-->>Domain: relationship data
  Domain-->>App: readiness report
  alt blocked
    App-->>UI: blocked reasons
  else ready
    App->>DB: commit policy revision
    App->>Pub: publish revision
    Pub->>GW: atomic snapshot swap
    GW-->>Pub: activated revision
    Pub-->>App: publish receipt
    App-->>UI: route ready
  end
```

路由保存与发布可以是一个明确用例，也可以分成 Draft 与 Publish 两步；不允许 Gateway 在数据库提交中途读到半成品。

## 4. Gateway 请求时序（非流式）

```mermaid
sequenceDiagram
  participant Client as AI Client
  participant GW as Local Gateway
  participant Auth as Local Auth
  participant Resolver as Model Resolver
  participant Selector as Credential Selector
  participant Driver as Provider Driver
  participant Vault as Secure Store
  participant Upstream as Upstream API
  participant Trace as Activity Store

  Client->>GW: POST /chat/... model=public-model
  GW->>Auth: validate Local Gateway Key
  Auth-->>GW: authenticated client context
  GW->>Resolver: resolve public-model
  Resolver-->>GW: Route Policy + Runtime Revision
  GW->>Selector: choose eligible candidate
  Selector-->>GW: ProviderModel + Credential ID
  GW->>Vault: resolve upstream Secret
  Vault-->>GW: scoped Secret
  GW->>Driver: invoke adapted request
  Driver->>Upstream: upstream request
  Upstream-->>Driver: response
  Driver-->>GW: normalized response
  GW->>Trace: persist redacted trace
  GW-->>Client: compatible response
```

Local Gateway Key 只通过 Auth 验证；它不是上游 Credential，也不能被 Provider Driver 使用。

## 5. 流式请求与故障切换边界

```mermaid
flowchart TD
  A[Receive Request] --> B[Authenticate]
  B --> C[Resolve Route]
  C --> D[Select Eligible Credential]
  D --> E[Connect Upstream]
  E --> F{Response bytes committed?}
  F -- No --> G{Retryable + safe to replay?}
  G -- Yes --> H[Try next eligible candidate]
  H --> E
  G -- No --> I[Return error]
  F -- Yes --> J[Do not transparently switch upstream]
  J --> K[Terminate stream with protocol-safe error if possible]
  I --> L[Record Trace]
  K --> L
```

不得把流式输出中途已经发送给客户端的响应，伪装成可以无损切换到另一个模型/凭证。是否允许重试还需考虑 HTTP 方法、请求体、上游副作用和幂等语义。

## 6. 客户端配置同步时序

```mermaid
sequenceDiagram
  actor User
  participant UI
  participant App
  participant Adapter as Client Config Adapter
  participant FS as File System
  participant Backup as Backup Store
  participant DB

  User->>UI: Select Config Target + Models
  UI->>App: previewSync(target, plan)
  App->>Adapter: read + generate desired config
  Adapter->>FS: read current file + fingerprint
  FS-->>Adapter: current content
  Adapter-->>App: diff + risks + fingerprint
  App-->>UI: DiffPreview(previewId)
  User->>UI: Confirm Apply
  UI->>App: applySync(previewId, confirmation)
  App->>FS: re-read target + compare fingerprint
  alt target changed
    FS-->>App: fingerprint mismatch
    App-->>UI: TARGET_CHANGED_SINCE_PREVIEW
  else unchanged
    App->>Backup: create verified backup
    Backup-->>App: backupId
    App->>Adapter: atomic write generated config
    Adapter->>FS: temp write + fsync + replace
    FS-->>Adapter: write result
    Adapter-->>App: result + new fingerprint
    App->>DB: save Sync Receipt
    App-->>UI: receipt + verification level
  end
```

恢复同样是一个新操作：先验证备份、预览恢复影响，再执行恢复并产生新 Receipt；不能静默覆盖现状。

## 7. 主要状态机

### Credential 状态

```mermaid
stateDiagram-v2
  [*] --> Unknown
  Unknown --> Testing: test
  Testing --> Healthy: success
  Testing --> Invalid: auth failure
  Testing --> Degraded: transient/network error
  Healthy --> Testing: retest
  Degraded --> Testing: retry
  Invalid --> Testing: rotate secret
  Healthy --> Disabled: disable
  Degraded --> Disabled: disable
  Invalid --> Disabled: disable
  Disabled --> Unknown: enable
```

Credential Health 与 Credential Access 是两个维度。凭证连接健康不代表它能访问所有模型。

### Credential Access 状态

```mermaid
stateDiagram-v2
  [*] --> Unknown
  Unknown --> Discovered: model listed for this key
  Discovered --> Verified: model invocation test passed
  Discovered --> Failed: model test failed
  Verified --> Failed: later verification failed
  Failed --> Discovered: rediscovered
  Failed --> Verified: successful retest
  Verified --> Disabled: credential disabled
  Discovered --> Disabled: credential disabled
  Disabled --> Unknown: credential enabled and rediscovered
```

### Route Policy 状态

```mermaid
stateDiagram-v2
  [*] --> Draft
  Draft --> Ready: validation passed
  Draft --> Blocked: validation failed
  Ready --> Draft: edit
  Ready --> Blocked: dependency invalidated
  Blocked --> Ready: dependency repaired
  Ready --> Disabled: user disables
  Disabled --> Draft: user re-enables for review
```

### Operation 状态

```mermaid
stateDiagram-v2
  [*] --> Queued
  Queued --> Running: worker starts
  Queued --> Cancelled: cancel
  Running --> Succeeded: completed
  Running --> Failed: error
  Running --> Cancelled: cancellation acknowledged
```

### Sync Execution 状态

```mermaid
stateDiagram-v2
  [*] --> Draft
  Draft --> Previewed: generate diff
  Previewed --> Expired: preview ttl elapsed
  Previewed --> Invalidated: target changed
  Previewed --> Applying: confirmed + revalidated
  Applying --> Applied: atomic write succeeded
  Applying --> Failed: backup or write failed
  Applied --> RestorePending: user requests restore
  RestorePending --> RolledBack: backup verified and restored
  RestorePending --> Failed: restore failed
```

## 8. 关键不变量

- 任何模型调用都必须经过 Local Gateway Auth（除非未来显式引入受限内部调用，需 ADR）。
- 路由候选必须具备对应 Credential Access 证据。
- `discovered` 不等于 `verified`。
- 流式响应开始后不能无条件透明 Fallback。
- Preview 对应的文件指纹不匹配时禁止 Apply。
- 备份失败时禁止写入。
- 写入成功不代表客户端刷新/运行成功。
- 所有状态变更事件可追溯到 operation / trace / receipt。
