# BuddyMux V3 — Security, Privacy & Reliability

> 安全目标：BuddyMux 本地管理多种高价值凭证，因此安全设计不是附属功能，而是核心产品能力。

## 1. 威胁模型

保护对象：

- 上游 Provider API Keys / Tokens。
- Local Gateway Key。
- 客户端配置文件中写入的本地接入凭证。
- 用户模型/请求活动元数据、文件路径和可能含敏感信息的诊断内容。
- 配置文件原始内容与历史备份。

主要威胁：

1. Secret 意外出现在 UI 状态、IPC 返回值、调试日志、崩溃报告或导出包。
2. 本地 Gateway 被同机其他进程或局域网未授权访问。
3. 恶意网页通过浏览器访问本机服务（DNS rebinding / CSRF 类风险）。
4. 配置同步误写错误路径、覆盖用户手工配置或丢失原始文件。
5. 多任务并发导致过期 Diff 覆盖新配置。
6. 错误自动重试造成重复请求、重复计费或请求副作用。
7. 诊断记录保留过久或记录完整 Prompt / Response。
8. Adapter 输入内容诱导路径穿越、符号链接攻击或异常配置解析。

## 2. Secret 生命周期

### 2.1 Secret 分类

- **Upstream Credential Secret**：访问外部 Provider 的密钥/令牌。
- **Local Gateway Credential**：下游 AI 客户端访问本机 Gateway 的凭证。
- **Client Config Secret Projection**：写入客户端配置文件的 Local Gateway Credential 或相关接入信息；不是上游 Secret。

三类数据的命名、存储引用、日志过滤和轮换流程必须区分。

### 2.2 存储要求

- 优先通过操作系统安全凭据存储封装 Secret Store Port。
- SQLite 仅保存 Secret Reference、指纹/掩码元信息，不保存明文。
- 禁止把 Secret 放入普通 JSON 配置、缓存快照、前端全局 Store 或 Activity payload。
- 必须定义 OS Secure Storage 不可用时的策略；不得静默退化为明文存储。可选择拒绝持久化、用户明确启用受保护降级方案，或仅支持会话级临时 Secret。

### 2.3 UI 与 IPC

- Secret 输入完成后立即清空控件状态。
- 列表只返回 masked hint / fingerprint。
- 查看/复制 Secret 必须是显式短时操作并重新验证用户意图；默认不提供反复读取历史明文的能力。
- 轮换是专用 Command，不能通过通用 `update` 暴露。
- 错误详情必须过滤 Authorization、API Key、Cookie、敏感 Query 参数。

## 3. Local Gateway 安全

### 默认网络边界

- 默认绑定 `127.0.0.1` / `::1`，不默认监听 `0.0.0.0`。
- 如用户显式开启 LAN/远程监听，必须提供清楚风险说明、独立开关和更强鉴权要求。
- 使用足够随机的 Local Gateway Key；与 Provider Credential 分开生成、存储、轮换。
- 对每个请求执行常量时间或安全库提供的凭证比较（避免手写不可靠比较）。
- 限制请求体大小、Header 大小、连接数、超时和并发。
- 限制允许的 Host / Origin 行为，防范 DNS rebinding、跨站请求和浏览器自动携带凭证等场景。
- 不因支持 CORS 就默认允许任意 Origin；对桌面 AI 客户端的跨域需求逐项验证。

### 管理端点

- 管理状态、设置和诊断端点不得默认对下游客户端暴露。
- 管理操作通过本机受控 IPC；若必须有 HTTP 管理端点，应独立端口/鉴权并默认关闭。

## 4. Provider Driver 安全

- Base URL 必须校验 Scheme；HTTPS 优先。允许 HTTP 仅用于明确的 localhost / 用户确认场景。
- 防止 SSRF：阻止非预期的 loopback、link-local、私有地址访问；对本地模型服务等场景采用显式白名单/用户确认策略。
- Redirect 默认重新校验目标，不能让带 Authorization 的请求跟随到不可信主机。
- TLS 验证默认开启，不提供静默关闭证书校验。
- 不记录完整请求 Header、Secret、Prompt 或响应体。
- Provider 返回的模型列表/错误文本是不可信数据，渲染时转义并限制大小。

## 5. 客户端配置写入安全

### 路径验证

- 路径必须规范化并验证目标父目录。
- 防止 `..` 路径穿越；检查符号链接和目标文件类型。
- 不允许写入目录、设备文件或超出用户授权范围的路径。
- 检测到多个匹配路径时必须让用户选择。
- 目标路径的自动探测只是一种建议；用户确认后记录确认信息。

### Diff / Backup / Atomic Write

