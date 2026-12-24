# BuddyMux V3 — Implementation Roadmap & Acceptance Plan

> 推进策略：先建立可运行的最小端到端链路，再逐步扩展领域能力与页面。按可验收垂直切片实施，不以“大重构 PR”交付。

## 1. 实施原则

- 八份蓝图是新系统的目标基线；旧代码资产评估另行进行，不允许反向改变目标领域模型。
- 一次只实施一个可验证的模块/垂直切片。
- 每个阶段都要有架构决策、测试、演示路径和回滚策略。
- 先定义 Domain 与 Contract，再做完整 UI 页面；不能让 UI 组件反过来决定数据模型。
- 先正确处理主路径和错误边界，再加入自动化智能策略。
- 迁移旧用户数据与旧配置是单独项目，不与新功能开发混在同一提交。

## 2. 阶段总览

```mermaid
flowchart TD
  P0[0. Blueprint Freeze & ADRs]
  P1[1. Foundation & Domain Skeleton]
  P2[2. Source / Credential / Catalog]
  P3[3. Gateway Vertical Slice]
  P4[4. Routing & Runtime Snapshot]
  P5[5. Client Adapter & Safe Sync]
  P6[6. Activity / Diagnostics / UX Polish]
  P7[7. Compatibility, Migration & Release]
  P0 --> P1 --> P2 --> P3 --> P4 --> P5 --> P6 --> P7
```

## 3. 阶段 0 — Blueprint Freeze & ADRs

阶段 0 的决策基线见 [`ADR-INDEX.md`](ADR-INDEX.md) 与 [`ADR-DECISION-LOG.md`](ADR-DECISION-LOG.md)。ADR-001 至 ADR-011 定义技术预览的模块边界、模型身份、首次调用授权、运行快照、凭据存储、协议、客户端归属、文件恢复、IPC、隐私和发布范围。已确认产品决定已落实到文档并完成一致性复审；剩余实现默认值不阻塞冻结。

### 目标

确认产品范围、术语、核心数据关系、模块边界、IPC 契约和安全不变量。

### 工作项

- 审阅 ADR-001 至 ADR-011，确认 Accepted / Preview / Deferred 状态与产品假设。
- 对 ADR-005 的 SQLite 凭据事务、私有目录权限与敏感备份/恢复提示做 macOS Spike；不做 Keychain 读写 Spike。
- 对 ADR-004 的快照发布、revocation journal、启动恢复与并发锁做设计走查。
- 对 ADR-006 的 Chat Completions / SSE / Tool Call delta / Cancellation 建立协议测试向量。
- 对 ADR-008 的文件锁、同目录原子替换、fsync、崩溃协调做 macOS 实验。
- 确定 WorkBuddy 与 CodeBuddy 的候选 Edition / Build / Config Target，并建立两套独立验收记录模板；此阶段不把计划版本标记为已支持，真实客户端端到端验证在阶段 5 完成。
- 为 IPC 契约生成工具做小型技术 Spike；不得改变 ADR-009 的契约语义。

### 验收

- ADR-001 至 ADR-011 状态、范围和跨文档不变量一致。
- 已确认产品决定落实到 ADR 与契约；WorkBuddy / CodeBuddy 的候选 Edition / Build / Config Target 与独立测试方案已确定。真实兼容结论以阶段 5 的实测记录为准。
- SQLite 凭据事务/权限与备份告知、Revocation Journal、SSE / Tool Call delta、文件原子替换和崩溃协调的技术 Spike 通过。
- Local Gateway Key 与 Upstream Credential 的边界明确；含 Gateway Key 的目标备份按 ADR-008 的敏感文件策略验证，且恢复限制清晰提示。
- 首发支持清单可以逐项测试，不用“兼容大多数”表达。

## 4. 阶段 1 — Foundation & Domain Skeleton

### 目标

建立新架构骨架，不迁移旧业务逻辑。

### 工作项

- 建立 Vue UI shell、导航、设计 Token 和主题机制。
- 建立 Tauri IPC facade 与应用服务边界。
- 建立 Rust Domain / Application / Ports / Adapters 分层。
- 建立 SQLite Schema migration、Repository Ports。
- 建立 Credential Repository Port 与 SQLite 测试替身；普通查询不返回明文。
- 建立 Operation Manager、统一错误模型、事件封套。
- 建立单元测试、集成测试和日志脱敏测试脚手架。

### 验收

