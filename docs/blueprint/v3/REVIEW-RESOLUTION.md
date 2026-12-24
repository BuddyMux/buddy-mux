# BuddyMux V3 — Blueprint Review Resolution

> 版本：Review Revision 1.2.1（基于 1.2 的一致性修订）。
> 目的：记录评审意见如何转化为目标蓝图规则；不代表旧代码资产评估已开始。

## 1. 总体结论

**接受“架构方向正确，但冻结前须补齐运行时不变量”的评审结论。** 评审没有改变 Greenfield 原则；它让新领域模型、路由身份、凭证证据、配置写入恢复和首发验收更严谨。

## 2. P0-01 至 P0-08 决策表

| ID | 决策 | 采纳方式 / 我的补充判断 | 写入文档 |
|---|---|---|---|
| P0-01 对外模型身份 | **Accepted** | `public_model_id` 全局唯一、区分大小写、精确匹配；Route Policy 必须绑定 Unified Model；Candidate Provider Model 必须通过 Binding 属于该 Unified Model。显示名不等于身份。 | 01、02、04、05、06、08 |
| P0-02 访问证据与轮换 | **Accepted + refined** | 将用户启停、鉴权健康、发现事实、调用结果和证据版本拆成独立维度。记录证据时间并显示过期提示，但时间阈值不阻断路由；凭据、端点和关键协议修订变化立即使旧证据失效。完整发现未返回模型只更新发现事实，不删除调用历史。暂态失败不等于无权限；明确拒绝不因再次发现而清除。 | 01、03、04、05、06、07、08 |
| P0-03 空库首次接入 | **Accepted + product rule** | 提供创建 Unified Model、绑定已有模型、手工录入 upstream ID。discovered/manual-but-untested 模型默认不就绪；用户可明确允许首次真实请求承担验证，前置说明潜在费用与实际上游目标。授权绑定当前 Route / Source / Credential revisions，并在第一次上游请求前消费；暂态失败也不复用。显式管理侧测试单独主动触发。 | 01、02、04、05、06、08 |
| P0-04 保存/发布/停机/恢复 | **Accepted** | 定义 Desired / Active / Last-good revision 与用户期望运行状态。运行中保存有效配置尝试应用；失败保留旧 Active；停止状态保存不自启；异常恢复 Last-good；凭证撤销优先于旧快照；通过 Credential Revocation Gate 先阻断新请求，持久化失败仍 fail-closed。 | 03、04、05、06、07、08 |
| P0-05 客户端分配与托管归属 | **Accepted + refined** | 新增持久化 Client Route Assignment；分开 Desired / Last Applied / Observed。Adapter 要声明托管边界，归属冲突/未知字段不能安全合并即阻止写入。停止管理不等于清理文件条目。 | 02、03、04、05、06、07、08 |
| P0-06 写入后回执缺失及恢复冲突 | **Accepted** | 写入前持久化 Sync Journal；启动时按 before / intended-after / third fingerprint 协调。恢复本身是新的 Preview / Confirm / Backup / Apply / Receipt。新建文件撤销有严格指纹条件。 | 02、03、04、05、06、07、08 |
| P0-07 凭据存储变更 | **Accepted，按用户已确认决定修订** | 个人本机桌面端凭据存于应用私有 SQLite；不默认恢复 Keychain / OS Secure Store。明确本机数据库和备份敏感性、访问权限边界及不等于加密的事实。No Auth 仍可用。 | README、03、04、05、07、08 |
| P0-08 Preview / Stable 替代门槛 | **Accepted + scoped** | 技术预览在 macOS Apple Silicon 上同时验证 WorkBuddy 与 CodeBuddy；分别锁定实测 Edition / Build / Target。Chat Completions + 单 Source 双 Credential + Primary-only。仍必须验收 SSE、工具增量、取消、错误中断和真实客户端推理。未实测构建不宣称支持。 | 01、02、03、06、08 |

## 3. 哪些地方我坚持原思路

### 3.1 模型归一化必须显式，不做名称猜测

同名、相似名或相同字符串不是相同模型能力的充分证据。跨 Source 的 Provider Model 只产生归一化建议；由用户确认建立 Model Binding。这个原则保留并强化。

### 3.2 首期不做自动 Fallback，但不能把流式能力延期

评审建议首版 Primary-only，我赞同。自动重试/跨凭证切换会涉及幂等性、副作用、费用和响应提交边界，应该后置。

但 SSE 转发、工具调用增量、取消传播和中断处理属于基本协议可用性，不应随 Fallback 一起延期。因此 Preview 的协议验收仍包含这些内容。

### 3.3 保持模块化单体，不拆微服务

当前没有必要引入远程服务、消息队列或多进程分布式拓扑。Control Plane / Data Plane 是逻辑边界，不是首期部署拆分要求。

### 3.4 不为了审计完美化而过度收集数据

