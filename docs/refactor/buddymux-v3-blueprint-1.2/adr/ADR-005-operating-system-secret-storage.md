# ADR-005 — 操作系统安全凭据存储

- 状态：**Accepted（技术预览平台范围内）**
- 决策日期：2026-12-23
- 影响文档：03、04、05、07、08

## 背景

上游 API Key 和本地 Gateway Key 都是可复用凭据。将其明文放入 SQLite、日志、前端状态或普通导出包不可接受。系统凭据存储与 SQLite 之间不存在通用的跨系统原子事务，因此需要定义补偿流程。

## 决策

### 技术预览

首个技术预览限定 macOS Apple Silicon，使用 macOS Keychain 作为 Secret Store 实现。Rust 应用通过 `SecretStore` Port 访问；具体 crate/API 在实施阶段选择，但不得改变以下语义：

- Secret 以稳定 `credential_id + secret_version` 标识；SQLite 只存引用和非敏感元数据。
- Secret 只在需要发送请求时由 Rust Host 读取，不返回给 Vue，不进入普通 IPC DTO。
- Keychain 不可用、访问被拒绝或用户取消授权时 fail closed；不得静默回退到 SQLite 明文、配置文件或普通本地文件。
- 新建、轮换、删除均通过可恢复的协调流程完成，并记录不含 Secret 的孤立项/待清理项。

### 其他平台

Windows 后续使用系统凭据保护能力（Credential Manager / DPAPI 方案需独立验证）；Linux 使用 Secret Service / 桌面安全存储。每个平台在进入发行支持范围前必须有单独实现与安全验收。没有可用安全存储时，不支持保存/使用需要 Secret 的来源；No Auth 来源仍可用。

## 与 SQLite 的协调

- 创建：先写入 Keychain 临时版本，再提交数据库引用；数据库失败则删除临时 Secret，删除失败登记 orphan cleanup。
- 轮换：写入新版本 → 数据库原子切换引用/版本 → 确认后清理旧版本。切换失败保留旧版本可用，新版本作为待清理孤立项。
- 删除：先进入禁用/撤销状态并阻止新请求，再清除 Keychain 项，最后完成数据库删除；任何一步失败都保留可诊断的 pending 状态，不重新启用旧凭证。
- 恢复数据库备份时，若引用的 Keychain 项缺失，Credential 显示 `secret_missing`，不得静默生成新 Key 或改用其他 Key。
- 应用退出/启动恢复时扫描并协调 orphan / pending records。

## 历史数据迁移

历史明文凭据迁移必须是单独、可预览、需用户明确确认的迁移操作。迁移成功并验证新引用可读后才允许清除旧值；迁移失败保留原数据并明确提示。不得在普通启动过程中隐式迁移或删除旧 Secret。

## 本地 Gateway Key 与备份

Gateway Key 与上游 Credential 采用不同命名空间和生命周期。客户端配置文件可能需要包含 Gateway Key；因此客户端同步备份必须作为敏感数据加密保存，密钥由 OS Secure Store 管理。OS Secure Store 不可用时，拒绝生成含明文 Gateway Key 的备份或执行无法安全回滚的同步。

## 后果与权衡

- 安全边界清晰，但 Keychain 权限弹窗、迁移、孤立项协调和恢复增加实现工作。
- 备份解密依赖本机安全存储；用户迁移设备时必须提供明确的重新配置流程，不承诺备份可跨设备直接解密。

## 验收

- 任意普通 Query、日志、错误和导出均无法取得明文 Secret。
- 模拟 Keychain 写入成功、SQLite 提交失败，能清理或登记 orphan。
- 模拟 Keychain 不可用，应用不会静默降级明文存储。
- 恢复数据库但找不到 Secret 时明确显示 `secret_missing`。
- 本机 Gateway Key 轮换能够列出需要重新同步的 Config Target，但不自动改写客户端文件。
