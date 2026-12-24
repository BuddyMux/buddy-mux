# BuddyMux V3 — Current-State Asset Audit

> 审计类型：只读静态代码与文档审计  
> 审计日期：2026-12-24  
> 目标设计基线：Frozen Blueprint Baseline 1.2.2（产品决定主体为 Review Revision 1.2.1；路线图/审计交接包含 PR #2 修订）  
> 被审计代码快照：e905efcc9de66b87f78485fd1df1f4e912d8579f（PR #2 合并后的旧 main）  
> 限制：本次未安装依赖、未运行 build/test、未启动程序、未访问用户数据库或客户端配置、未进行真实 Provider / WorkBuddy / CodeBuddy 调用。

---

## 1. Executive Summary

### 1.1 总体结论

**旧仓库有值得保留的工程资产，但不能作为 V3 的代码地基。建议 V3 采用独立 Git 根历史，从冻结蓝图重新建立工程目录、领域模型、契约和运行内核。**

审计快照包含 293 个文件、约 6.37 MB。当前桌面运行主路径已经转向 Tauri + Rust：apps/desktop/src-tauri/src/lib.rs 中的 build_runtime() 装配 Rust Repository、CredentialStore、ManagementService、TargetManager 和 GatewayController；Vue 管理界面通过 Tauri IPC 调用 Rust commands。与此同时，仓库仍保留 TypeScript 的 apps/server、apps/gateway、packages/core、packages/contracts 与 packages/workbuddy-adapter。它们包含有价值的历史实现与测试，但与 Rust 桌面主运行路径形成重复实现。

旧实现的核心业务模型仍以 **Provider + Route** 为中心。Rust SQLite schema 主要包含 providers、routes、state、restore_point、client_targets、credentials 等表；Provider 通过单一 credential_ref 引用凭据。它没有落实 V3 必须独立建模的 Source、Credential（一对多）、Provider Model、Unified Model、Model Binding、Credential Access、Route Policy / Candidate 等关系。

因此，旧代码中存在的是**局部能力和工程机制**，而不是一套可直接迁移的 V3 领域内核。

### 1.2 主要发现

| 主题 | 结论 |
|---|---|
| 产品/领域模型 | **Rewrite**。旧 Provider / Route 模型与 V3 的 Source / Credential / Model Catalog / Access Evidence 不一致。 |
| Rust 桌面宿主 | **Wrap / selectively adopt**。Tauri Host、托盘、桌面生命周期和部分文件系统能力有参考价值；应用用例与领域内核需要重建。 |
| Gateway | **Wrap**。回环监听、Bearer 鉴权、请求快照、SSE、取消和错误处理有可复用机制；路由解析、Credential Revocation Gate 和 Secret 生命周期必须按 V3 重做。 |
| SQLite / Secret | **Wrap**。本机 SQLite 明文存储与用户已确认的 ADR-005 一致；旧 schema 不兼容，必须按 V3 新领域模型建立迁移。旧 TypeScript Keychain 实现不得进入 V3 默认路径。 |
| 客户端配置同步 | **Wrap**。Ownership、Diff、指纹、备份、临时文件和原子替换有价值；缺少 V3 要求的持久化 Sync Journal、崩溃协调和完整独立 Restore 事务。 |
| Vue UI | **Rewrite**。旧组件与 Provider / Route 状态和旧导航耦合，应按 V3 IA 重建；仅挑选基础视觉/交互经验。 |
| 测试 | **Adopt / Wrap**。可迁移测试场景与夹具，不应把旧测试数量等同于 V3 验收通过。 |
| 构建/发布 | **Wrap**。pnpm、Tauri、签名候选发布流程有参考价值；需要重建 CI 与 V3 工作区边界。 |
| 文档 | 只迁移冻结的 V3 蓝图和经审计确认的工程决策；旧的多版规划、截图和实现进度归档为历史材料。 |

### 1.3 V3 实施前必须正视的差距

1. 没有 Source 下多 Credential 的完整领域表达与访问证据隔离。
2. 没有 Provider Model / Unified Model / Model Binding 的显式模型身份链。
3. 没有 Credential Access 作为独立关系的证据状态机。
4. 没有 V3 的首次真实调用单次授权、费用确认、修订绑定和原子消费机制。
5. 没有独立于旧 Runtime Snapshot 的 Credential Revocation Gate / durable revocation intent。
6. 客户端写入实现有指纹和原子替换，但未看到在目标替换前持久化 Sync Journal、启动时按 before / intended-after / third fingerprint 协调的完整链路。
7. 当前 Rust Runtime Snapshot 含有 Token 和 Provider Credential Bundle，与 V3 不将明文 Secret 放入可序列化运行快照的边界不一致。
8. TypeScript / Rust 两套运行实现并存；需确定 V3 唯一运行主路径，避免继续双重维护。
9. 未发现常规 PR CI 工作流；当前状态查询也没有返回该代码快照的状态检查记录。

### 1.4 总体建议

- 将旧代码保留为历史参照，而不是让新 V3 代码从旧 main 的提交历史继续演进。
- 建立只含冻结蓝图、工程说明和最小骨架的新根历史。
- 先实现 V3 Domain / Application / Ports 契约，再实现 SQLite、Driver、Gateway、Client Adapter 和 UI。
- 将旧实现中的协议测试向量、文件安全用例、备份/冲突场景、开发隔离策略转成 V3 测试材料。
- 旧数据导入必须是独立的只读分析、映射预览、用户确认和可回滚 Import Job；不得在新应用启动时静默迁移。

---

## 2. Repository / Runtime Map

### 2.1 仓库快照盘点

审计对象为旧 main 的固定提交 e905efc，递归 Git Tree 返回 293 个 Blob，合计约 6,373,942 bytes，Tree 未被截断。

