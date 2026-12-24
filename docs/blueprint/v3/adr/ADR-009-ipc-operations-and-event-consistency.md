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
