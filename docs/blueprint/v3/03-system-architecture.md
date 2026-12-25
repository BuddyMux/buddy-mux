# BuddyMux V3 — System Architecture

> 架构风格：本地优先的模块化单体（Modular Monolith）+ Ports & Adapters。  
> 核心边界：Control Plane 与 Data Plane 逻辑分离；进程可以共用，职责、依赖、运行任务不能混在一起。

## 1. 架构目标

1. 业务模型独立于 UI 框架、Tauri IPC、SQLite 和具体 HTTP 客户端。
2. Provider 与 Client 通过 Adapter 扩展，不在核心领域散布厂商/客户端特判。
3. Gateway 请求路径尽量短、可预测、可观测；不依赖 UI 存活。
4. 慢操作异步执行，有取消、超时和 operation tracking。
5. 配置写入具备并发保护、备份、原子性和可恢复语义。
6. 允许未来把 Gateway 独立成进程，但首版不以微服务或多进程分布式架构增加复杂度。

## 2. 系统上下文

```mermaid
flowchart LR
    U[User] --> UI[BuddyMux Desktop UI]
    UI --> APP[BuddyMux Local Application]
    APP --> DB[(Local Database, including local credentials)]
    APP --> CFG[Client Config Files]
    CLIENT[AI Client Apps] --> GW[Local Gateway]
    GW --> APPCORE[Runtime Routing Core]
    APPCORE --> DB
    APPCORE --> UP[Upstream AI Services]
    APP --> OBS[Local Activity / Diagnostics]
    GW --> OBS
```

用户与桌面 UI 交互；桌面应用负责配置面和运行面。AI 客户端只需要了解本地 Gateway URL、本地 Gateway Key 以及暴露给它的模型 ID。

## 3. 逻辑分层

```mermaid
flowchart TB
    subgraph Presentation
      VUE[Vue UI]
      IPC[Tauri Command / Event Facade]
    end
    subgraph Application
      UC[Use Cases / Application Services]
      JOB[Operation Manager]
      QUERY[Read Models / Query Services]
    end
    subgraph Domain
      SRC[Source & Credential]
      CAT[Model Catalog & Access]
      ROUTE[Routing Domain]
      CLIENT[Client & Config Sync Domain]
      GWDOM[Gateway Policy / Auth Domain]
      REVOKE[Credential Revocation Gate]
    end
    subgraph Ports
      P1[Provider Driver Port]
      P2[Credential Repository Port]
      P3[Repository Ports]
      P4[Client Adapter Port]
      P5[HTTP Transport / Clock / File System]
    end
    subgraph Adapters
      D1[Provider Drivers]
      D2[SQLite Credential Repository Adapter]
      D3[SQLite Repository Adapter]
      D4[Client Config Adapters]
      D5[Gateway HTTP Server & Protocol Adapters]
    end
    VUE --> IPC --> UC
    UC --> JOB
    UC --> QUERY
    UC --> SRC
    UC --> CAT
    UC --> ROUTE
    UC --> CLIENT
    UC --> GWDOM
    UC --> REVOKE
    D5 --> REVOKE
    UC --> P1
    UC --> P2
    UC --> P3
    UC --> P4
    P1 --> D1
    P2 --> D2
    P3 --> D3
    P4 --> D4
    D5 --> ROUTE
    D5 --> P1
    D5 --> P2
```

### 依赖规则

- Presentation 只能通过 Application API 访问业务能力，不直接调用 SQLite 或文件系统。
- Domain 不依赖 Vue、Tauri、SQLite、HTTP 框架和具体 OS API。
- Application 编排用例，依赖 Domain 和抽象 Port。
- Adapter 实现 Port；不得让某个 Provider Driver 依赖 UI 类型。
- Gateway Runtime 可以读取只读运行快照/查询接口，不应在每个请求中进行 UI IPC。
- 文件写入只允许通过 Client Config Adapter + Sync Application Service 执行。

## 4. 目标技术实现载体

基于已确认的技术偏好，建议目标实现载体为：