| 路径 | 文件数 | 约占用 | 当前职责判断 |
|---|---:|---:|---|
| apps/desktop | 88 | 1.24 MB | Tauri 桌面应用、Rust Host、图标与开发脚本 |
| apps/web | 43 | 285 KB | Vue + TypeScript 管理 UI |
| apps/server | 21 | 165 KB | Fastify 管理服务及相关测试，旧运行实现 |
| apps/gateway | 11 | 94 KB | TypeScript Gateway 与子进程控制器，旧运行实现 |
| apps/cli | 5 | 17 KB | CLI / doctor 诊断入口 |
| packages/contracts | 3 | 13 KB | TypeScript / Zod 契约与类型 |
| packages/core | 10 | 56 KB | TypeScript Repository、Credential Store、Routing |
| packages/workbuddy-adapter | 7 | 51 KB | WorkBuddy / CodeBuddy 配置投影与文件同步逻辑 |
| docs | 约 90 | 约 3.2 MB | 产品、架构、历史计划、设计稿、截图与蓝图 |
| .github/workflows | 1 | 7 KB | 手动触发的候选发布工作流 |
| 其他根配置/脚本 | 其余 | — | pnpm workspace、测试、构建、版本和发布 |

文件数量和大小只用于定位，不代表资产质量。

### 2.2 当前桌面主运行链路

**已由代码静态确认：**

1. apps/desktop/src-tauri/src/lib.rs 的 run() 是 Tauri Host 入口。
2. build_runtime() 解析应用数据目录与客户端路径，打开 buddymux.db，建立 Rust Repository、CredentialStore、ManagementService、TargetManager 与 GatewayController。
3. apps/desktop/src-tauri/src/commands.rs 暴露 Tauri Commands：状态、Gateway Start/Stop/Apply、Provider CRUD、模型发现、Route CRUD、Target Detect/Preview/Commit、定义导入导出等。
4. apps/web/src/api.ts 使用 @tauri-apps/api/core 的 invoke()，并通过旧 HTTP 路径到 Tauri Command 的映射维持现有 UI 调用点。
5. apps/desktop/src-tauri/src/core/gateway.rs 使用 Axum 在同一 Rust Host 进程内管理本机 Gateway 任务；core/http.rs 实现请求入口。
6. core/service.rs 负责串行写操作、保存/应用版本、恢复点和崩溃恢复协调。

这条 Rust / Tauri 链路是旧代码当前最接近产品主路径的实现。不能因此直接认定其领域模型符合 V3。

### 2.3 并存的 TypeScript 实现

- apps/server/src/app.ts、service.ts、targets.ts：Fastify 管理 API、旧 Service、旧目标管理逻辑。
- apps/gateway/src/app.ts、controller.ts、protocol.ts：Fastify Gateway、子进程控制器和协议转换。
- packages/core/src/repository.ts、routing.ts、credentials.ts：旧 TypeScript 数据访问、快照构建和 Credential Store。
- packages/contracts/src/index.ts：旧 Provider、Route、Credential Bundle、Client Target 的 Zod Schema。
- packages/workbuddy-adapter/src/：客户端条目投影、所有权合并和文件同步。

从 apps/desktop/src-tauri/src/lib.rs 的实际装配关系看，Rust 内核是当前 Tauri 桌面应用的主要运行实现；TypeScript Server / Gateway 并非这条装配路径中的运行时依赖。它们仍可作为行为参考和测试来源，但 V3 不应无理由继续维护两套业务核心。

### 2.4 模块依赖和重复职责风险

当前仓库同时存在：
- Rust Repository / ManagementService / GatewayController / TargetManager；
- TypeScript Repository / ManagementService / GatewayController / TargetManager；
- TS Contracts 与 Rust Models / Commands 两组类型和校验。

这造成同一产品概念可能在两种语言中有不同状态、错误映射、恢复语义和测试覆盖。V3 应先确定跨语言契约的单一来源，再按 ADR-009 的技术 Spike 决定生成 DTO 还是用自动化契约测试验证，不能长期手工双写。

---

## 3. Stack & Infrastructure Inventory

### 3.1 技术栈

