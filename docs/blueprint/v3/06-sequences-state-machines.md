# BuddyMux V3 — Sequences, State Machines & Recovery Protocols

> Revision 1.1。图示规定操作顺序和失败语义。遇到外部不确定性时，系统优先停止、核对和提示，绝不通过自动覆盖来“修复”。

## 1. 空库首次接入：从 Source 到首次调用

```mermaid
sequenceDiagram
  actor User
  participant UI as Desktop UI
  participant App as Application
  participant DB as SQLite
  participant Driver as Provider Driver
  User->>UI: Create Source + Credential(s)
  UI->>App: source.create / credential.create
  App->>DB: transactionally persist Source + Credential secret and revisions
  App-->>UI: masked summaries
  User->>UI: Explicitly Discover or Enter Model ID
  UI->>App: discoverModels(credentialId) OR createManualProviderModel(...)
  App->>Driver: discover_models(source, credential, captured revisions)
  Driver-->>App: model IDs + page completeness
  App->>DB: persist DiscoveryRun + ProviderModels + CredentialAccess
  App-->>UI: per-key results; unverified status
  User->>UI: Create / Bind Unified Model + Route Primary
  UI->>App: create/bind/publish with explicit first-use policy
  App->>DB: validate identity + same-source + evidence revisions
  App-->>UI: ready / blocked + cost warning confirmation
```

创建、保存、打开页面和刷新目录不会自动发起推理。用户可以显式触发管理侧模型调用验证；它直接通过 Driver 调用指定上游，不经过客户端业务 Route，但必须限定 Credential / Provider Model 并提示潜在费用。

## 2. 双 Credential 独立发现与迟到结果保护

```mermaid
sequenceDiagram
  actor User
  participant App as Application / Operation Manager
  participant DB as SQLite
  participant Driver as Provider Driver
  User->>App: Discover using Credential A
  App->>DB: capture source_rev=S3, credential_rev=A7
  App->>DB: controlled read of A secret
  App->>Driver: discover(A, S3, A7)
  Driver-->>App: complete result
  App->>DB: compare current revisions
  alt revisions unchanged
    App->>DB: upsert ProviderModels and Access(A)
  else rotated/endpoint changed
    App->>DB: persist invalidated historical result only
  end
  User->>App: Discover using Credential B
  App->>DB: capture source_rev=S3, credential_rev=B2
  App->>Driver: discover(B, S3, B2)
  Driver-->>App: result
  App->>DB: upsert independent Access(B)
```

只有成功且完整的发现批次才可记录 absent-from-latest-complete-run。超时、取消、分页不完整不能批量删除访问关系。Credential A 与 B 的 Access 证据互不推断。证据超过展示阈值只提示建议重新验证，不阻断现有路由；Source / Credential / 关键协议修订变化才使证据失效。

## 3. 模型身份绑定与路由就绪校验

```mermaid
sequenceDiagram
  actor User
  participant UI
  participant App
  participant Domain as Routing Domain
  participant DB
  User->>UI: Create Route(public_model_id, unified_model_id)
  UI->>App: routing.createPolicy
  App->>Domain: validate unique public ID
  Domain->>DB: load Unified Model + binding graph
  User->>UI: Add ProviderModel + Credential candidate
  UI->>App: routing.addCandidate
  App->>Domain: validate candidate
  Domain->>DB: check binding, same Source, current access evidence
  alt verified current evidence
    Domain-->>App: candidate eligible
  else discovered/manual but untested
    Domain-->>App: require explicit allow_unverified_once + cost consent
  else wrong unified model / wrong source / stale / denied
    Domain-->>App: blocking reason
  end
  App-->>UI: readiness report + revision
```

必须同时满足：Candidate Provider Model 绑定到 Route Policy 的 Unified Model；Credential 与 Provider Model 同 Source；访问证据对应当前 Source / Credential 修订；Source / Credential 已启用；请求能力匹配。仅拥有另一个模型的访问权不能绕过统一模型绑定。

## 4. 首次真实请求与模型访问验证

