# ADR-009 — IPC 契约、长任务与事件一致性

- 状态：**Accepted（契约原则）；本次修订选定生产契约工具链，随 PR 独立评审生效**
- 决策日期：2026-12-23
- 影响文档：03、05、06、08

## 背景

桌面 UI 会发起连接测试、模型发现、客户端扫描、配置同步和恢复等异步操作。页面可能切换、事件可能迟到或乱序，简单地把事件当作最终状态来源会导致界面回退或显示错误。

## 决策

### Command / Query 分离

- Query 只读，不包含 Secret，不隐式触发网络请求或文件写入。
- Command 表示明确用户意图；危险操作采用 Preview / Confirm / Apply 分步契约。
- 所有现有可变聚合的变更使用 `expected_revision`；并发冲突返回稳定 `REVISION_CONFLICT`，UI 重新读取后再让用户决定。
- `expected_revision`、`idempotency_key` 与 `operation_id` 是三个不同概念：前者防止丢失更新；idempotency key 防止超时/断连重试造成重复副作用；operation ID 标识长任务并用于查询、取消和结果关联。
- 多聚合变更必须校验每个受影响的 Revision，或使用绑定全部相关 Revision / fingerprint 的服务端 Preview/Confirmation Token。创建新聚合不要求该新对象的 Revision。
- 对可能重复提交的副作用 Command 使用 idempotency key；同 key + 同语义请求返回原结果，同 key + 不同语义请求必须拒绝。具体 key retention / storage / command matrix 不在本 ADR 中臆定。

### 长任务

长任务返回 `operation_id`，由统一 Operation Service 管理状态：queued / running / cancelling / succeeded / failed / cancelled / needs_reconciliation。Operation 可查询、分页和协作式取消。

公开 IPC OperationStatus 是独立 wire DTO，不得直接导出或序列化 Rust Domain Enum；公开状态包含 `cancelling`。页面切换不终止任务；页面重新进入时通过 Query 获取当前最终状态。`operations.cancel(operation_id)` 是幂等请求，其响应只说明请求处置（立即取消、已请求协作取消、已处于 cancelling、或已终态/不可取消），不代表最终状态，也不承诺 rollback。最终结果通过 Query / 事件获取。取消不能撤销已经发送给上游或已经完成的文件替换。

### 事件顺序

事件是 UI 更新提示，不替代 Query 的最终事实。每个事件携带唯一 `event_id`、必需的 `subject { type, id }`、正整数 `sequence`、时间戳，以及适用时的 `subject_revision` 和 `operation_id`。

- `sequence` 在每个 subject 自己的事件流内单调递增；不是全局计数器，不得跨 subject 比较，也不等同于 Domain Revision。
- `subject_revision` 仅对具有 Revision 的 subject 提供；它表达聚合状态版本，sequence 表达事件顺序，两者不可互相替代。
- `operation.updated` 的 subject 必须是 Operation。其他事件即使关联 Operation，也必须保留实际业务 subject，`operation_id` 仅作关联。
- 消费者按 `event_id` 去重，拒绝不新于已接受 sequence 的事件；出现序号缺口或 revision 冲突时重新 Query 权威快照。时间戳仅用于诊断，不用于排序。
- 对持久化 subject，sequence 分配必须跨进程重启持久化，并与状态变更及 Outbox 记录原子提交。若任一步失败，状态、sequence 和 Outbox 不得部分提交。
- 该原子性约束不自动承诺 durable replay、跨进程投递、delivery guarantee 或 retention window；这些属于独立决策。

### 契约源与事件版本

逻辑契约保存在独立 `contracts/` 定义中，Rust 与 TypeScript 的 DTO 从同一契约生成或通过自动化契约测试验证。每个契约版本定义封闭的事件判别联合及其 payload / subject 映射。未知 event type 或不支持的版本不得强转为已知 DTO；消费者应安全忽略，并在可识别受影响上下文时触发 Query 重新同步。语义破坏变更必须提升契约版本并制定迁移策略。

工具版本、支持子集、验收与采用条件见下文「生产契约工具链决策」。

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

以上记录描述 Spike 结束时仍待决定的事项。本次修订的验证对象包含实际 v1 契约。


### 生产契约工具链决策

以 `contracts/v1` 的 JSON Schema Draft-07 为 Rust 和 TypeScript 的共同输入。选用仓库内的受限生成器生成 Serde 类型与 TypeScript 声明，Ajv 8.20.0 配合 ajv-formats 3.0.1，以及 Rust jsonschema 0.64.1 分别验证原始 JSON。校验器只加载随版本登记的本地契约。配置、精确版本、传递依赖和生成快照一同评审。[子集与复现命令](../../../../contracts/toolchain/GENERATOR.md)