| 层 | 当前代码证据 | 审计意见 |
|---|---|---|
| Desktop Host | Tauri 2，Rust edition 2021，rust-version = 1.90 | 可沿用 Tauri + Rust 大方向；新 Host 装配与 Domain 分层重建 |
| Rust Runtime | Tokio、Axum 0.7、Reqwest 0.12、rusqlite 0.32、Serde | 是现有协议和并发处理的参考；具体版本需按 V3 构建/安全检查重新选择 |
| Web UI | Vue 3.5.45、TypeScript、Vite 8.3.8、Tailwind CSS 4.1、Reka UI 2.11 | 可作为候选技术参考；UI 页面与业务状态必须按 V3 重新设计 |
| Node Workspace | pnpm 11.0.4，Node >=22.13.0，workspace 覆盖 apps/* 与 packages/* | 旧 workspace 结构不一定适合 V3；保留工具链经验，不继承包边界 |
| TypeScript Server | Fastify 5.12.8 | 旧管理端实现，不应与 Rust Host 双主运行 |
| SQLite | Rust 使用 rusqlite；旧 TS Core 使用 Node SQLite；旧 Schema 以 Provider / Route 为核心 | 新建 V3 schema 和 migration；不得拿旧表结构当目标 schema |
| UI Component | Vue + Tailwind + Reka UI | 可重建设计系统、表单和可访问性规范 |
| Release | Tauri updater、GitHub Release Candidate 工作流 | 候选发布逻辑可审阅后封装；密钥与签名流程需按新根路径重配 |

### 3.2 数据库与凭据

Rust apps/desktop/src-tauri/src/core/repository.rs 中的旧 Schema 定义：
- providers：Provider 配置、endpoint、protocol、credential_ref 等。
- routes：Provider 引用、alias、upstream_model_id、能力字段等。
- state：saved / applied / synced、安装 ID、Gateway Desired 状态。
- restore_point：旧定义快照。
- client_targets / client_target_meta：客户端目标与元数据。
- credentials / credential_meta：明文凭据 Bundle 和初始化元数据。

Repository::open() 会检查已有表/列的形状并对部分未知旧结构拒绝启动；静态文件中没有发现成熟的、按 V3 领域版本管理的迁移注册体系。V3 必须建立自己的 schema 版本和 migration pipeline。

旧 Rust Repository 设置了 foreign_keys、journal_mode = DELETE、synchronous = FULL、secure_delete = ON、busy_timeout = 5000。旧凭据存储由 core/credentials.rs::CredentialStore 写入 SQLite credentials 表。它按当前用户权限限制目录与文件，并测试了 Unix 0700 / 0600、符号链接/硬链接拒绝等行为。这与 V3 的 ADR-005 本机 SQLite 决策方向一致，但旧数据库 Schema 和实体关系不能直接继承。

TypeScript packages/core/src/credentials.ts 另有 SystemCredentialStore，依赖 @napi-rs/keyring。它与已经确认的 V3 默认 SQLite 明文存储决定相冲突，不能进入 V3 默认实现。

### 3.3 测试、构建和发布

- Git Tree 中发现 33 个 *.test.ts 文件，分布在 CLI、Gateway、Server、Web、Core、WorkBuddy Adapter 和 release scripts。
- Rust 还有内嵌 #[cfg(test)] 测试，例如 core/targets.rs、core/service.rs、core/http.rs、core/protocol.rs。
- 根 scripts/test.mjs 只递归发现并运行 *.test.ts；未看到它集成 cargo test。
- .github/workflows/release-candidate.yml 是 workflow_dispatch 手动触发的候选发布流程，构建矩阵包括 macOS Apple Silicon 和 Windows x64；本次未发现常规 pull_request 测试工作流。
- 对旧代码快照的 combined status 查询没有返回状态记录（空 statuses）。这只说明本次查询无状态记录，不代表代码测试失败或成功。
- 本次审计没有运行任何构建或测试，因此旧测试是否仍可运行、Rust 测试是否全部通过、发布流程是否可复现，均为 **Unknown / Needs Runtime Verification**。

**V3 建议：** 在新根历史早期建立 PR CI，至少覆盖格式化、静态检查、Domain 单测、Rust 测试、前端检查、契约测试和集成测试。发布候选工作流与日常 PR CI 分开。

---

## 4. Capability Matrix（11 个领域对象 / 能力）

状态定义：
- **Implemented**：从静态代码可确认核心能力已实现，且与目标语义基本一致。
- **Partial**：存在相关实现，但模型、状态、边界或失败语义与 V3 不完整一致。
- **Missing**：审计快照中没有发现相应领域能力的实现证据。
- **Unknown**：代码片段不能可靠判断，需动态或外部环境验证。

| V3 领域 / 能力 | 旧实现状态 | 代码证据 | 关键差距 |
|---|---|---|---|
| Source | Partial | core/models.rs::Provider、repository.rs 的 providers 表、commands.rs Provider CRUD | Provider 将上游连接与单一 Credential 引用合并；没有独立 Source 下多 Credential 的聚合根和连接修订语义 |
| Credential | Partial | Rust core/credentials.rs::CredentialStore；Provider 的 credential_ref；credentials 表 | SQLite 明文存储基础存在，但 Credential 不是 Source 下独立可管理实体；旧 TS Keyring 路径与 V3 决策冲突 |
| Provider Model | Partial | routes.upstream_model_id、commands.rs::discover_models | 上游模型 ID 嵌在 Route 中，没有以 (source_id, upstream_model_id) 为身份的模型目录实体和发现来源记录 |
| Unified Model | Missing | 旧 Route alias 充当对外标识，model_code 用于旧映射 | 没有独立 Unified Model 以及多 Provider Model 聚合关系 |
| Model Binding | Missing | 未发现对应表、Domain 类型或绑定用例 | 无显式用户确认的 Provider Model → Unified Model 归一关系 |
| Credential Access | Missing | 旧 Provider 只有一个 credential_ref；发现操作按 Provider 触发 | 无法表达同 Source 多 Credential 对同一 Provider Model 的独立发现/调用证据，也没有按修订版本失效的 Access 状态机 |
| Routing | Partial | core/routing.rs::resolve_route 精确匹配 alias；旧 routes 表有 Provider 引用 | 有简单 Provider → Route 解析，但无 Route Policy / Candidate / Unified Model Binding / Credential Access readiness / first-use authorization |
| Gateway | Partial | core/gateway.rs::GatewayController、core/http.rs::router/boundary/chat、core/protocol.rs | 回环、鉴权、请求快照、SSE、取消及协议转换有实现；但旧快照带 Token/凭据、缺 V3 Credential Revocation Gate，路由资格仍基于旧 Provider / Route |
| Client Adapter | Partial | Rust core/targets.rs::TargetManager::presets；TS packages/workbuddy-adapter | WorkBuddy / CodeBuddy 有专用配置逻辑，但没有满足 V3 的通用 Adapter Port、格式/版本能力声明和统一 Ownership Contract |
| Config Target | Partial | client_targets 表、TargetManager::create/update/remove/detect | 持久化路径、目标、选择和回执；但缺少 V3 所需的完整物理文件身份、Adapter revision、Assignment revision 和三态投影模型 |
| Sync | Partial | Rust TargetManager::preview/commit、commit_target_config；TS syncConfig | 已有 Preview/确认、指纹、备份、临时文件、锁和替换；未发现目标文件改动前持久化 Sync Journal、启动崩溃协调和规范 Restore 新事务的完整实现 |
| Activity | Partial | Gateway 请求 ID、脱敏错误、诊断导出和状态事件 | 有局部诊断线索；未发现 V3 完整 Trace / Operation / Activity 审计模型、稳定事件 sequence、cursor 分页与默认隐私/保留联动的完整链路 |

**矩阵结论：** 没有一个旧领域能力可以直接标记为完整 V3 实现。旧代码最有价值的是基础设施机制、边界处理和测试案例，而不是业务实体本身。

---

## 5. Adopt / Wrap / Rewrite / Drop Decision Matrix

每项只给一个首选分类，避免“又复用又重写”的模糊结论。分类针对对应资产进入 V3 的建议方式，不代表旧文件要立即删除。

| 资产 / 路径 | 首选分类 | 证据与收益 | 与 V3 的主要差距 / 风险 | 建议 |
|---|---|---|---|---|
| Rust 平台文件系统基础：apps/desktop/src-tauri/src/platform_fs.rs | **Adopt** | 已有用户目录解析、私有目录/文件权限、路径安全、符号链接/硬链接拒绝与平台测试 | 仍需针对 V3 Config Target 的文件身份、锁、目录 fsync、macOS 语义验证；不能仅凭当前测试宣称跨平台完整 | 将其低层安全测试和经过审查的实现迁入新 Infrastructure；接口由 V3 Port 调用 |
| Rust SQLite 凭据存储：core/credentials.rs | **Wrap** | CredentialStore 有事务写入、权限保护、损坏/缺失失败关闭和不自动替换 Key 的行为；测试覆盖重要边界 | 它依附旧 Repository/旧凭据表，Credential 元数据与 Source 修订/Revocation Gate 尚未按 V3 一致性重构 | 保留本机 SQLite 的已确认决策与测试场景；重写 Repository Port 适配器和 V3 Credential Application Use Case |
| Rust SQLite Repository / Models：core/repository.rs、core/models.rs | **Rewrite** | 有 SQLite 实践、约束、事务和测试经验 | Provider + Route Schema 不表达 V3 的 11 个核心对象；没有 V3 Schema migration；旧快照与凭据引用关系不符合新模型 | 新建 V3 Schema、Migration、Repository Ports 和 Domain types；仅参考 SQLite 实现经验 |
| Rust Routing：core/routing.rs | **Rewrite** | 完整 alias 匹配、启用态过滤是可参考的基础行为 | 旧解析直接按 Provider / Route；没有 Unified Model Binding、Credential Access、revision readiness 与 Candidate | 依据 ADR-002/004 重建 Route Policy resolver 和 readiness validation |
| Rust Application Service / IPC：core/service.rs、commands.rs | **Rewrite** | 有串行写队列、保存/应用分离、状态发布、Gateway 恢复及 Tauri Command 装配经验 | 用例以旧 Provider/Route 数据操作为中心；缺少 V3 Operation、first-use auth、Access evidence、Revocation Journal、Client Assignment 和 Sync Journal 契约 | 只保留 Host 生命周期与经评审的基础设施经验；按 V3 API/IPC Contracts 重写 Application 层 |
| Rust Gateway HTTP / Lifecycle：core/http.rs、core/gateway.rs | **Wrap** | 回环监听、Host/Origin 校验、常量时间 Bearer 比较、快照捕获、在途请求跟踪、取消、排空和超时都有实作及测试 | 当前 Runtime Snapshot 包含 Token/Provider Credential Bundle；没有 Credential Revocation Gate 的请求前双检查；路由语义是旧模型 | 提取 transport/lifecycle 的可复用机制；所有路由、Secret 注入和撤销授权改由 V3 Application/Ports 控制 |
| Rust 协议实现：core/protocol.rs | **Wrap** | Chat 透传、Responses 转换、工具调用、usage、SSE 增量与不完整流错误有详细测试 | V3 首发只声明 Chat Completions；Responses 转换超出首发范围；具体转换行为不能替代 V3 Chat 契约测试 | 抽取可适用的 parser / SSE 测试向量；以 ADR-006 重新建立 Chat Driver 合约，Responses 暂不带入 Preview |
| Rust 客户端目标管理：core/targets.rs | **Wrap** | Ownership 冲突、预览 token、Target revision、指纹、备份、临时文件、文件锁和 rename 流程有较多工程细节 | TargetManager 将客户端判断硬编码；缺 durable Sync Journal、startup reconciliation、完整 Restore Preview/Confirm/Receipt；目标模型仍基于旧 Route | 将文件安全与冲突测试迁为 Adapter contract tests；按 ADR-007/008 重写为 Client Adapter Port + Safe Sync transaction |
| TypeScript WorkBuddy Adapter：packages/workbuddy-adapter/src | **Wrap** | Ownership marker、保留未知字段、投影、hash、备份、锁、临时文件和原子替换可提供行为案例 | 绑定 TypeScript 旧 Provider/Route 类型；缺少完整 V3 Journal / Restore；版本支持证据不充分 | 保留算法思想与 fixtures，适配器接口、DTO 和事务协调器按 V3 重建；不要把代码直接当作正式兼容证明 |
| TypeScript Contracts / Core：packages/contracts、packages/core | **Rewrite** | Zod 严格 Schema、DTO 校验、Repository tests、错误类型等有参考价值 | 类型以 Provider / Route 为中心；TS 与 Rust 双套契约；SystemCredentialStore 引入 Keyring | 以 ADR-009 的契约单一来源 Spike 决定工具；重写 V3 Schema；Keyring 路径不进入默认产品 |
| TypeScript Server / Gateway：apps/server、apps/gateway | **Drop** | 有独立 HTTP 管理、CSRF、Fastify、进程控制器、协议测试等历史经验 | 与当前 Rust Tauri 主运行路径重复；继续带入会重建双 Runtime、双 Repository 和双状态机 | 不迁入 V3 运行主路径。必要的测试向量/安全行为单独提取后，旧运行模块留在 legacy 历史分支 |
| Vue UI 页面：apps/web/src/App.vue、components/*、api.ts、model.ts | **Rewrite** | Vue / Tailwind / Reka UI 技术载体和部分交互代码可以参考 | 页面导航、状态类型与 Provider/Route 绑定；api.ts 保留旧 HTTP 路径映射；与 V3 Sources / Models / Routing / Clients / Activity IA 不一致 | 按 02 IA 从页面骨架重建；可选择复用纯视觉原语，但不得保留旧业务组件作为核心页面 |
| 开发隔离脚本：apps/desktop/scripts/dev.mjs | **Adopt** | 主动隔离开发数据库、客户端目录与 Gateway 端口，拒绝碰正式目录；符合用户数据保护方向 | 路径假设依赖旧目录和 .data/tauri-dev | 将保护规则迁到 V3 bootstrap / developer tooling，并补充 V3 Config Target / DB fixtures |
| 旧测试与 fixtures：apps/**/test、packages/**/test、Rust inline tests | **Adopt** | 覆盖 Provider 输入、路由、HTTP、SSE、Tool Call、取消、备份、Ownership、冲突、恢复、开发隔离等场景 | 测试断言旧状态模型；部分测试只测 helper，不覆盖 V3 完整 use case；没有执行结果证据 | 按 ADR 和 08 Roadmap 重写/移植测试意图；先转为 V3 Domain / Port / Adapter contract tests，再删旧断言 |
| 构建/发布脚本：scripts/*、.github/workflows/release-candidate.yml、Tauri updater 配置 | **Wrap** | 有锁定标签、候选构建、平台矩阵、updater artifact、release manifest 和审批工作流 | 路径、签名、分发和旧版本绑定；没有日常 PR CI 工作流 | 先搭 V3 CI，再将候选发布流程拆分、复核权限和 Secret 管理后迁移 |
| 旧 README / 计划 / 多版蓝图 / 设计稿：README.md、docs/GOAL.md、docs/PLAN.md、docs/PROGRESS.md、旧 docs/refactor/* | **Drop**（从 V3 活跃文档中） | 可追溯历史决策、旧 UI 尝试和真实实现进度 | 与 V3 冻结基线可能存在旧产品范围、协议和客户端兼容声明；并存会造成误读 | 不整体复制到新 main。保留在 legacy 历史分支；只按需摘录为带来源链接的历史注记 |
| 旧设计截图与 HTML 原型：docs/design/* | **Drop**（从 V3 活跃 UI 规格中） | 可用作历史视觉探索参考 | 部分截图来自模拟数据/旧 IA，不是 V3 交互规范 | 作为 legacy 历史材料保存；新 UI 以冻结 IA 和新的设计系统为准 |

### 5.1 Adopt / Wrap 的边界

“Adopt”只针对低耦合的安全机制或开发保护工具，不代表把旧模块原封不动复制到新项目。Gateway、Credential、Sync 等跨领域模块采用 Wrap，是因为其底层技术经验有效，但外部契约和领域语义必须重新建立。

---

## 6. Data & Client Config Migration Assessment

### 6.1 旧数据库映射初判

旧数据库不可直接作为 V3 数据库，也不能通过简单重命名表完成迁移。

| 旧资产 | 可能映射到 V3 | 可以自动读取的内容 | 必须用户确认 / 重新验证的内容 |
|---|---|---|---|
| providers | Source + 一个或多个 Credential | 名称、Endpoint、Protocol、启用状态、旧 Credential 引用 | 旧 Provider 与 V3 Source 的归并关系；认证方式与每个 Credential 的身份；若未来存在多 Credential 记录，需明确拆分 |
| credentials | Credential Secret | 旧引用、Bundle 是否存在、脱敏的存在状态 | Secret 是否完整、是否仍有效；任何导入必须遵守 ADR-005，不能在审计阶段读出或导出 Secret |
| routes | Provider Model + Unified Model + Model Binding + Route Policy + Candidate | 原始上游模型 ID、旧 alias、旧 Provider 引用、显示名、能力字段 | 同名模型是否为同一 Unified Model；旧 alias 是否作为新 public_model_id；Binding 是否成立；Credential Access 必须重新发现/验证，不能由旧 Route 存在推断 |
| Route capabilities / capability_sources | Capability Evidence | 能力字段和旧 source 标记 | 字段来源的可信等级、是否过期、是否为人工声明；必要时重新核验 |
| client_targets | Installation / Config Target / Client Route Assignment | 目标工具、路径、owner、selection、revision、旧 receipt 元数据 | Edition / Build / Config Target 是否仍存在；目标路径归属、assignment 关系和旧 receipt 的可信程度 |
| restore_point | Import 历史 / 仅供参考 | 旧定义快照 | 不自动当成 V3 Last-good Runtime Revision；必须验证其 Credential 引用、数据一致性与目标版本 |
| state | Installation Metadata / 旧版本线索 | installation_id、saved/applied/synced、旧 Gateway Desired 状态 | 不把旧版本号直接映射到 V3 Desired/Active/Last-good revision |
| credential_meta / 备份文件 | 凭据审计/备份参考 | 存在性及元数据 | 可能含已轮换/删除 Secret；不可自动导入/清理；按敏感文件管理 |

### 6.2 Import Adapter 建议流程

1. **只读探测**：选择用户明确指定的旧数据库副本；不直接改动当前应用数据目录。
2. **完整性检查**：检测 schema shape、必要表、Credential 引用完整性和 SQLite integrity；报告无法解读或旧格式。
3. **脱敏映射报告**：列出 Provider → Source 草案、Credential 数量、模型与路由草案、目标路径数量和冲突；绝不输出 Secret。
4. **模型归一化确认**：同名 Provider Model 只提供建议，不自动生成跨 Source Binding。
5. **访问证据重建**：旧发现信息不能直接升级为 V3 verified；按用户主动操作重新发现/测试，或按 V3 first-use 授权。
6. **客户端目标重新探测**：不凭旧 Target 路径或 Receipt 直接写入；重新解析 Edition / Build / Config Target、文件指纹和 ownership。
7. **用户确认后导入**：在新 V3 数据库事务中写入；保留旧数据库原件。
8. **失败回滚**：新库事务失败不影响旧库；Import Job 记录可恢复的失败状态。
9. **客户端写入独立执行**：导入数据不自动同步客户端文件；每个 Target 重新 Preview / Confirm。

### 6.3 客户端配置迁移风险

旧 Target Manager 已有 owner 标记和冲突检查，但 V3 的 Ownership Manifest、ClientRouteAssignment 和 SyncReceipt 语义更严格。不能将旧的 synced 版本水位解释为某个具体 Config Target 已完成写入，也不能把旧 Receipt 等同于 V3 Receipt。

---

## 7. Security & Reliability Findings

严重级别说明：**Critical** 会绕过已确认核心安全边界；**High** 会阻止 V3 Preview 正确性/恢复门槛；**Medium** 需要在对应开发切片完成；**Info** 为已确认取舍或需透明披露。

### High

1. **旧 Runtime Snapshot 直接携带 Secret。**  
   apps/desktop/src-tauri/src/core/models.rs::RuntimeSnapshot 及 SnapshotProvider 保存 token 和 Credential Bundle；core/routing.rs::build_snapshot 把凭据解析进快照。V3 ADR-003/004 要求 Secret 受控读取、不可通过普通可序列化快照/调试路径暴露，并且每个上游发送需检查 Revocation Gate。V3 不应沿用旧 Snapshot 结构。

2. **缺少 Credential Revocation Gate / durable revocation intent 的实现证据。**  
   旧 Service 有 Gateway Desired、恢复点、退避恢复和版本发布逻辑，但未发现 ADR-004 要求的独立 deny gate、revocation intent journal、启动先重放撤销状态再启动 Gateway 的完整链路。此项是 V3 Preview 高优先级核心。

3. **客户端写入缺少持久化 Sync Journal 和启动协调。**  
   Rust TargetManager::preview/commit 与 commit_target_config 做指纹校验、锁、备份、临时文件、写入同步和 rename；随后才写 Receipt。未发现目标替换前持久化 Journal，也未发现启动时按 before / intended-after / third fingerprint 自动协调的完整实现。进程在替换后、Receipt 落库前崩溃时，不能仅凭当前代码宣称符合 ADR-008。

4. **旧领域约束无法保证 V3 Route readiness。**  
   旧 Route 只关联 Provider，没有 Credential Access / Unified Model Binding / Candidate revision。不应把旧的 Provider enabled、Route enabled 或一次 /models 发现当作 V3 路由就绪证据。

5. **缺少 V3 first-use authorization 的单次消费路径。**  
   旧代码未发现授权记录绑定 Route / Source / Credential revisions、费用确认、expires_at 和上游请求前 atomic consume 的实现。此能力不能用普通模型测试按钮或“允许未验证”布尔值替代。

### Medium

6. **SQLite 明文数据风险需要持续如实说明。**  
   Rust CredentialStore 有私有目录/文件权限、符号链接/硬链接防护；这符合 ADR-005 的用户选择，但不是加密，也不抵御同 OS 用户/本机恶意进程/离线磁盘读取/历史备份泄露。V3 需继续明确数据库及备份敏感性，不得声称是加密保险库。

7. **备份和恢复行为不完整等同于 V3。**  
   旧 Repository 设置 journal_mode = DELETE、synchronous = FULL，但 V3 要求独立的一致性备份策略、备份完整性检查、恢复前保留回滚点。当前旧代码是否有完整数据库在线备份能力，静态快照不足以确认，标记 Needs Runtime Verification；新实现按 ADR-005 建立明确策略。

8. **原子替换后父目录持久化需实机验证。**  
   旧 Rust 写入辅助函数有 sync_all，文件替换使用 fs::rename；静态代码未证明每个目标平台在 rename 后都执行父目录 fsync，也没有证明目标平台锁是跨进程物理文件锁。按 ADR-008 在 macOS 实机验证，不外推其他平台。

9. **TypeScript / Rust 两套运行实现容易出现安全语义漂移。**  
   同一 Provider / Route / Credential / Target 在两套实现中存在重复模型。V3 需明确唯一运行时主路径，并通过同一契约测试避免未来重复。

10. **常规 PR CI 未发现。**  
    当前发现手动候选发布工作流，但无常规 PR 自动检查工作流证据；对 V3 而言会增加契约和恢复逻辑回归风险。

### Info / 已有正面控制

- Gateway 默认绑定 127.0.0.1，对 Host / Origin / Fetch Metadata 有检查，使用 Bearer Token 常量时间比较。
- Reqwest 禁止自动重定向，减少上游凭据在跳转时泄露的风险。
- 请求有 Request ID、在途计数、取消信号和停止排空机制。
- Target 路径处理检查普通文件、符号链接/硬链接和规范路径；Preview/Commit 使用 baseline fingerprint。
- 文件备份和临时文件采用独占创建与受限权限；临时写入后执行文件同步，再替换。
- dev.mjs 使用独立数据目录和端口，拒绝使用正式数据目录与正式 WorkBuddy 配置目录。
- 旧 Gateway 错误响应采取固定错误文案并对已知 Secret 做过滤；V3 仍需以统一脱敏测试保证所有 DTO、事件、日志和导出路径安全。


---

## 8. Test Coverage & Verification Gaps

### 8.1 静态发现的测试资产

Git Tree 中发现 33 个 TypeScript *.test.ts 文件：
- CLI：2
- Gateway：5
- Server：11
- Web：9
- packages/core：3
- workbuddy-adapter：2
- release scripts：1

此外有 Rust 内嵌测试，包括：
- apps/desktop/src-tauri/src/core/credentials.rs：SQLite Credential 存取、权限、旧数据库拒绝、缺失 Token 不重建等。
- core/repository.rs：数据库 shape 与 restore point 基础测试。
- core/service.rs：应用失败保留旧版本、Desired Run State、Last-good 恢复和崩溃恢复。
- core/targets.rs：所有权冲突、路径保护、目标预览与写入。
- core/http.rs：鉴权、非流式/流式请求、协议错误和取消/停止行为。
- core/protocol.rs：Chat/Responses 转换、Tool Call、Usage、SSE 增量和不完整流处理。

### 8.2 未被证实的内容

本次没有执行测试。以下均为 **Unknown / Needs Runtime Verification**：
- 当前依赖锁文件是否能在干净环境完成安装、Rust 与前端 build。
- 33 个 TS 测试是否能在当前 Node / pnpm 版本通过。
- Rust cargo test 是否在 macOS Apple Silicon 上通过。
- Windows 打包/安装与文件锁/原子替换行为。
- WorkBuddy 和 CodeBuddy 的实际 Edition / Build / Config Target 行为。
- 真实客户端 SSE、Tool Call、取消、错误和用量语义。
- 真实 Provider 对 Chat Completions 的方言兼容性。
- DB / 文件备份在进程崩溃和磁盘故障下的恢复完整性。
- 当前发布签名、updater 和安装升级流程在真实环境的端到端行为。

### 8.3 测试体系缺口

- 根 scripts/test.mjs 只收集 *.test.ts；没有在该脚本中执行 cargo test。
- 没看到常规 PR CI workflow；仅看到手动 release candidate workflow。
- 测试目录和用例围绕旧 Provider / Route / Target 业务概念，迁移后必须重写断言。
- 测试数量不能替代 V3 的失败路径测试：Revocation Gate、one-time authorization、Durable Sync Journal、receipt recovery、restore conflict、SQLite backup integrity 都需要新的可复现用例。

---

## 9. Recommended Migration Slices（仅计划，不实施）

以下切片遵循冻结的 08 Roadmap；审计不创建代码、不迁移数据、不修改客户端文件。

### Slice 0 — 新根历史与工程规范

- 保留旧历史分支和只读基线标签。
- 创建 V3 orphan root / 新 main，起始内容只包括冻结设计文档、协作规范、最小工具配置和空工程骨架。
- 加入正常 PR CI：format、lint、typecheck、Rust tests、UI tests、契约检查。
- 明确唯一桌面运行路径：Tauri Host + Rust Application / Domain / Infrastructure / Gateway；Vue UI 仅通过 IPC。
- 先确定 contract source-of-truth Spike；禁止长期手工双写 Rust / TypeScript 契约。

### Slice 1 — Domain & Contracts

- 定义 Source、Credential、Provider Model、Unified Model、Model Binding、Credential Access、Route Policy、Route Candidate、Client Installation、Config Target、Client Route Assignment、Sync Journal、Backup、Receipt、Operation、Activity、Request Trace。
- 将 ADR-001 至 ADR-011 变成 Domain invariants / command contract / test vectors。
- Domain 单测不依赖 Tauri、SQLite、HTTP。

### Slice 2 — SQLite / Credential / Source / Catalog

- 新建 V3 Schema migrations 和 SQLite Repository Ports。
- 实现本机 SQLite 凭据表、事务、权限、受控读取和无 Secret DTO。
- 建立 Source 下多 Credential。
- 独立 Discovery Run、Provider Model 和 Credential Access。
- 显式 Unified Model / Model Binding；不从同名字符串猜测归一化。

### Slice 3 — Provider Driver & Gateway Vertical Slice

- 建立 Provider Driver Port 和首个 Chat Completions Driver。
- 先实现请求边界、Gateway Auth、请求限制、非流式与 SSE、Tool Call delta、取消和错误语义。
- Gateway 快照不得携带可序列化 Secret；Credential 获取与 Revocation Gate 按 ADR-004 控制。
- 完成安全和协议测试向量，再接入 UI。

### Slice 4 — Routing & Runtime Revisions

- 实现 public_model_id 精确身份、Unified Model Binding 校验、Candidate Access readiness。
- 实现 allow_unverified_once 的费用同意、修订绑定、过期、原子消费。
- 实现 Desired / Active / Last-good / Desired Run State。
- 实现 durable Revocation Journal 与 fail-closed Gate。
- 保留旧 Active 的发布失败语义。

### Slice 5 — Client Adapter & Safe Sync

- 先定义通用 Client Adapter Port 和 Capability Matrix，再分别实现 WorkBuddy / CodeBuddy。
- 每个客户端独立 Edition / Build / Config Target 测试记录。
- 将 Ownership、Preview Diff、fingerprint、锁、备份、Atomic Write、父目录 fsync、Post-write Verify、Receipt、durable Sync Journal、startup reconcile、Restore transaction 作为一个完整安全链验收。
- 不将配置写成功误报为客户端真实推理成功。

### Slice 6 — Activity / Diagnostics / UX

- 实现 Operation、Event sequence、cursor、Request Trace、隐私默认值、保留策略与诊断导出预览。
- 按 V3 02 UX 文档重建 Overview、Sources、Models、Routing、Clients、Activity、Gateway、Settings。
- 完成空库 Quick Setup、冲突、错误、加载、恢复和可访问性走查。

### Slice 7 — Import / Compatibility / Preview Release

- 旧数据 Import Adapter 先只读报告，再用户确认。
- 旧数据库和客户端文件作为用户资产保护；绝不启动即静默覆盖。
- WorkBuddy 与 CodeBuddy 分别完成真实客户端非流式、SSE、Tool Call、取消、错误/中断测试。
- 安全、迁移、备份恢复、签名安装与更新门槛通过后，才宣称 Preview / Stable。

### 9.1 新 main 建议目录（架构建议，尚未实施）

新目录不应照搬旧 apps/server + apps/gateway + packages/core 的并列运行模式。建议先使用少量清晰模块，避免一开始过度拆 Crate：

~~~text
.
├── .github/
│   └── workflows/                 # PR CI、手动 release
├── docs/
│   ├── product/                   # PRD、范围、用户任务
│   ├── architecture/              # 系统架构、领域模型、序列/状态机
│   │   └── adr/
│   ├── engineering/               # Roadmap、测试、贡献/开发规范
│   └── migration/                 # 旧代码资产审计、Import 方案
├── contracts/                     # ADR-009 选定的契约源文件
├── apps/
│   └── desktop/
│       ├── ui/                    # Vue + TypeScript + Tailwind
│       └── src-tauri/             # Tauri Host / command registration
├── crates/
│   ├── domain/                    # 纯领域实体、不变量、状态机
│   ├── application/               # Use Cases、Operation、事务编排
│   ├── ports/                     # Repository / Driver / Gateway / Adapter ports
│   ├── infrastructure/            # SQLite、文件系统、平台能力
│   └── runtime/                   # Rust Gateway 与桌面运行装配
├── tests/
│   ├── contract/
│   ├── integration/
│   └── fixtures/
└── scripts/                       # dev isolation、checks、release
~~~

这是起始结构建议而非冻结后的额外产品要求。实现阶段可以按实际依赖合并/拆分 Crate，但 Domain 不得依赖 Tauri / SQLite / HTTP；Gateway 与 Control Plane 通过明确契约交互。

---

## 10. Unknowns / Questions

以下项目不是把已确认决定重新列为待定；它们是静态快照不能验证的工程事实或 ADR 明确保留的实现选择。

| 项目 | 当前状态 | 下一步验证方式 |
|---|---|---|
| WorkBuddy Edition / Build / Config Target | Unknown / 实测待记录 | Preview 当天记录实际 Edition、构建号、配置路径与真实推理结果 |
| CodeBuddy Edition / Build / Config Target | Unknown / 实测待记录 | 独立测试，不从 WorkBuddy 或格式相似性推断 |
| macOS 文件锁 / rename / directory fsync 行为 | Needs Runtime Verification | 对目标 macOS 版本做并发、崩溃和替换恢复实验 |
| SQLite Online Backup / Restore | Needs Runtime Verification | 对实际 V3 Schema、活跃连接、备份校验和恢复后应用读取做测试 |
| 旧 SQLite 实例实际数据形态 | Unknown | 仅在用户指定隔离副本后检查；不能访问或修改用户真实数据 |
| 旧客户端配置中的用户手工字段与所有权状态 | Unknown | 用户指定副本只读解析；不凭模型 ID 自动认领 |
| TS / Rust 旧测试在当前环境的可执行性 | Unknown | 由维护环境安装依赖后单独执行；本次未运行 |
| V3 契约源文件 / 代码生成工具 | Deferred by ADR-009 | 实施前技术 Spike，必须保证单一来源或自动契约一致性测试 |
| Rust async Runtime、HTTP / SQLite crate、Schema 工具选型 | Deferred implementation details | 按 Roadmap 阶段 0 的 Spike 决定；不改变 Accepted 架构语义 |
| Windows / Linux 凭据路径、文件权限、备份和原子替换 | Deferred by ADR-005 / ADR-008 | 各平台独立验证后再声明支持 |
| Responses API、Anthropic Messages、Embeddings、Images、Audio | Deferred by ADR-006 / ADR Index | 不进入首发 Preview；未来单独 ADR 和协议测试 |
| 自动 Fallback、轮询、负载均衡、成本调度 | Deferred by ADR-002 / ADR Index | 首发 Primary-only，不提前实现 |
| 远程 Gateway、云同步、MCP / Skills / Prompt 生态 | Deferred by ADR Index | 不作为本次 V3 Preview 基线 |

---

## 11. Design Change Proposals

**本次没有提出修改已冻结 V3 目标设计的提案。**

旧实现与 V3 的差异主要说明旧业务模型需要重写，不构成改变 V3 目标领域模型的理由。尤其是：
- 旧 Provider 一对一 Credential 的限制，不应让 V3 放弃 Source 一对多 Credential。
- 旧 Route.alias 模型，不应替代 Unified Model / Model Binding / Route Policy。
- 旧 Snapshot 中包含凭据的做法，不应改变 V3 Secret 与 Revocation Gate 边界。
- 旧 TargetManager 缺少 Journal 的现状，不应降低 V3 的 Sync / Restore 恢复门槛。
- 旧 TypeScript / Rust 双实现，不应成为 V3 继续双运行时的理由。

如实施中出现外部协议、操作系统或真实客户端行为与冻结设计冲突的证据，应单独提交 Design Change Proposal / ADR Revision，列明复现步骤、影响面、替代方案和回滚策略，经产品/架构负责人批准后再修改蓝图。

---

## 审计结束声明

本报告仅基于固定 Git commit 的静态源代码、测试、配置和文档检查。未执行程序、未运行测试、未访问个人数据和客户端配置，也未实施迁移、自动修复或代码重写。完成报告后停止；后续开发必须通过独立 PR 和明确验收门槛推进。