```mermaid
sequenceDiagram
  participant Client as AI Client
  participant GW as Local Gateway
  participant Resolver as Route Resolver
  participant Selector as Credential Selector
  participant Driver as Provider Driver
  participant DB as Access Evidence Store
  Client->>GW: POST /v1/chat/completions (public_model_id)
  GW->>GW: authenticate Local Gateway Key
  GW->>Resolver: resolve exact public_model_id
  Resolver-->>GW: active route + revision
  GW->>Selector: choose Primary candidate
  Selector->>DB: check enabled + current evidence revisions
  alt verified evidence
    DB-->>Selector: eligible
  else unverified, explicit first-use consent
    DB-->>Selector: current one-time authorization available
    Selector->>DB: atomic consume authorization (compare revisions)
    DB-->>Selector: consumed once
  else no permission / stale / disabled / authorization missing
    DB-->>Selector: reject candidate
  end
  Selector-->>GW: ProviderModel + Credential reference
  GW->>Driver: invoke real user request
  Driver-->>GW: response or classified error
  GW->>DB: persist invocation result and evidence revision
  GW-->>Client: compatible response / error
```

首次调用成功后记录 `succeeded`；明确鉴权或模型拒绝记录 `denied`；超时、限流、连接断开记录 `transient_failure`，不将暂态故障误判成无权限。授权在 Driver 发出上游请求前已被原子消费；任何结果都不恢复该单次授权。真实调用不是后台探测，且只能因用户请求发生。

## 5. Desired / Active / Last-good Runtime Revision

```mermaid
sequenceDiagram
  actor User
  participant UI
  participant App
  participant DB
  participant Pub as Runtime Publisher
  participant GW as Gateway Runtime
  User->>UI: Save route/config revision N
  UI->>App: save + validate
  App->>DB: commit desired_revision=N
  alt Gateway running and revision valid
    App->>Pub: build snapshot N
    Pub->>GW: atomic swap N
    GW-->>Pub: active N
    Pub-->>App: activation receipt
    App->>DB: active_revision=N; last_good_revision=N
  else publish failed
    Pub-->>App: failure
    App->>DB: keep previous active/last_good; N saved but not applied
  else Gateway stopped
    App-->>UI: save N only; do not auto-start
  end
  App-->>UI: show desired / active / last-good versions
```

运行中保存有效配置时自动尝试应用；失败后保留旧 Active Snapshot，允许显式重试。停止期间保存不自启。用户显式 Start 时，先校验并应用最新有效保存版本；无有效版本则拒绝启动并说明原因。应用崩溃后若期望状态为 running，恢复 Last-good；较新的未激活配置保持 pending。若用户主动 Stop，则重启后保持 stopped。

停用/撤销 Credential 或轮换 Secret 时，安全失效必须即时影响新请求：运行时 deny set / credential revision gate 阻止旧快照选择旧 Credential。快照版本不能覆盖更高优先级的撤销状态。

### 5.1 Credential 禁用、撤销与轮换的即时失效

```mermaid
sequenceDiagram
  actor User
  participant UI
  participant App
  participant Gate as Credential Revocation Gate
  participant DB
  participant GW as Gateway Request Selector
  User->>UI: Disable / revoke / rotate Credential
  UI->>App: command(expected credential revision)
  App->>Gate: publish deny marker / advance security epoch
  Gate-->>App: new requests blocked for this Credential
  App->>DB: persist status or new credential revision
  alt persistence succeeds
    DB-->>App: committed
    App->>Gate: publish committed revision
    App-->>UI: success + affected routes
  else persistence fails
    DB-->>App: error
    Note over Gate: remain fail-closed until reconciliation
    App-->>UI: needs reconciliation; no new request may use old credential
  end
  GW->>Gate: check credential id + revision at request admission
  Gate-->>GW: deny if disabled, revoked or stale
```

该 Gate 是运行时安全失效机制，不是新的远程服务。请求在禁用/轮换命令完成后才被接纳时，必须看到新的阻断状态；已经开始向上游发送的在途请求按取消/完成边界处理，不承诺回滚已发生的上游副作用。

## 6. SSE 流式请求、工具增量与取消

```mermaid
flowchart TD
  A[Receive Request] --> B[Authenticate] --> C[Resolve Route] --> D[Select Eligible Credential] --> E[Connect Upstream]
  E --> F{Any response committed to client?}
  F -- No --> G{Safe replay and retry explicitly supported?}
  G -- Yes --> H[Try next eligible candidate only in a future fallback release]
  G -- No --> I[Return mapped error]
  F -- Yes --> J[Keep same upstream; never switch transparently]
  J --> K[Forward SSE chunks and tool-call deltas]
  K --> L{Client cancelled / upstream ended / error?}
  L --> M[Propagate cancellation or terminate stream safely]
  I --> N[Record trace]
  M --> N
```

