# ADR-008 — 客户端配置文件事务、写入与恢复

- 状态：**Accepted（macOS Preview 实现基线）**
- 决策日期：2026-12-23
- 影响文档：02、03、04、05、06、07、08

## 背景

文件替换与 SQLite 回执无法构成一个天然的跨资源原子事务。进程可能在备份后、替换后或回执提交前崩溃；用户也可能在 Preview 和 Apply 之间手动修改文件。

## 决策

### Target 身份与互斥

- Config Target 使用规范化绝对路径作为逻辑身份，并记录文件系统身份信息（可用时使用 volume + file ID/inode）以识别路径别名。
- Preview 和 Apply 都记录路径、文件存在性、文件指纹、目标解析路径、Adapter 版本和 Assignment revision。
- 对物理文件按规范化身份加互斥锁；首发 macOS 使用系统文件锁能力，并配合应用内锁。并发写入同一物理文件必须串行。
- 符号链接必须解析并向用户显示最终目标；目标超出可信路径范围或解析不稳定时要求手动确认，不能静默跟随未知目标。

### Apply 状态机

1. `previewed`：读取文件并计算 before fingerprint，生成语义 Diff；不写文件。
2. `confirmed`：用户确认 preview ID；preview 绑定 target、before fingerprint、generated fingerprint、adapter version、assignment revision 和过期时间。
3. `locked_and_revalidated`：获取锁并重新读取目标；任何绑定值变化均拒绝 Apply 并要求重新 Preview。
4. `journal_prepared`：在任何目标文件变更前持久化 Sync Journal，记录 before / intended-after fingerprint、预分配的 backup ID、目标、操作阶段和预期临时文件位置。
5. `backup_verified`：按“备份保护”节策略备份原文件/记录原文件不存在状态，校验备份可读后将 backup ID 与摘要写回 Journal 并持久化。
6. `temp_written`：同目录临时文件写入完成，设置受限权限，flush + fsync。
7. `replaced`：原子替换目标；然后 fsync 父目录。
8. `post_write_verified`：重新读取文件并确认 fingerprint 等于 intended-after。
9. `receipt_committed`：写入不可覆盖的 Sync Receipt，标记 file_written；再把 Journal 标记完成。

### 崩溃协调

应用启动、允许 Gateway/同步操作前扫描未完成 Journal：

- 当前指纹 == intended-after：文件已替换，补做写后校验并完成 Receipt；标记 `applied_receipt_recovered`。
- 当前指纹 == before：目标未替换，操作标记 `not_applied`，保留备份和诊断。
- 当前指纹为第三种值、文件消失/权限变化或无法读取：标记 `needs_manual_reconciliation`，禁止自动重写、禁止提示用户盲目重试。

### Restore 也是新事务

恢复必须经过 Restore Preview → Confirm → Lock & Revalidate → Backup Current State → Atomic Replace → Verify → New Receipt。若 Preview 后文件发生变化，恢复中止并要求重新预览。恢复永远不删除旧 Receipt。

### 新建文件

若 Apply 前文件不存在，before state 记录为 `absent`。只有当前文件仍与预期 BuddyMux 创建结果一致时才允许撤销创建；若用户已修改新文件，不得直接删除。

### 备份保护

含本地 Gateway Key 的客户端配置备份属于敏感文件，存放于应用私有目录并限制当前用户访问；与当前 SQLite 本机存储决定一致，首期按受限权限的本地敏感文件管理，不要求加密，也不依赖 OS Secure Store。UI 明确提示备份可能含可复用的本机 Gateway Key，权限不等于加密；备份损坏时不得执行覆盖式恢复。

## 后果与权衡

- 同步实现比“写临时文件然后 rename”复杂，但能识别未知中断结果。
- 不确定状态需要用户介入，优先保护用户配置而不是自动猜测。
- 初始平台的文件锁、目录 fsync 和原子替换语义按 macOS 实机验证；其他系统需独立验收。

## 验收

- Preview 后用户修改目标文件，Apply 被拒绝。
- 模拟替换后、Receipt 前崩溃，重启后根据指纹正确协调。
- 第三指纹状态不会自动覆盖。
- Restore Preview 后用户再修改文件，Restore 被拒绝。
- 新建文件被用户修改后，撤销创建不会删除用户内容。
