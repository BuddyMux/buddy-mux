# BuddyMux

**面向个人开发者的本机 AI 模型路由桌面应用。** 将多个 OpenAI 兼容上游接入本机网关，并用完整 alias 区分路由；通过显式预览和确认，把选定模型配置写入 WorkBuddy 或 CodeBuddy 国内版。

```text
workbuddy/gpt-6.2-sol  ──▶  Provider A  ──▶  upstream-model-a
backup/gpt-6.2-sol     ──▶  Provider B  ──▶  upstream-model-b
```

BuddyMux 目前面向个人开发者，采用 Tauri + Rust 桌面架构。管理界面经 Tauri IPC 调用本机内核；推理网关仅监听回环地址，不提供远程团队服务。首个公开安装包计划通过 GitHub Releases 提供，发布准备与产品路线见[路线图](docs/ROADMAP.md)。

## 适合谁

- 想在不同本机工具中使用多个 OpenAI 兼容 Provider 的个人开发者。
- 需要把模型映射为不同完整 alias，并分别管理各工具接入目标及其模型分配的人。

BuddyMux 支持添加多个工具接入目标；目前内置的配置适配类型为 WorkBuddy 和 CodeBuddy 国内版。

BuddyMux 不是通用云端 AI 网关；不提供 Anthropic Messages 入口、团队账号、远程访问、自动故障切换或模型计费服务。

## 主要能力

- 管理 Provider、凭据与模型路由；模型可从上游列表导入，也可手动填写。
- 以完整 alias 精确路由，例如 `provider-code/model-code`；不同 Provider 可映射到不同上游模型 ID。
- 下游提供 OpenAI Chat Completions；上游可选 Chat Completions 透传或 Responses 转换。
- 按字段查看与编辑模型能力，并区分上游声明、本地目录默认、手工设置和未知。能力信息不等同于真实推理兼容性测试。
- 按工具分配模型，先预览变更，再由用户确认写入；保留非 BuddyMux 条目，遇到归属冲突时拒绝覆盖。

### 协议与兼容边界

下游接口为 OpenAI Chat Completions。上游 `chat` 模式主要透传请求与响应并改写模型 ID；`responses` 模式在网关内转换 Chat 与 Responses 请求/响应。Responses 转换不支持所有高级字段；本地能力声明或模型目录也不能证明某个上游实际支持相应功能。具体范围与验证记录见[架构说明](docs/ARCHITECTURE.md)和[实施进度](docs/PROGRESS.md)。

## 使用流程

1. 添加 Provider，填写上游 API 基础地址和凭据。地址填写基础 URL（通常以 `/v1` 结尾），不要把 `/models` 或 `/chat/completions` 拼进来。
2. 导入模型列表，或手动填写模型 ID；检查生成的完整 alias 和能力信息。
3. 保存配置。网关运行时会尝试自动应用；网关停止时，需由用户显式启动后加载当前保存配置。
4. 在「工具接入」选择 WorkBuddy 或 CodeBuddy 国内版、分配模型、预览差异，再确认写入。
5. 在对应客户端选择 BuddyMux 写入的模型 alias 发起请求。

**保存配置、网关应用、工具配置写入是不同状态。** 文件写入成功不代表客户端已经刷新；如客户端未显示更新，请按客户端自身行为重新加载或重启，并以真实推理结果确认可用。

## 本机连接信息

BuddyMux 网关默认地址为 `http://127.0.0.1:12322/v1`。客户端使用的模型名是完整 alias，例如 `provider-code/model-code`；API Key 使用 BuddyMux 本机网关 Bearer，而不是上游 Provider 的 API Key。网关 token 由本机应用管理，请勿公开或复制到日志、截图和 issue 中。端口可通过 `BUDDYMUX_GATEWAY_PORT` 配置。

## 获取应用

首个公开安装包计划通过本项目的 GitHub Releases 页面提供。发布准备与进度见[产品路线图](docs/ROADMAP.md)；下载入口将在 Release 发布后更新至此。

## 安全与数据

- 管理界面通过 Tauri IPC 工作，不启动 HTTP 管理服务；推理接口只绑定本机回环地址，并要求本机 Bearer。
- 桌面端的 `buddymux.db` 保存配置及明文上游凭据和本机网关令牌。数据库及其备份均为敏感文件，必须私下保管；不要作为诊断附件分享。
- WorkBuddy 配置和备份含本机网关令牌，同样需要保护。上游 API Key 不写入工具配置。
- 工具接入会先检查目标文件、生成预览并要求确认；冲突时不会自动接管或覆盖非自有条目。
- 不要将本机网关端口暴露到局域网或公网。回环监听和本地鉴权不构成面向不可信网络的服务端安全方案。
- 旧版本实例切换前，必须停止写入、备份完整数据目录，并先在隔离副本核验；当前版本不自动读取旧 `state.db`、独立 `credentials.db` 或旧钥匙串数据。详见[迁移验收门禁](docs/PROGRESS.md#2026-11-27--tauri-关键修复与旧兼容收口)。

## 兼容性说明

BuddyMux 面向本机个人场景。不同 Provider、模型和客户端组合的具体兼容表现，可能受上游实现及客户端版本影响；协议支持范围见[架构说明](docs/ARCHITECTURE.md)。