首个预览版不实现跨候选 Fallback，但必须实现 SSE 事件转发、工具调用增量（tool-call deltas）、客户端取消向上游传播、上游异常和连接中断的清晰结束行为。响应一旦提交给客户端，不得切换上游。

## 7. 客户端路由分配与安全写入

```mermaid
sequenceDiagram
  actor User
  participant UI
  participant App
  participant Adapter as Client Adapter
  participant FS as File System
  participant Journal as Sync Journal
  participant Backup
  participant DB
  User->>UI: Select target + persistent route assignments
  UI->>App: save assignments(expected revision)
  User->>UI: Preview Sync
  UI->>App: previewSync(targetId)
  App->>Adapter: read, classify ownership, merge plan
  Adapter->>FS: read current target and fingerprint
  Adapter-->>App: Desired vs Last Applied vs Observed + Diff
  App-->>UI: DiffPreview(previewId, risks)
  User->>UI: Confirm Apply
  UI->>App: applySync(previewId, confirmation)
  App->>FS: lock target; re-read and compare fingerprint
  alt changed / ownership conflict / unsafe merge
    App-->>UI: reject; require fresh preview or manual resolution
  else safe
    App->>Journal: persist intent + before/after fingerprints
    App->>Backup: create and verify backup
    Backup-->>App: backup verified
    App->>Journal: stage=backup_verified
    App->>FS: temp write + flush/fsync + atomic replace
    App->>Journal: stage=replaced
    App->>FS: read-back verify
    App->>Journal: stage=post_write_verified
    App->>DB: commit immutable receipt
    App->>Journal: stage=receipt_committed
    App-->>UI: receipt + actual verification level
  end
```

### 7.1 文件替换后回执缺失的崩溃协调

进程重启时扫描未结束 Journal：

- 当前文件指纹等于 `before_fingerprint`：判定文件未替换，可报告未应用；是否重试须由用户显式操作。
- 当前文件指纹等于 `intended_after_fingerprint`：判定替换已发生，补做写后验证并生成/补记 Receipt。
- 两个指纹都不匹配：标记 `needs_reconciliation`，展示外部修改冲突，禁止自动覆盖和直接重试。
- 目标原本不存在时，`before_fingerprint=file_absent`；新建文件的撤销仅在其当前指纹仍等于 BuddyMux 预期写入值时，经确认删除。

### 7.2 Restore 是新的受保护写入

Restore 必须取得当前文件指纹并生成 Restore Preview；用户确认后重新复核指纹，先备份当前文件，再写入备份内容、读回验证并生成新的 Receipt。预览后发生外部修改则停止。恢复不是对旧 Receipt 状态的回写。

## 8. 状态机

### 8.1 Credential 控制与连接健康（两个维度）

```mermaid
stateDiagram-v2
  [*] --> EnabledUnknown
  EnabledUnknown --> Testing: explicit test
  Testing --> EnabledHealthy: auth success
  Testing --> EnabledInvalid: explicit auth rejection
  Testing --> EnabledTransientError: timeout / rate limit / network error
  EnabledHealthy --> Testing: retest
  EnabledInvalid --> Testing: secret rotation or explicit retry
  EnabledTransientError --> Testing: retry
  EnabledHealthy --> Disabled: user disable
  EnabledInvalid --> Disabled: user disable
  EnabledTransientError --> Disabled: user disable
  Disabled --> EnabledUnknown: user enable
```

### 8.2 Credential Access（发现与调用证据正交）

发现事实：

```mermaid
stateDiagram-v2
  [*] --> Unknown
  Unknown --> Discovered: 完整发现批次包含模型
  Discovered --> AbsentLatestCompleteRun: 后续完整批次未包含模型
  AbsentLatestCompleteRun --> Discovered: 后续完整批次重新包含模型
```

调用事实：

```mermaid
stateDiagram-v2
  [*] --> Untested
  Untested --> Succeeded: 当前修订的显式调用验证成功
  Untested --> Denied: 明确鉴权拒绝 / 模型不存在
  Untested --> TransientFailure: timeout / rate limit / network error
  TransientFailure --> Succeeded: 当前修订的显式调用验证成功
  TransientFailure --> Denied: 后续明确拒绝
  Denied --> Succeeded: 用户显式重新验证且成功
  Succeeded --> InvalidatedByRevision: Source / Credential revision 变化
  Denied --> InvalidatedByRevision: Source / Credential revision 变化
  TransientFailure --> InvalidatedByRevision: Source / Credential revision 变化
  InvalidatedByRevision --> Succeeded: 新修订下显式验证成功
  InvalidatedByRevision --> Denied: 新修订下明确拒绝
```