请求活动只记录可诊断的最小元数据；共享 Gateway Key 不能证明客户端身份，未知就显示 unknown。不会为了做漂亮的客户端统计而推断身份或保存完整 Prompt / Response。

## 4. P1 建议处理

| P1 项 | 决策 | 处理方式 |
|---|---|---|
| IPC 完整性 | Accepted | 补齐来源/凭证查询与影响预览、候选管理、Client Assignment、备份历史、Journal reconcile、Restore Preview/Apply。 |
| 模型能力 provenance | Accepted | Capability Evidence 按 Provider Model 记录来源和证据；Route 只投影所选候选能力，不取能力并集。 |
| 异步与查询 | Accepted | Operation cursor 分页、稳定排序、事件 sequence/revision、页面切换后查询最终结果、迟到事件保护。 |
| 活动客户端归因 | Accepted | 无独立客户端身份凭证时标为 unknown；不信任 User-Agent 或可伪造 Header。 |
| 安全验收措辞 | Accepted | 改成“出现以下任一情形，禁止发布稳定版本”。 |

## 5. ADR 前置问题的解决状态

原评审列出的六类待定问题已分别写入 ADR-004 至 ADR-011，形成了可实现、可测试的推荐决策：

1. 本机凭据存储与备份敏感性：ADR-005，沿用个人本机 SQLite 方案，不依赖 Keychain；各平台权限和备份行为须分别验证。
2. Runtime 版本、并发发布、崩溃恢复与撤销：ADR-004，明确 Desired / Active / Last-good / Run Intent 和 Revocation Journal。
3. Preview 的客户端与协议范围：ADR-011，WorkBuddy 与 CodeBuddy 均进入兼容验证，各自记录实测构建；协议采用 Chat Completions。
4. SSE、工具调用增量、取消和错误：ADR-006。
5. Config Target 身份、锁、原子替换和恢复：ADR-008，首发按 macOS 实机语义验收。
6. 日志、活动、Receipt 与备份保留：ADR-010。

这些事项不再是“等待想法”，而是已有设计决定并已完成文档一致性复审。剩余工作是由产品评审标记正式冻结，并按 ADR-011 逐项完成真实客户端实机验证。

## 6. ADR 完成情况（Revision 1.2）

本轮新增 ADR-001 至 ADR-011，覆盖模块化单体边界、模型身份和访问证据、首次调用授权、运行版本与撤销闸门、本机 SQLite 凭据存储、Chat Completions 流式语义、客户端分配与归属、配置事务恢复、IPC 事件一致性、隐私保留和技术预览发布门槛。

ADR 将评审中尚未明确的规则具体化为可测试的实现约束。已确认产品决定与非阻塞实现默认值汇总于 `ADR-DECISION-LOG.md`，并在相关 ADR 与实施验收中落实。

## 7. 冻结条件

- 01–08 不存在相互冲突的模型身份、访问证据、运行版本、客户端分配和恢复语义。
- P0-01 至 P0-08 对应的验收场景均进入 08 Roadmap。
- P1 中影响 P0 运行安全与接口一致性的项目已进入契约和验收。
- ADR-001 至 ADR-011 已形成 Accepted 初稿；`ADR-INDEX.md` 中已确认的产品决定须在一致性复审中逐项落实；剩余实现默认值不阻塞正式冻结。Preview 支持范围以 ADR-011 为准。
- 完成本次蓝图复审后，方可运行 `LOCAL-AGENT-AUDIT-PROMPT.md` 对旧代码做只读资产评估。

**资产评估只能决定 Adopt / Wrap / Rewrite / Drop，不得自动改变本目标蓝图。** 任何建议修改目标设计的发现必须单独提交 Design Change Proposal，经批准后修改蓝图。


## 8. Review Revision 1.2.1 — 一致性修订

本次修订基于 commit `e0995581bc7d07294c57e4d93c5e1c561dce7e3b`，不改变产品已确认的决策：

- 首次调用策略统一使用 `allow_unverified_once`；移除 PRD 中孤立的 `allow_unverified_first_call` 命名。
- `routing.authorizeFirstUse` 显式接收 `feeConsent.confirmed` 与 `noticeVersion`，与管理侧模型测试的费用确认契约一致。
- 访问证据的时间阈值只产生 `revalidation_suggested`；只有依赖修订变化才产生 `invalidated_by_revision`。时间经过不阻断路由。
- Preview 对 WorkBuddy 与 CodeBuddy 使用两个独立 Config Target，分别验证、分别记录，不用一个目标的结果推断另一个目标。
- ADR-005 文件名改为 `ADR-005-local-sqlite-credential-storage.md`，与其已接受的 SQLite 决策一致。
- 补充 WAL 模式下的数据库一致性备份、恢复完整性检查，以及历史备份可能保留已轮换/删除凭据的提示。

本次仅修改文档；不代表源码实现、实机客户端兼容或备份恢复测试已经完成。