| 层次 | 技术方向 | 责任 |
|---|---|---|
| Desktop UI | Vue + TypeScript | 页面、表单、交互状态、可视化诊断 |
| Desktop Host | Tauri | 桌面生命周期、IPC、窗口与系统集成 |
| Application / Domain | Rust | 用例编排、核心规则、后台任务、Gateway Runtime |
| Persistence | SQLite | 业务数据、凭据、本机索引、操作记录与迁移；凭据按个人本机决定存储 |
| Credential Access | SQLite-backed repository | 上游 Credential 与本地 Gateway Credential 的受控读写；不依赖 OS Secure Store |
| HTTP / Protocol | Rust HTTP + Provider/Protocol Adapters | 上游调用、下游协议入口、流式传输 |

此表是目标技术方向，不指定未经评估的具体 crate、ORM、状态管理库或 HTTP 框架。具体依赖通过 ADR 决策。

## 5. 模块边界

### 5.1 Source Management

职责：Source 配置、驱动类型、端点、连接测试、Source 生命周期。  
不负责：具体模型路由决策、客户端配置格式。

### 5.2 Credential Management

职责：Credential 元数据、Secret 引用、No Auth 模式、启停意图、鉴权健康、凭证修订号、轮换和删除保护。Secret 或鉴权身份变更递增 `credential_revision`；显示名修改不使访问证据失效。  
不负责：模型目录去重、请求协议转换。

### 5.3 Provider Drivers

能力接口建议拆分：

- `test_connection(source, credential)`
- `discover_models(source, credential, cancellation)`
- `invoke(provider_model, credential, request, context)`
- `capabilities()`

发现和调用必须是不同能力：列出模型不等于模型调用成功。Driver 声明协议能力、鉴权方式、流式能力、取消支持、模型列表能力和已验证特性。

### 5.4 Model Catalog

职责：Provider Model 原始实例、Unified Model、别名、模型能力元数据、Credential Access 关系、模型归一化建议。  
能力元数据按 ADR-012 管理：Provider 缺少字段时按模型名称自动查询并缓存外部模型资料；相同名称可复用基础资料，Provider-specific 声明和用户字段级覆盖分别保留。能力资料复用不创建 Model Binding，不改变 Provider Model 身份。不得根据名称字符串自动合并为已确认同一模型。

### 5.5 Routing

职责：对外 model ID 解析、Unified Model 绑定、候选 Provider Model / Credential、策略和 readiness 检查。  
首个预览版只实现 `primary_only`。每条 Route Policy 的 `public_model_id` 全局唯一、区分大小写、完整匹配；其 Unified Model 必须与每个 Candidate 的 Provider Model Binding 一致。候选 Credential 必须属于该 Provider Model 的 Source，且访问证据必须对应当前 Source / Credential 修订。复杂策略后置。

### 5.6 Gateway Runtime

职责：监听、鉴权、协议入口、模型解析、路由快照、凭证选择、请求转发、流式响应和 Trace。  
不负责：客户端配置文件写入、模型目录 UI 管理。

### 5.7 Client Integration

职责：客户端 Adapter、安装/Edition 识别、Config Target 检测、持久化 Client Route Assignment、配置生成、Diff、写入、备份、恢复、回执。Adapter 同时定义托管文件/字段归属与安全合并策略。  
路径检测策略与配置格式适配分开；一个格式 Adapter 可以有多个明确路径 Preset。

### 5.8 Activity & Diagnostics

职责：Operation Event、Gateway Request Trace、错误分类、脱敏、诊断查询。  
默认不持久化完整 Prompt / Response。

## 6. Control Plane 与 Data Plane 协作

Control Plane 管理 **Desired Configuration**；Data Plane 只消费已经成功激活的 **Active Runtime Snapshot**。二者逻辑分离，但首期部署在同一个本地模块化单体内。

```mermaid
sequenceDiagram
  participant UI as Vue UI
  participant APP as Application Service
  participant DB as SQLite
  participant PUB as Runtime Publisher
  participant GW as Gateway Runtime
  UI->>APP: Save desired configuration B
  APP->>DB: Validate + commit desired_revision B
  DB-->>APP: Commit OK
  alt Gateway is running
    APP->>PUB: Apply B
    PUB->>GW: Build and atomically swap snapshot B
    alt activation succeeds
      GW-->>PUB: active_revision B
      PUB->>DB: Commit active_revision + last_good_revision B
    else activation fails
      GW-->>PUB: activation failed; retain A
      PUB->>DB: Keep active_revision + last_good_revision A
    end
  else Gateway is stopped
    APP-->>UI: Saved B; remains stopped
  end
  APP-->>UI: Desired / Active / Last-good state
```

必须区分四个事实：