1. 读取目标文件并记录 fingerprint（内容 hash + 关键元信息）。
2. 使用 Client Adapter 解析并生成变更计划。
3. 展示可理解 Diff 与风险项。
4. 用户确认后重新读取并复核 fingerprint。
5. 备份原文件并校验备份可读。
6. 在同目录写临时文件，flush/fsync（按平台能力），验证内容后原子替换。
7. 保留必要权限/文件元信息；对无法安全保留的情况停止并提示。
8. 写入后重新读取并验证结构与 fingerprint。
9. 生成不可覆盖的 Sync Receipt。

备份失败、目标变化或权限异常时，必须中止写入。若平台不支持原子替换，应使用经过验证的安全替代策略并明确记录。

## 6. 并发与一致性

- 同一个 Config Target 在任意时刻最多一个 Apply/Restore 操作。
- Preview 与 Apply 间隔期间使用乐观指纹校验。
- Route Policy 发布使用 revision；运行时按原子快照切换。
- Credential disable/delete 与 Route Policy publish 需通过事务/一致性检查避免并发窗口。
- 长任务取消必须定义“可取消边界”；文件原子替换一旦进入不可逆阶段，应报告实际完成状态，不能谎报取消成功。

## 7. 重试与 Fallback 安全

- 连接建立前/响应未提交阶段可按明确的安全规则尝试下一候选。
- 已向客户端发送流式数据后，不允许无条件切换到另一上游。
- 对非幂等或有副作用请求，必须有幂等保障才可自动重试。
- 记录每次候选尝试和最终错误类别，不记录敏感请求内容。
- 用户界面要区分“凭证失败”“模型无权限”“上游限流”“协议不兼容”“网络超时”。

## 8. 隐私与日志策略

默认保存：Trace ID、时间、请求客户端、下游模型 ID、选择的 Source/Credential ID（非 Secret）、延迟、状态码、错误类别、可验证的用量统计。

默认不保存：完整 Prompt、完整 Response、Authorization Header、API Key、Cookie、完整请求体。

诊断模式：用户显式启用、显示提示、限定保存期限、提供清除入口；任何采集范围变化必须可见。

导出诊断包：生成前展示文件清单和脱敏摘要；对路径、用户名、模型请求内容进行最小化处理；提供导出后检查报告。

## 9. 数据保留与删除

- Request Trace、Operation Event、诊断数据需有默认保留期限和最大容量。
- 用户可清除 Activity，不应因此删除 Source/Route 等配置。
- 删除 Credential 时先解除路由引用，再删除 Secret Store 项；失败时保留可恢复状态并告警。
- Backup 保留策略由用户可见设置控制，至少保留最近有效恢复点；自动清理前避免删除唯一可用备份。

## 10. 故障恢复

### Gateway 崩溃

- UI 显示进程/服务不可用，不伪造在线状态。
- Gateway 重启时加载最后一个有效 Runtime Revision；加载失败则保持停止并提示。
- 不因 Gateway 崩溃修改客户端配置文件。

### 数据库损坏/迁移失败

- 迁移前备份数据库；迁移失败时不删除原文件。
- 启动时执行必要的完整性检查。
- 提供只读诊断和恢复路径；不要自动覆盖损坏数据。

### 配置写入失败

- 备份前失败：不写入。
- 临时文件写入失败：保留原文件。
- 原子替换失败：按平台策略保留原文件或恢复备份，并报告最终指纹。
- 写入后验证失败：尝试恢复已验证备份；恢复失败则置为高优先级 Needs Attention，保留所有证据。

## 11. 安全测试清单

- Secret 不出现在日志、错误、事件、诊断包和普通 Query DTO。
- 不正确的 Local Gateway Key 被拒绝；轮换后旧 Key 失效策略明确。
- 默认端口只在 loopback 可访问。
- 非法 Origin / Host / 重定向和 SSRF 输入被阻止。
- 路径穿越、符号链接、目录目标和权限异常不会造成非预期写入。
- Preview 后修改目标文件，Apply 必须拒绝。
- Backup 失败时写入被阻止。
- 并发 Apply 被串行化或拒绝。
- 流式响应开始后不进行透明跨候选 Fallback。
- 日志保留与清理策略经过测试。

## 12. 安全验收红线

任何一项未满足都不能把版本标为稳定可用：

1. 明文上游 Secret 可从 SQLite、普通日志或诊断包中恢复。
2. 默认 Gateway 可被局域网访问。
3. 客户端配置可绕过 Preview / Confirm / Backup 写入。
4. 过期 Diff 可覆盖用户后来修改的配置。
5. 无 Credential Access 证据仍可发布可用路由。
6. 未实现的客户端/协议被 UI 宣称已验证支持。
