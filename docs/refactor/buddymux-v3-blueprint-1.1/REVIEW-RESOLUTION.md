# BuddyMux V3 — Blueprint Review Resolution

> 版本：Review Revision 1.1。
> 目的：记录评审意见如何转化为目标蓝图规则；不代表旧代码资产评估已开始。

## 1. 总体结论

**接受“架构方向正确，但冻结前须补齐运行时不变量”的评审结论。** 评审没有改变 Greenfield 原则；它让新领域模型、路由身份、凭证证据、配置写入恢复和首发验收更严谨。

## 2. P0-01 至 P0-08 决策表

| ID | 决策 | 采纳方式 / 我的补充判断 | 写入文档 |
|---|---|---|---|
| P0-01 对外模型身份 | **Accepted** | `public_model_id` 全局唯一、区分大小写、精确匹配；Route Policy 必须绑定 Unified Model；Candidate Provider Model 必须通过 Binding 属于该 Unified Model。显示名不等于身份。 | 01、02、04、05、06、08 |
| P0-02 访问证据与轮换 | **Accepted + refined** | 将用户启停、鉴权健康、发现事实、调用结果和证据版本拆成独立维度。每份证据绑定 Source / Credential 修订号与有效期；完整发现未返回模型只更新发现事实，不删除调用历史，按有效期重新判定。暂态失败不等于无权限；明确拒绝不因再次发现而清除。 | 01、03、04、05、06、07、08 |
| P0-03 空库首次接入 | **Accepted + product rule** | 提供创建 Unified Model、绑定已有模型、手工录入 upstream ID。discovered/manual-but-untested 模型默认不就绪；用户可明确允许首次真实请求承担验证，前置费用提示。授权绑定当前 Route / Source / Credential revisions，并在第一次上游请求前消费；暂态失败也不复用。显式管理侧测试单独主动触发。 | 01、02、04、05、06、08 |
| P0-04 保存/发布/停机/恢复 | **Accepted** | 定义 Desired / Active / Last-good revision 与用户期望运行状态。运行中保存有效配置尝试应用；失败保留旧 Active；停止状态保存不自启；异常恢复 Last-good；凭证撤销优先于旧快照；通过 Credential Revocation Gate 先阻断新请求，持久化失败仍 fail-closed。 | 03、04、05、06、07、08 |
| P0-05 客户端分配与托管归属 | **Accepted + refined** | 新增持久化 Client Route Assignment；分开 Desired / Last Applied / Observed。Adapter 要声明托管边界，归属冲突/未知字段不能安全合并即阻止写入。停止管理不等于清理文件条目。 | 02、03、04、05、06、07、08 |
| P0-06 写入后回执缺失及恢复冲突 | **Accepted** | 写入前持久化 Sync Journal；启动时按 before / intended-after / third fingerprint 协调。恢复本身是新的 Preview / Confirm / Backup / Apply / Receipt。新建文件撤销有严格指纹条件。 | 02、03、04、05、06、07、08 |
| P0-07 凭据存储变更 | **Accepted with security stance** | Greenfield 发行构建要求 OS Secure Store；不可用时 fail closed，禁止静默降级明文。保留 Secret Store Port；具体系统接口、孤立项补偿、平台行为和历史迁移做 ADR。No Auth 仍可用。 | README、03、04、05、07、08 |
| P0-08 Preview / Stable 替代门槛 | **Accepted + scoped** | 技术预览建议限定 macOS Apple Silicon + 一个锁定版本的 WorkBuddy + Chat Completions + 单 Source 双 Credential + Primary-only + 一个 Target。仍必须验收 SSE、工具增量、取消、错误中断和真实客户端推理。正式替代版本另定兼容/迁移/签名/更新门槛。 | 01、02、03、06、08 |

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

## 5. 仍需 ADR 锁定的事项

这些不是悬而未决的概念，而是实现前必须通过 ADR 形成可测试决定：

1. 目标平台 OS Secure Store 的具体实现、系统权限、失败关闭和孤立项补偿。
2. Runtime Desired / Active / Last-good 的进程生命周期、并发发布、崩溃恢复，以及 Credential Revocation Gate 的并发模型和持久化失败协调。
3. 首个 Preview 的 WorkBuddy Edition/版本、客户端配置目标和支持的上/下游协议。
4. Chat Completions 的 SSE、工具调用增量、取消和异常响应映射。
5. Config Target 的规范化身份、文件锁、原子替换和跨平台恢复策略。
6. 诊断日志、活动和 Sync Backup 的保留期限及敏感文件保护。

## 6. 冻结条件

- 01–08 不存在相互冲突的模型身份、访问证据、运行版本、客户端分配和恢复语义。
- P0-01 至 P0-08 对应的验收场景均进入 08 Roadmap。
- P1 中影响 P0 运行安全与接口一致性的项目已进入契约和验收。
- 上述 ADR 均已批准，Preview 支持范围已锁定。
- 完成本次蓝图复审后，方可运行 `LOCAL-AGENT-AUDIT-PROMPT.md` 对旧代码做只读资产评估。

**资产评估只能决定 Adopt / Wrap / Rewrite / Drop，不得自动改变本目标蓝图。** 任何建议修改目标设计的发现必须单独提交 Design Change Proposal，经批准后修改蓝图。
