# ADR-009 — IPC 契约、长任务与事件一致性

- 状态：**Accepted（契约原则）；工具选型 Deferred**
- 决策日期：2026-12-23
- 影响文档：03、05、06、08

## 背景

桌面 UI 会发起连接测试、模型发现、客户端扫描、配置同步和恢复等异步操作。页面可能切换、事件可能迟到或乱序，简单地把事件当作最终状态来源会导致界面回退或显示错误。

## 决策

### Command / Query 分离

- Query 只读，不包含 Secret，不隐式触发网络请求或文件写入。
- Command 表示明确用户意图；危险操作采用 Preview / Confirm / Apply 分步契约。
- 所有可变业务实体支持 `expected_revision`；并发冲突返回稳定 `REVISION_CONFLICT`，UI 重新读取后再让用户决定。
- 对可能重复提交的危险 Command 使用 idempotency key / operation ID，重复调用不得重复写文件或重复消费一次性授权。

### 长任务

长任务返回 `operation_id`，由统一 Operation Service 管理状态：queued / running / cancelling / succeeded / failed / cancelled / needs_reconciliation。Operation 可查询、分页和协作式取消。

页面切换不终止任务；页面重新进入时通过 Query 获取当前最终状态。取消不能承诺撤销已经发送给上游或已经完成的文件替换。

### 事件顺序

事件是 UI 更新提示，不替代 Query 的最终事实。每个事件携带 `event_id`、`operation_id`（如适用）、`subject_revision`、单调 `sequence` 和时间戳。UI 只接受不旧于当前 subject revision / operation sequence 的更新；出现序号缺口或不一致时重新 Query。

### 契约源

逻辑契约保存在独立 `contracts/` 定义中，Rust 与 TypeScript 的 DTO 从同一契约生成或通过自动化契约测试验证。具体 schema/代码生成工具在实现前通过技术 Spike 决定，不在 ADR 中绑定某个 crate。

### 技术 Spike 记录（2026-12-24）

PR #6 的 ADR-009 Spike 已对一个代表性 IPC 事件契约完成 GitHub Actions 验证。实验材料位于 `contracts/spikes/adr-009/`，对应的工作流 #9 全部通过：

- **Canonical source**：JSON Schema Draft-07。
- **Rust DTO 生成候选**：Typify 0.11.0，使用 `json-serde` 处理可选字段的缺省语义。
- **TypeScript 声明生成候选**：json-schema-to-typescript 16.0.0。
- **运行时 Schema 校验候选**：Rust `jsonschema` 0.64.1；TypeScript Ajv 8.20.0 + ajv-formats 3.0.1。
- **已验证用例**：必填/可选字段、字符串枚举、`oneOf` tagged union、嵌套 `$ref`、typed/arbitrary JSON maps、关闭额外字段、对象/null 分支、缺省/null 区分、DateTime 与数值约束；TypeScript 输出重复生成一致。
- **关键约束**：可选且可空字段必须使用命名 `$ref` 指向含显式 null 分支的 `oneOf` 定义。实验中的内联 `type: [object, null]` 和内联 `oneOf` 在 Rust 序列化往返中丢失了显式 null。
- **运行时验证不可省略**：Typify 生成的 Rust DTO 接受了超出 Schema 数值上界的值；独立 Rust Schema Validator 对该值及非法 DateTime 作出了拒绝。

这证明候选工具链在已测试子集内可行，但**不等于正式生产选型已接受**。进入实际契约实施前仍须完成：

1. 将冻结文档 05 中所有 Command / Query / DTO / Error / Event 逐项映射到 Schema，不能只用 Spike fixture 代替完整契约库存。
2. 定义受支持的 JSON Schema 子集；未知或不能安全生成的构造在 CI 中失败，不得静默降级。
3. 为未知字段、动态 JSON、字段重命名、错误信封、Patch 三态字段补齐契约级覆盖。
4. 决定生产代码生成物策略、锁文件与版本更新策略，并验证 Rust Validator 的构建体积及运行时成本。
5. 生成的 Rust / TypeScript 文件必须可重复生成，并由 CI 检查工作树无意外 diff。

**当前状态仍为工具选型 Deferred。** 完成上述实际契约覆盖与工程化门槛后，另行提交 ADR 变更；不得仅凭一个通过的代表性 Spike 把工具升级为 Accepted。

### 错误

所有跨 IPC 错误采用稳定机器码、可安全展示的文案、可重试标记、subject、correlation ID。不得向 UI 透出 Rust Debug、完整 HTTP Header、Secret 或未脱敏系统路径。

## 后果与权衡

- 需要为 Operation 与事件增加持久化/查询模型。
- 事件最终一致，UI 必须具备重新查询和迟到事件保护。
- 工具选型延后，但契约行为先锁定。

## 验收

- 切换页面后仍可查询正在运行和已结束 Operation。
- 同一操作的迟到事件不会覆盖较新状态。
- 重复提交 Apply 不会产生双重文件写入。
- Revision 冲突不会默默覆盖新数据。
- 所有错误和事件都通过 Secret 脱敏测试。