**理由。** 早期 Spike 的两个通用生成器需要对内联可空字段作特殊建模，且 Rust 类型本身容许违反 Schema 的数值。选择同一遍遍历输出两种语言，可以在引入新关键字时同时审查两端的字段表示。代价是项目负责维护子集策略、类型映射和跨语言用例。格式、范围和联合分支唯一性由运行时验证。所有整数限定在 JavaScript 安全整数范围（最大值 9007199254740991），递归动态 JSON 中超范围整数由 Rust 与 TypeScript 验证器共同拒绝；非整数 number 使用 IEEE-754 binary64 语义，精确十进制值须使用字符串。命令执行期间复用已编译验证器。

**验收与发布。** CI 先对照 Blueprint、mutation matrix 和逐字段 ledger，再检查本地引用、子集白名单、共享正反例、双端编译和往返，以及两个独立目录和已检入快照的字节一致性。覆盖脚本是结构性门禁，不替代字段语义审查；Schema parity 证明实现与已编写 Schema 一致，不证明 Schema 本身与 Blueprint 的每项业务语义一致。封闭对象拒绝未知字段；测试覆盖可选属性缺失、显式 null 与实际值。默认值、未批准的 Patch 字段、动态 JSON 资源上限均不得由生成器补齐。[命令与字段阻断清单](../../../engineering/IPC-DTO-CONTRACT-COMPLETENESS.md)

76 个规范命令中，只有 Operation 查询与取消已具备完整请求、响应和错误契约。两个命令的四个 DTO 及共享样例目前仅用于工具链验收。此决策交付双端验证器和生成/一致性测试工具，不表示验证器已接入桌面产品的 Tauri IPC 收发边界；产品运行时接入必须在后续集成任务中于原始输入解码前调用验证，并通过真实 IPC 序列化、错误映射及数值边界验收。3 个部分完成、71 个阻塞的命令和迁移别名不能作为生产生成入口。Blueprint 05 §18 的全量字段门槛继续约束发布；本决策不批准把验收快照接入产品或用示例替代业务 IPC 的错误映射。

**成本记录。** 在本机 Apple Silicon 上，采用同一最小 release 宿主测得启用 Rust 验证器后可执行文件由 535,120 增至 8,574,496 字节。48 个生产入口重复编译 10 轮，Rust 每轮约 1.83–2.23 ms，Ajv 约 34–58 ms。排除编译后，43 个用例各重复一万次，Rust 每轮约 49–51 ms，Ajv 约 191–209 ms。这些数据衡量进程内验证，桌面包大小及端到端 IPC 延迟须在集成验收时另测。本机生成测试约 2 秒，包含双端编译的热缓存往返约 7.5 秒；GitHub 托管 runner 的实际耗时以 PR 工作流为准。

### 错误

所有跨 IPC 错误采用稳定机器码、可安全展示的文案、可重试标记、subject、correlation ID。错误 details 按错误码使用封闭 allowlist，不得接受任意 provider payload。确需动态表达的 Capability Evidence 使用专门的受限 JSON 类型；具体数值边界需基于真实 payload 与资源预算另行确定，超限拒绝而非截断。不得向 UI 透出 Rust Debug、完整 HTTP Header、Secret、完整 Prompt/Response 或未脱敏系统路径。

### Mutation 与 Patch 语义

- `expected_revision`、`idempotency_key` 与 `operation_id` 仍是独立概念。现有 revisioned aggregate 的更新必须校验其 expected revision；多聚合变更必须绑定每个受影响的 revision，或绑定全部 revision/fingerprint 的服务端 Preview/Confirmation Token。
- Omitted、显式 `null`、显式空数组和显式空对象具有不同含义。除非命令另有声明，omitted 保留原值；null 只允许清除声明为 nullable 的字段；空数组/空对象是明确替换值而非 omission。
- Capability override patch 只改变显式列出的字段；clear 命令只移除列出的用户覆盖，不能抹掉 Provider 声明或外部基础资料。空 fields 不代表 clear all。
- 同一 idempotency key 的相同语义请求返回原结果，不同语义请求拒绝。各命令的 key scope、storage 和 retention 仍由逐命令矩阵决定，不由本 ADR 猜定。

### 规范边界

Blueprint 05 的逐命令字段、错误映射、分页 cursor 和 Gateway HTTP DTO 必须在生产 schema 生成前完成。工具选择及其适用范围以上述生产契约工具链决策为准。Outbox 的原子提交仅保证状态、序列和记录一致。

## 后果与权衡

- 需要为 Operation 与事件增加持久化/查询模型。
- 事件最终一致，UI 必须具备重新查询和迟到事件保护。
- 变更支持子集或工具版本须同时通过两端校验与生成漂移测试。

## 验收

- 切换页面后仍可查询正在运行和已结束 Operation。
- 同一操作的迟到事件不会覆盖较新状态。
- 重复提交 Apply 不会产生双重文件写入。
- Revision 冲突不会默默覆盖新数据。
- 所有错误和事件都通过 Secret 脱敏测试。