- `desired_revision`：最近成功保存的目标配置版本。
- `active_revision`：Gateway 当前正在使用的快照；停止时为空。
- `last_good_revision`：最近成功激活且可用于恢复的版本。
- `desired_gateway_state`：用户最后明确表达的 running / stopped 意图。

Route Policy 的内容 `revision` 只在其定义发生编辑时递增；发布行为不改写同一内容 revision，而是创建/激活独立的 Runtime Revision。与 Candidate 内容绑定的一次性首次请求授权因此不会仅因发布动作本身失效。运行中保存有效配置会尝试应用新版本；应用成功后才更新 Active 和 Last-good。应用失败时保留旧 Active，不将“已保存”显示为“已生效”。停止期间保存不自动启动；用户显式 Start 时加载最新有效 Desired。异常重启只有在用户期望状态为 running 时才尝试恢复 Last-good；若用户主动 Stop，则保持停止。恢复失败时保持停止并明确告警。

快照只保存 Source / Credential 标识与修订、路由和必要的非 Secret 参数，不包含可序列化明文 Secret。每个新请求在凭证选择时都必须经过 Credential Revocation Gate，检查 Source / Credential 当前启停状态与安全修订；禁用、撤销或轮换必须立即阻止旧快照继续选择旧凭证。该 Gate 使用进程内并发安全的 revision / deny registry，不要求每次推理重新加载整份配置或查询 UI。写操作先发布阻断标记，再持久化新状态；持久化失败时保持 fail-closed 并进入待协调状态，不能在不确定时重新放行。命令成功返回前，新的安全状态必须已对新请求可见。运行快照不能成为撤销权限的旁路。

管理侧 `testConnection` / `testModelAccess` 是独立、用户主动触发的 Operation，可直接通过 Provider Driver 受限调用上游并提示潜在费用；它不使用客户端 Gateway 鉴权，也不意味着业务路由已发布。正常下游客户端推理必须经过 Local Gateway 鉴权和 Route Policy。

请求处理不逐次读取 Vue 状态或任意 SQLite 业务对象。Gateway 使用原子切换的不可变 Runtime Snapshot；需要上游凭据时经受控 SQLite Credential Repository 读取或受控短期缓存，禁止进入快照调试输出、序列化 DTO 和日志。

## 7. 后台任务与并发

所有外部 IO 操作由 Operation Manager 管理：连接测试、模型发现、客户端检测、备份/恢复和诊断导出。

每个 Operation 至少具备：`operation_id`、`kind`、`subject_id`、`status`、`started_at`、`finished_at`、`progress`、`cancellation_requested`、`error_code`。

状态：`queued → running → succeeded | failed | cancelled`。  
超时和取消由应用层传递到 Driver/Adapter；页面关闭不应自动丢失任务状态。

并发控制：同一 Config Target 的写入互斥；同一 Credential 的发现任务可按策略串行化；不同 Credential 的模型发现可并行，但须限制全局并发和网络资源。任务启动时捕获 Source `connection_revision` 与 Credential `credential_revision`；结果提交前再次校验版本，不匹配则将结果标为 stale，不得恢复旧访问资格。事件带单调 `sequence` 或版本号；迟到事件不能覆盖新状态，页面切换后可 Query 最终任务结果。

## 8. 数据与存储边界

- SQLite 保存业务元数据、关系、Route Policy、Operation、Receipt、活动索引，以及按已确认决定存储的 Provider Credential 与 Local Gateway Key。
- 应用私有数据库与伴生文件按目标平台权限保护；SQLite 权限与 secure_delete 不等同于加密。普通 IPC、事件、日志、Trace 和导出不得包含明文凭据。No Auth 来源仍可使用。
- 客户端配置文件由 Config Adapter 读写；写入前记录文件指纹与备份位置。
- Activity 可有保留期与容量上限；默认脱敏。

## 9. 错误边界

错误必须携带机器可读 `code`、用户可读 `message`、`retryable`、可选 `subject` 和安全的 `details`。不得把原始 HTTP 请求头、密钥、完整路径中的隐私信息或完整上游响应原样展示。

领域错误与基础设施错误分离：CredentialDisabled、ModelNotAccessible、RouteNotReady 是业务错误；DnsFailure、TlsFailure、Timeout 是基础设施错误。证据经过展示阈值不得单独产生 RouteNotReady；依赖修订变化或明确拒绝才可阻塞。

## 10. 扩展机制