- Domain 测试不依赖 Tauri 和 SQLite。
- UI 通过 IPC 调用示例 Use Case。
- SQLite 凭据仓储支持事务性写入、轮换/删除和受控读取；普通 Query DTO 不返回明文，存储目录与备份敏感性有明确验收。
- DB migration 可从空库初始化并执行版本升级。

## 5. 阶段 2 — Source / Credential / Catalog

### 目标

实现多凭证独立发现和可信模型目录。

### 工作项

1. Source CRUD 与 Driver Registry。
2. Credential CRUD、Secret 保存/轮换、No Auth。
3. Connection Test Operation。
4. Discovery Run 与每 Credential 独立发现。
5. Provider Model upsert 和 Credential Access 关联。
6. Unified Model、Model Binding、显式归一化确认。
7. Credential / Access 状态和模型目录 UI。

### 验收用例

- 一个 Source 两把 Credential 分别返回不同模型，结果不互相覆盖。
- 同一 Provider Model 被两把 Key 发现时只有一个模型实例，两条 Access 关系。
- 不同 Source 的同名模型不被静默合并。
- No Auth Source 可以工作。
- `/models` 成功只标记 discovered，明确的模型调用验证成功才标记 succeeded/verified。
- 空库可通过发现或手工录入创建首个 Provider Model / Unified Model；无鉴权 Source 也可表达访问关系。
- 手工录入或 discovered-but-untested 模型只能通过显式首次真实请求授权加入 Primary 路由；普通保存/刷新不触发推理。
- 禁用 Credential 会影响相关路由 readiness；Revocation Gate 在命令返回前阻止新请求，持久化失败也保持 fail-closed。完整发现缺失、暂态失败和明确拒绝按不同规则处理。

## 6. 阶段 3 — Gateway Vertical Slice

### 目标

建立真正可工作的本地模型代理最小链路，UI 和 Gateway 分离。

### 工作项

- 启动/停止 Gateway；默认 loopback。
- 独立 Local Gateway Key 的生成、校验和轮换。
- 实现一个下游协议入口与一个上游 Driver 的基础请求骨架。
- 定义 Public Model ID 精确解析、Gateway Auth、请求体限制、超时和错误映射。
- 实现非流式调用和 SSE 流式转发、工具调用增量、客户端取消传播、上游异常/中断。
- 记录脱敏 Trace；共享 Gateway Key 不推断客户端身份。

### 验收

- 测试客户端可通过 Local Gateway Key 调用一个明确绑定的 Primary Route；最终真实客户端验收在阶段 5 完成。
- 无效 Gateway Key 被拒绝；禁用/轮换 Credential 后旧 Runtime Snapshot 不可再选择它。
- 非流式、SSE、工具调用增量、取消、超时、上游错误和连接中断均有契约测试。
- 上游 Secret 不经过 UI，不出现在日志。
- Gateway 停止后客户端获得清晰连接错误。
- Request Trace 关联 Model、Source、Credential 与 Runtime Revision；客户端身份没有独立证据时标 unknown。

## 7. 阶段 4 — Routing & Runtime Snapshot

### 目标

将路由从隐式选择变成可管理、可检查、可发布的业务能力。

### 工作项

- Route Policy / Candidate 管理与唯一 Primary-only 规则。
- Readiness Validation：Public Model ID、Unified Model Binding、Provider Model、同 Source Credential、当前证据版本、协议能力。
- 首次真实请求授权和调用结果回写。
- Desired / Active / Last-good Revision、原子 Snapshot 构建与失败保留旧版本。
- Credential disable/revoke/rotation 的运行时即时失效。
- 自动 Fallback 不在 Preview 范围；未来必须单独经过幂等性与响应提交边界评审。

### 验收

- Candidate 必须具备 Credential Access 关系。
- Credential 被停用、撤销或其身份/端点/关键协议修订变化时 Route 阻塞；单纯经过新鲜度提示阈值只显示建议重新验证，不阻断服务。
- 发布新路由时请求只看到旧或新 revision，不看到半更新。
- 不满足安全重试条件时不自动切换。

## 8. 阶段 5 — Client Adapter & Safe Sync

### 目标

把统一模型安全投影到真实客户端配置。

### 工作项

