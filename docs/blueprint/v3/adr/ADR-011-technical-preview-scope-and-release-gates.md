# ADR-011 — 技术预览范围与正式替代版本门槛

- 状态：**Accepted（技术预览建议范围）；具体客户端构建号需实测记录**
- 决策日期：2026-12-23
- 影响文档：01、02、03、06、07、08

## 背景

“技术预览可运行”与“可替代现有正式版本”是不同交付目标。预览版应验证新领域模型和端到端路径，但不能借缩小范围之名，把真实客户端兼容、流式语义或安全恢复延期到不可见的未来。

## 决策

### 技术预览首个垂直切片

- 平台：macOS Apple Silicon；准确 macOS 版本、签名方式和构建信息在测试记录中锁定。
- 客户端：WorkBuddy 与 CodeBuddy 均纳入首轮兼容验证；各自选择明确的 Edition / 构建版本 / Config Target 并独立记录证据。不能用产品名称或格式相似性代替具体版本验证。
- 协议：下游与首个上游 Driver 均采用 OpenAI Chat Completions 兼容路径。
- 来源：一个 Source、两把独立 Credential；另行覆盖 No Auth 的自动化测试。
- 模型：至少两个 Provider Model，验证一对多 Credential Access 与显式 Unified Model Binding。
- 路由：Primary-only；不做自动 Fallback、负载均衡或成本调度。
- 客户端配置：一个 Config Target，必须支持 Preview、Confirm、Backup、Atomic Write、Receipt、Restore 和崩溃协调。
- Gateway：默认 loopback，独立 Local Gateway Key。
- 观测：最小 Request Trace，不记录完整 Prompt / Response。

### 必须通过的端到端验收

1. 从空数据库完成 Source、Credential、模型发现/手工模型、Unified Model、Route 的创建。
2. 两把 Credential 的发现与访问证据隔离。
3. 从真实 WorkBuddy 与 CodeBuddy 客户端分别发起非流式请求并成功。
4. 两种真实客户端各自的 SSE 流式请求成功。
5. Tool Call 增量完整。
6. 下游取消能传播到上游任务。
7. 上游鉴权错误、模型拒绝、限流、超时和流中断有正确归属与显示。
8. 客户端配置写入、外部修改冲突、替换后崩溃、回执缺失和 Restore 冲突均完成测试。
9. Credential 撤销后旧快照无法再发起新上游请求。
10. Provider Credential 与 Local Gateway Key 按 ADR-005 存入本机 SQLite；普通 DTO、日志、事件和诊断导出无明文，数据库/备份敏感性与恢复限制明确披露。

### 正式替代版本额外门槛

正式替代旧版本前，必须建立逐项兼容矩阵，至少包含 WorkBuddy、CodeBuddy 国内版，以及被产品明确承诺的其他 Edition / 版本；验证各自路径、配置格式、模型能力投影、刷新行为、真实推理、桌面启动/退出/后台行为、备份迁移、签名安装和应用更新。

预览版数据迁移到正式替代版前必须有迁移预览、备份、冲突报告和恢复路径。不得在首次启动时静默覆盖旧数据或客户端配置。

## 后果与权衡

- 首个预览切片足够窄，能集中验证最关键领域不变量。
- 预览不等于功能完整或正式兼容；UI 中必须清楚标记支持等级。
- WorkBuddy 与 CodeBuddy 的具体 Edition / Build / Config Target 分别在实机测试当天记录，避免文档写入很快过期的虚假固定版本。

## 验收

- 发布说明准确列出测试平台、客户端 Edition / Build、协议端点与已验证能力。
- 不以 Mock 测试替代真实客户端推理。
- 正式替代版本没有兼容矩阵、迁移验证、签名安装和更新验收，不得发布。