Provider Driver 与 Client Adapter 使用显式注册表（Registry）和能力声明。首期不做任意第三方动态加载插件；避免本地代码执行面扩大。

扩展新 Driver/Adapter 必须提供：契约实现、能力声明、兼容测试夹具、脱敏规则、错误映射和文档。

## 11. 架构决策记录（ADR）索引

V3 的长期架构规则已在 `ADR-INDEX.md` 与 `adr/ADR-001` 至 `ADR-011` 中锁定初稿，包括本机 SQLite 凭据存储、Runtime Snapshot 与撤销、配置文件事务、活动保留、Preview 协议和发布门槛。本文不得另行定义与 ADR 冲突的平行规则。

以下实现选型仍允许在不改变 ADR 契约语义的前提下通过技术 Spike 决定：

1. Rust async Runtime 与 Tauri Host 的具体任务/线程编排。
2. SQLite 访问层、迁移工具与事务库。
3. HTTP Server / Client、SSE 流式传输的具体库。
4. JSON Schema / Rust / TypeScript 契约生成工具。
5. 各平台文件锁与原子替换 API 的具体 crate / 系统调用。

这些属于实现选型，不得借机改变模块边界、模型访问规则、Gateway 运行版本或配置恢复语义。相关技术 Spike 和通过条件见 ADR-001、ADR-005、ADR-006、ADR-008、ADR-009 与 Roadmap 阶段 0。

## 12. 架构验收

- Domain 单元测试可以不启动 Tauri、不访问 SQLite、不发网络请求。
- Provider Driver 可用契约测试独立验证。
- Gateway 可在 UI 未打开页面的情况下处理请求（桌面应用生命周期内）。
- 更新路由后运行时能原子切换到新 revision，不出现半更新状态。
- 所有客户端配置写入都通过统一 Sync Use Case。
- 任何上游 Secret 都不会出现在 IPC 查询结果、普通日志或 Runtime Snapshot 的可序列化调试输出中；其受控持久化位置为本机 SQLite 凭据表。


## 13. Review Revision 1.1 — 运行一致性补充

### 13.1 Runtime Revision 规则

- `desired_revision`：SQLite 中最近一次保存的目标配置版本。
- `active_revision`：当前 Gateway 实际使用的快照版本；Gateway 停止时为空。
- `last_good_revision`：最近一次确认成功激活、可用于异常恢复的版本。
- `desired_gateway_state`：用户最后明确表达的 running / stopped 意图。

保存、发布、启动、停止和恢复必须是不同的应用状态转移。运行中保存有效配置会自动尝试应用；发布成功后才更新 Active / Last-good；发布失败不能覆盖旧运行版本。停止期间保存不启动服务；显式启动加载最新有效 Desired。异常重启仅在 `desired_gateway_state=running` 时恢复 Last-good，不自动应用未经成功激活的配置。Credential 被停用/撤销或 Secret 轮换时，安全失效优先于旧快照；旧快照不可绕过凭证修订检查。

### 13.2 客户端分配与配置写入 Journal

Client Context 增加持久化 `Client Route Assignment`，记录 Config Target、稳定 Route Policy ID、启停状态、投影别名/选项、排序和修订号。配置同步不得仅依赖 UI 临时 Plan。

每次写入先持久化 `Sync Journal`：目标标识、规范化路径身份、原始指纹（含原文件不存在）、预期新指纹、备份引用、执行阶段和 Operation ID。阶段至少区分 `intent_prepared`、`backup_verified`、`temp_written`、`replaced`、`post_write_verified`、`receipt_committed`、`needs_reconciliation`。启动恢复时通过当前文件指纹与前后指纹核对：等于前值则判定未替换；等于预期新值则补记已替换事实并完成回执；两者都不匹配则标记冲突，绝不自动覆盖或重试。

恢复必须作为新的 Preview / Confirm / Apply 操作。恢复前复核当前文件等于预览基准，先备份当前状态，再原子替换并写入新 Receipt。若原目标是新建文件，撤销仅可在文件仍等于 BuddyMux 创建后的指纹时，经确认删除该文件。

### 13.3 异步与活动归因

Operation 事件带稳定顺序信息并可重新 Query；取消必须定义可取消边界。多个客户端共享同一 Gateway Key 时，Trace 的 `client_identity` 必须允许 `unknown`，不得用 User-Agent 推断为已验证身份。
