# ADR-004 — Gateway 运行版本、快照发布与凭证撤销闸门

- 状态：**Accepted**
- 决策日期：2026-12-23
- 影响文档：03、04、05、06、07、08

## 背景

管理配置的最新保存状态不一定等于 Gateway 当前正在使用的状态。配置发布可能失败，Gateway 可能停止或崩溃，Credential 也可能在旧运行快照仍存在时被禁用或轮换。

## 决策

### 1. 四种独立状态

- `Desired Revision`：用户最近成功保存的配置版本。
- `Active Revision`：当前 Gateway 实际加载并服务请求的版本。
- `Last-good Revision`：最近一次完整验证并成功激活、可重建的运行版本。
- `Desired Run State`：用户期望 Gateway 为 running 还是 stopped。

每个 Runtime Snapshot 不可变，携带单调递增的 Revision。Gateway 通过原子快照替换切换版本；发布操作串行化，旧 Revision 不得覆盖新 Revision。

### 2. 保存、应用与恢复

- Gateway 运行中保存有效配置：先持久化 Desired，再验证并尝试发布。
- 发布成功：Active 与 Last-good 更新到新版本。
- 发布失败：Desired 保留，Active / Last-good 不变，显示“已保存但未生效”，允许用户查看原因和重试。
- Gateway 停止期间保存：只更新 Desired，不自动启动。
- 用户显式 Start：验证并尝试加载最新 Desired；失败时可选择启动 Last-good。
- 非主动停止造成应用重启/崩溃：若 Desired Run State 为 running，优先恢复 Last-good；不自动反复尝试失败的 Desired。
- 用户主动 Stop：持久化 Desired Run State = stopped；应用重启后保持停止。
- 启动/恢复 Gateway 不触发客户端配置文件写入。

### 3. Credential Revocation Gate

不可变快照不能单独决定凭证是否可用。每次上游发送前必须经过独立 Gate，检查 Credential 当前启停状态和 `credential_revision / revocation_epoch`。旧快照引用已撤销版本时必须拒绝。

撤销过程：

1. 对 Credential 获取排他变更锁，阻止新的选择/发送许可。
2. Gate 立即进入 deny 状态，并写入持久化 revocation intent（只含 ID、epoch、时间和操作 ID，不含 Secret）。
3. 持久化 Credential disabled/revoked 状态与新 revision。
4. 提交成功后清理旧快照引用，并将 intent 标记完成。
5. 若持久化在 intent 之后失败，Gate 保持 deny，状态为 `revocation_pending_reconcile`；不允许自动放行或回退到旧 Key。应用启动时先重放 revocation journal，再允许 Gateway 启动。
6. 若连 durable intent 都无法写入，只能报告“撤销未能持久化”；当前进程仍临时 deny，不能报告撤销成功，并要求用户解决存储问题后重试。

普通禁用阻止新请求，不承诺撤回已经被上游接收的请求。紧急撤销可取消本机仍在传输中的请求；已经由上游处理的请求无法保证撤回。

### 4. 请求侧检查点

Gateway 至少在选择 Credential 后、发送上游请求前各检查一次 Gate / epoch。禁止仅在请求进入时检查一次而后不再验证。

## 后果与权衡

- 用户能准确区分“保存了什么”和“实际正在运行什么”。
- 发布及撤销需要版本、锁和日志，复杂度高于直接读取数据库，但避免旧快照绕过权限变更。
- Revocation Journal 成为启动恢复的关键安全状态，必须有原子写入和完整性测试。

## 验收

- Desired B 发布失败时 Active 与 Last-good 仍是 A。
- Stop 后保存 B 不会自动启动；显式 Start 才尝试 B。
- 应用非正常退出后可恢复 Last-good，主动 Stop 后不自启。
- Credential 撤销后，旧快照不能再选择它。
- 持久化失败后 Gate 保持 deny；重启先协调 journal，不能先启动 Gateway。