- Client Adapter interface 与能力矩阵。
- 先完成一个 Client Adapter 的最小垂直切片，再完成第二个 Adapter；WorkBuddy 与 CodeBuddy 各自锁定 Edition / Path Preset / Config Target，不共享未经验证的兼容结论。
- Installation 与 Config Target 分离；Client Route Assignment 持久化。
- 目标检测与用户确认，Adapter 定义文件所有权/托管范围和安全合并规则。
- Config Plan、Diff Preview、fingerprint、Sync Journal、backup、atomic write、post-write verification、Receipt。
- Restore 必须独立 Preview、Confirm、复核当前文件、备份现状并生成新 Receipt。
- 客户端配置中的 URL、public model ID 和 Local Gateway Key 映射。

### 验收

- 仅写入明确选择且持久化分配的目标。
- 预览后文件变化、归属冲突或未知字段无法安全保留时 Apply 失败。
- 备份失败禁止写入；Journal 在文件替换前持久化。
- 文件替换成功、Receipt 落库前模拟进程中断；重启后能比较 before/after 指纹并协调，第三种指纹进入 needs_reconciliation。
- Restore 预览后文件变化时拒绝；恢复产生新 Journal / Receipt。
- WorkBuddy 与 CodeBuddy 各至少一个明确 Edition / Build / Config Target 在目标平台完成真实推理；Receipt 不把文件写入等同于客户端运行验证。

## 9. 阶段 6 — Activity / Diagnostics / UX Polish

### 目标

把核心链路变成用户可理解、可排查、可维护的产品体验。

### 工作项

- Overview 汇总状态与 Needs Attention。
- Activity 列表、Request Trace 详情。
- Operation 中心、取消和失败重试。
- 诊断导出与脱敏预览。
- 键盘导航、空态、加载态、错误态、窄窗口和主题适配。
- 5 项核心用户任务走查，包含空库 Quick Setup（来源→模型→路由→客户端）和高级管理入口。
- Operation 分页、稳定排序、取消边界、事件乱序与页面切换后的最终状态查询。

### 验收

- 用户能追踪一次请求从 Gateway 到 Credential 的执行过程。
- 活动默认不含完整 Prompt/Response。
- 所有状态有文字，不依赖颜色。
- UI 展示与后端真实状态一致，不存在静态伪数据。

## 10. 阶段 7 — Compatibility, Migration & Release

### 目标

评估并有选择地吸收旧资产，安全迁移用户数据，准备稳定发布。

### 工作项

- 执行单独的旧代码资产评估：Adopt / Wrap / Rewrite / Drop。
- 对可复用的 Provider/Client 知识建立 Adapter 契约测试。
- 编写旧数据 Import Adapter，先只读报告再用户确认导入。
- 检查旧客户端配置差异，不自动覆盖用户文件。
- 升级、回滚、卸载、日志与备份恢复测试。
- 发布兼容矩阵与已验证功能清单。

### 验收

- 旧数据导入有预览、映射报告和冲突处理。
- 新系统不依赖旧表/旧领域对象长期运行。
- 每个复用模块有质量证据与责任边界。
- 发布文档明确已实现、已验证、未验证和计划支持的区别。

## 11. 工作拆分建议

每个阶段按以下工单切分：

1. Domain model / invariant。
2. Application Use Case。
3. Port / Adapter。
4. Persistence / migration。
5. IPC contract。
6. UI interaction。
7. Automated tests。
8. Security / failure-path review。
9. Documentation / demo scenario。

不要创建“把 V3 全部做出来”的单一大任务。

## 12. 测试金字塔

- **Domain Unit Tests**：状态转换、模型归一化、Route readiness、Credential Access 约束。
- **Adapter Contract Tests**：Provider Driver、Client Adapter、协议编码与错误映射。
- **Application Integration Tests**：用例 + SQLite + Fake Credential Repository / Fake File System。
- **Gateway E2E Tests**：本地 HTTP 调用、鉴权、路由、非流式/流式、超时和 Trace。
- **Client Sync E2E Tests**：临时目录、Diff、文件变化冲突、备份、原子写入、恢复。
- **Security Tests**：Secret 经普通 DTO / 日志 / 诊断导出泄露、SQLite 文件权限、SSRF、路径穿越、无效鉴权、并发覆盖。
- **UX Acceptance**：按第二份文档的五项任务走查。

## 13. 发布门槛