Discovery 的再次出现不能清除 `Denied`；超时、限流和取消不能被解释为 `Denied`。完整发现批次未返回模型只更新发现维度，不删除调用历史。依赖修订变化使当前证据标记为 `invalidated_by_revision`；单纯超过展示阈值只显示 `revalidation_suggested`，不改变调用资格。Source / Credential 禁用是独立硬门，始终阻止新请求。

单次首次真实请求授权：

```mermaid
stateDiagram-v2
  [*] --> NotAuthorized
  NotAuthorized --> Authorized: 用户确认费用与未验证提示
  Authorized --> Consumed: Gateway 在上游请求前原子消费
  Authorized --> Expired: 到期或依赖 revision 变化
  Authorized --> Revoked: 用户撤销 / 路由变更
  Consumed --> Completed: 请求完成（成功/拒绝/暂态失败均消费）
```

`allow_unverified_once` 只允许存在一条当前修订、未消费、未过期的授权记录；首次上游尝试前消费。超时/限流等暂态失败不推断永久无权，但该授权不自动复用；下一次尝试必须重新授权或先完成显式管理侧验证。授权不能绕过 Gateway Auth、Route Candidate 与 Unified Model Binding 校验。

### 8.3 Route Policy

```mermaid
stateDiagram-v2
  [*] --> Draft
  Draft --> Blocked: identity / binding / credential / evidence invalid
  Draft --> Ready: primary candidate validates
  Ready --> Draft: edit
  Ready --> Blocked: dependency revision invalidated
  Blocked --> Ready: dependency repaired and revalidated
  Ready --> Disabled: user disables
  Disabled --> Draft: user re-enables for review
```

### 8.4 Gateway Runtime

```mermaid
stateDiagram-v2
  [*] --> Stopped
  Stopped --> Starting: explicit start
  Starting --> Running: valid snapshot activated
  Starting --> Stopped: no valid snapshot / bind error
  Running --> Applying: new desired revision
  Applying --> Running: new revision activated
  Applying --> Running: apply failed; old active revision retained
  Running --> Stopping: explicit stop
  Stopping --> Stopped: shutdown complete
```

### 8.5 Sync Journal

```mermaid
stateDiagram-v2
  [*] --> IntentPrepared
  IntentPrepared --> BackupVerified: backup integrity confirmed
  BackupVerified --> TempWritten: temp content flushed
  TempWritten --> Replaced: atomic replacement succeeded
  Replaced --> PostWriteVerified: read-back matches intended fingerprint
  PostWriteVerified --> ReceiptCommitted: receipt persisted
  IntentPrepared --> NeedsReconciliation: interrupted / ambiguous
  BackupVerified --> NeedsReconciliation: interrupted / ambiguous
  TempWritten --> NeedsReconciliation: interrupted / ambiguous
  Replaced --> NeedsReconciliation: receipt missing / result uncertain
  NeedsReconciliation --> ReceiptCommitted: reconciliation proves after-state
  NeedsReconciliation --> IntentPrepared: reconciliation proves before-state; new explicit attempt required
```

## 9. 不变量与失败路径验收

1. 每个正常客户端推理请求必须经过 Gateway Auth；管理侧 Provider 测试是显式、受限、可计费提醒的单独 Operation。
2. Candidate 必须绑定到 Route Policy 的 Unified Model；Credential 必须属于同一 Source。
3. `discovered` 不等于 `succeeded`；未验证首次请求必须有绑定当前修订的用户单次 opt-in，且在上游请求前消费。
4. 访问证据绑定 Source / Credential 修订号和有效期；完整发现缺失只更新发现事实，不能删除调用历史；旧任务迟到不能恢复旧资格。
5. `public_model_id` 全局唯一、区分大小写、精确匹配。
6. 停用/撤销/轮换 Credential 必须先经 Revocation Gate 阻止新请求；即便持久化失败也保持 fail-closed，不能让旧快照继续授权。
7. Preview 指纹不一致、备份失败、托管归属冲突时禁止写入。
8. Apply / Restore 先写 Journal；回执丢失时核对指纹，不盲目重试。
9. Restore 需要新的 Preview、Confirm、备份和 Receipt。
10. 首版不做透明 Fallback，但必须正确处理 SSE、工具调用增量、取消和连接中断。
11. 文件已写入不等于客户端刷新或运行已验证。
12. 共享 Gateway Key 不证明客户端身份；未知归因必须如实显示。
