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
    APP --> DB[(Local Database)]
    APP --> VAULT[OS Secure Storage]
    APP --> CFG[Client Config Files]
    CLIENT[AI Client Apps] --> GW[Local Gateway]
    GW --> APPCORE[Runtime Routing Core]
    APPCORE --> VAULT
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
    end
    subgraph Ports
      P1[Provider Driver Port]
      P2[Secret Store Port]
      P3[Repository Ports]
      P4[Client Adapter Port]
      P5[HTTP Transport / Clock / File System]
    end
    subgraph Adapters
      D1[Provider Drivers]
      D2[OS Secret Store Adapter]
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
| Persistence | SQLite | 非 Secret 业务数据、索引、操作记录与迁移 |
| Secret Storage | OS Secure Storage Adapter | 上游 Credential Secret 与本地 Gateway Secret |
| HTTP / Protocol | Rust HTTP + Provider/Protocol Adapters | 上游调用、下游协议入口、流式传输 |

此表是目标技术方向，不指定未经评估的具体 crate、ORM、状态管理库或 HTTP 框架。具体依赖通过 ADR 决策。

## 5. 模块边界

### 5.1 Source Management

职责：Source 配置、驱动类型、端点、连接测试、Source 生命周期。  
不负责：具体模型路由决策、客户端配置格式。

### 5.2 Credential Management

职责：Credential 元数据、Secret 引用、No Auth 模式、测试状态、禁用和删除保护。  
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
不得根据名称字符串自动合并为已确认同一模型。

### 5.5 Routing

职责：对外 model ID 解析、Unified Model 绑定、候选 Provider Model / Credential、策略和 readiness 检查。  
第一版策略保持确定性：Primary + 明确排序的候选。复杂策略后置。

### 5.6 Gateway Runtime

职责：监听、鉴权、协议入口、模型解析、路由快照、凭证选择、请求转发、流式响应和 Trace。  
不负责：客户端配置文件写入、模型目录 UI 管理。

### 5.7 Client Integration

职责：客户端 Adapter、安装/Edition 识别、Config Target 检测、配置生成、Diff、写入、备份、恢复、回执。  
路径检测策略与配置格式适配分开；一个格式 Adapter 可以有多个明确路径 Preset。

### 5.8 Activity & Diagnostics

职责：Operation Event、Gateway Request Trace、错误分类、脱敏、诊断查询。  
默认不持久化完整 Prompt / Response。

## 6. Control Plane 与 Data Plane 协作

管理操作更新持久化状态。成功提交后生成不可变或可版本化的 `Runtime Configuration Snapshot`。Gateway 使用最新已发布快照处理请求。

```mermaid
sequenceDiagram
  participant UI as Vue UI
  participant APP as Application Service
  participant DB as SQLite
  participant RT as Runtime Config Publisher
  participant GW as Gateway Runtime
  UI->>APP: Update Route Policy
  APP->>DB: Validate + Commit Policy
  DB-->>APP: Commit OK
  APP->>RT: Publish new revision
  RT->>GW: Atomic snapshot swap
  GW-->>RT: revision activated
  RT-->>APP: Publish receipt
  APP-->>UI: Updated revision + readiness
```

请求处理时不逐次读取 UI 状态。运行时快照包含路由、模型实例、Credential 引用和必要的 Provider 参数；Secret 在请求执行时通过 Secret Store 安全读取或使用受控缓存。快照中不得包含可被日志序列化的明文 Secret。

## 7. 后台任务与并发

所有外部 IO 操作由 Operation Manager 管理：连接测试、模型发现、客户端检测、备份/恢复和诊断导出。

每个 Operation 至少具备：`operation_id`、`kind`、`subject_id`、`status`、`started_at`、`finished_at`、`progress`、`cancellation_requested`、`error_code`。

状态：`queued → running → succeeded | failed | cancelled`。  
超时和取消由应用层传递到 Driver/Adapter；页面关闭不应自动丢失任务状态。

并发控制：同一 Config Target 的写入互斥；同一 Credential 的发现任务可按策略串行化；不同 Credential 的模型发现可并行，但须限制全局并发和网络资源。

## 8. 数据与存储边界

- SQLite 保存业务元数据、关系、Route Policy、Operation、Receipt 和活动索引。
- Secret Store 保存上游密钥和 Local Gateway Key；SQLite 只保存不可逆标识或安全引用。
- 客户端配置文件由 Config Adapter 读写；写入前记录文件指纹与备份位置。
- Activity 可有保留期与容量上限；默认脱敏。

## 9. 错误边界

错误必须携带机器可读 `code`、用户可读 `message`、`retryable`、可选 `subject` 和安全的 `details`。不得把原始 HTTP 请求头、密钥、完整路径中的隐私信息或完整上游响应原样展示。

领域错误与基础设施错误分离：CredentialDisabled、ModelNotAccessible、RouteNotReady 是业务错误；DnsFailure、TlsFailure、Timeout 是基础设施错误。

## 10. 扩展机制

Provider Driver 与 Client Adapter 使用显式注册表（Registry）和能力声明。首期不做任意第三方动态加载插件；避免本地代码执行面扩大。

扩展新 Driver/Adapter 必须提供：契约实现、能力声明、兼容测试夹具、脱敏规则、错误映射和文档。

## 11. 架构决策记录（ADR）清单

实施前需要独立 ADR 的事项：

1. Credential Secret 使用 OS Keychain 的具体接口和降级策略。
2. Gateway Runtime 与 Tauri Host 的线程/异步 Runtime 生命周期。
3. SQLite 访问层、迁移工具和事务策略。
4. HTTP Server / Client 与流式传输库。
5. Provider Driver 注册与协议抽象粒度。
6. Runtime Snapshot 的构建、原子发布和 Secret 读取模型。
7. Config Target 文件写入与跨平台原子替换策略。
8. Activity 保留期、大小上限与诊断导出规则。

## 12. 架构验收

- Domain 单元测试可以不启动 Tauri、不访问 SQLite、不发网络请求。
- Provider Driver 可用契约测试独立验证。
- Gateway 可在 UI 未打开页面的情况下处理请求（桌面应用生命周期内）。
- 更新路由后运行时能原子切换到新 revision，不出现半更新状态。
- 所有客户端配置写入都通过统一 Sync Use Case。
- 任何上游 Secret 都不会出现在 IPC 查询结果、普通日志或 Runtime Snapshot 的可序列化调试输出中。