- P0 测试全部通过；高危安全缺陷清零。
- 数据库迁移、配置写入和 Secret 操作有恢复路径。
- V3 Preview 的平台 + Provider Driver + Client Adapter + Edition/版本支持矩阵可复现；真实客户端推理通过。
- 预览版与正式替代版本分开判定；正式替代另行审查用户资产迁移、签名安装、更新和回滚。
- 所有“已支持”声明有自动化或人工验证证据。
- 诊断和日志经过脱敏测试。
- 用户可以导出不含 Secret 的诊断信息。

## 14. 关键风险与应对

| 风险 | 应对 |
|---|---|
| 领域模型过早复杂化 | MVP 先实现 Primary-only、显式模型绑定 |
| Provider API 方言差异 | Driver 能力声明 + Adapter 契约测试 |
| 模型列表不代表实际调用能力 | 区分发现、调用验证和明确首次真实请求授权 |
| 凭证轮换后旧任务迟到 | 捕获 Source / Credential revision，提交前比较版本 |
| 写入替换后回执缺失 | 持久化 Sync Journal，启动时按指纹协调，不盲目重试 |
| 客户端文件含用户自有条目 | Adapter 声明托管边界；归属不明即阻止写入 |
| Fallback 误重试流式/非幂等请求 | 分阶段实现并明确提交响应边界 |
| 客户端路径识别不确定 | Adapter 与 Path Preset 分离，冲突由用户选择 |
| 配置覆盖用户手工修改 | fingerprint、Diff、Backup、Atomic Write |
| UI 领先于后端 | 页面操作全部绑定真实 Use Case；无数据时显示空态 |
| 旧代码拖累新模型 | 先冻结蓝图，再独立资产审计；适配/重写有证据 |

## 15. 里程碑定义

- **M1 — Domain Ready**：Source / Credential / Catalog 关系正确。
- **M2 — Gateway Ready**：一条真实模型请求端到端成功。
- **M3 — Routing Ready**：候选凭证与模型访问约束生效。
- **M4 — Client Sync Ready**：至少一个真实客户端配置安全写入并可恢复，证明 Sync 事务链路成立；这不代表 Preview 客户端覆盖已完成。
- **M5 — V3 Preview**：概览、模型、路由、客户端和 Activity 使用真实数据完成核心体验；WorkBuddy 与 CodeBuddy 两个独立 Config Target 均完成各自真实客户端验收。
- **M6 — Stable Candidate**：迁移、兼容、安全、恢复与发布门槛通过。


## 16. Review Revision 1.1 — 首发 Preview 门槛

### 16.1 推荐 Preview Scope（由 ADR-011 锁定，具体构建号待实测）

- 平台：macOS Apple Silicon。
- 客户端：WorkBuddy 与 CodeBuddy 各自明确锁定 Edition / Build / Config Target；不以产品名称或单一构建代表全部版本。
- 协议：下游 Local Gateway `/v1/chat/completions`，上游 OpenAI Chat Completions Driver。
- 数据场景：一个 Source、两把独立 Credential；分别发现/访问不同模型，证明凭证隔离。
- 路由：单一 Primary；无透明自动 Fallback。
- 客户端：WorkBuddy 与 CodeBuddy 各一个 Config Target（两个独立 Target），分别持久化 Assignment 并执行安全 Preview / Apply / Restore。
- 验收：WorkBuddy 与 CodeBuddy 各自完成真实端到端调用；每个客户端分别覆盖非流式、SSE、工具调用增量、取消、错误/中断、用量字段和运行追踪。

此范围是首个技术预览，不是 V3 最终产品范围。正式替代版本必须单独定义支持矩阵、旧用户数据和配置导入、客户端兼容、签名安装、应用内更新与回滚。不能因预览版范围窄而默默删除现有用户依赖；也不能因旧版曾声称支持某功能就未经复测地承诺 V3 兼容。

### 16.2 空库快速接入验收

用户只需完成四步：来源/凭证、模型发现或手工录入、Unified Model/Primary 路由、客户端目标分配与安全同步。整个流程需在空数据库开始，无预置模型/路由依赖；每步可保存草稿。普通保存、页面刷新和启动服务不触发付费推理请求。

### 16.3 Review P1 验收补充

- Source / Credential 详情、归档、禁用/删除影响预览和目标分配读写有完整 Query / Command。
- Capability Evidence 有 provenance，不同 Credential 声明不互相覆盖。
- Operation 列表分页稳定；事件乱序不覆盖新状态；页面切换后可获取最终结果。
- Activity 在无法可靠识别客户端时标 `unknown`。
- 安全红线文本明确为“出现任一项则禁止发布”。
