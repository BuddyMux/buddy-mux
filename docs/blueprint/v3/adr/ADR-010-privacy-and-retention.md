# ADR-010 — 活动诊断、隐私与保留策略

- 状态：**Accepted（默认最小化策略）**
- 决策日期：2026-12-23
- 影响文档：01、02、04、05、06、07、08

## 背景

BuddyMux 需要诊断请求路径、模型发现和配置同步，但完整 Prompt、Response、Authorization Header、用户文件内容与 Secret 可能包含高度敏感数据。日志越完整并不意味着产品越可靠。

## 决策

### 默认记录范围

默认记录最小诊断元数据：

- operation / trace ID、开始与结束时间、耗时。
- public model ID、UnifiedModel / ProviderModel ID、Route revision。
- Source ID、Credential ID（不含 Secret 或其可逆指纹）。
- 阶段、结果类别、HTTP 状态类别、稳定错误码。
- 上游明确返回的 Usage；未返回则为空，不估算。
- Gateway / Client Adapter / Config Target 的非敏感 ID 与操作结果。

默认**不记录**完整 Prompt、Response、Authorization Header、Cookie、API Key、完整客户端配置文件内容或本地 Gateway Key。

### 外部模型能力资料查询

模型能力自动补全按 ADR-012 执行，是默认开启但可由用户控制的外部数据传输：

- 只发送规范化后的上游模型标识；模型标识本身可能包含私有命名信息，UI 必须告知用户并提供全局及按 Source 禁用入口。
- 不发送 Source / Credential 标识、Provider endpoint、凭证或鉴权信息、Prompt / Response、请求日志、设备/安装实例标识或本地路径。
- 仅访问产品配置的 HTTPS 外部模型资料源；不访问任意 URL、Provider 私有 endpoint、局域网或用户配置的地址，也不跟随外部响应中的任意 URL 自动抓取。
- 查询在后台非阻塞执行，单次超时不超过 5 秒；失败不阻断模型发现，不覆盖现有资料或用户修改，缺失字段保持 unknown，后续刷新可重试。
- 外部响应仅提取白名单能力字段及必要的公开来源元数据；不记录原始响应正文或完整查询标识。用户关闭查询后不再发送新的模型标识，已缓存资料和手工覆盖继续保留。

### 客户端身份归因

只有客户端提供不可伪造且经过验证的独立身份凭证时才标记具体 Client。仅共享 Gateway Key、User-Agent 或自报 Header 不构成可信身份；无法验证时显示 `unknown`。

### 初始保留策略

- Request Trace 元数据：默认保留 30 天，用户可设为 7 / 30 / 90 天；同时设置条目上限，达到上限时先清理最旧的非安全审计记录。
- Operation / Activity 事件：默认保留 90 天；关键安全事件与配置变更事件可按更长审计期限保留，但不得包含 Secret。
- Sync Receipt 元数据：默认保留 180 天；Receipt 不含配置文件正文。
- Sync Backup：默认每个 Target 保留最近 10 个且最长 30 天；仍被 Last-good、未完成 Journal 或未完成恢复引用的备份不得清理。容量限制触发时先提示用户，不删除唯一恢复点。

上述数值是本地默认值，不向云端传输。后续 UI 可让用户调整，但不能允许将受保护恢复点设置为自动删除对象。

### 诊断导出

导出前必须展示范围和脱敏摘要。默认导出 ID、时间、状态、错误码和版本信息；路径做最小化处理；Secret、Header、Prompt / Response、文件正文永不进入默认诊断包。

首发不提供 Prompt / Response 持久化调试模式。未来若增加，必须独立 ADR、明确 opt-in、短时自动过期和单独保留策略。

## 后果与权衡

- 部分复杂故障可能需要用户主动收集额外诊断信息，但默认隐私风险显著降低。
- 保留策略必须与 Last-good / Journal / Restore 的外键引用协同，不能单纯按年龄删除文件。

## 验收

- 用测试 Secret、Prompt 和 Header 构造请求后，数据库日志、文件日志和导出包均不包含它们。
- 无可靠客户端身份时活动记录显示 unknown。
- 清理任务不会删除被 Journal 或 Last-good 引用的备份。
- 导出前 UI 能准确展示数据范围。
