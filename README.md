# BuddyMux

本地多 Provider 模型路由台。把同一个上游模型映射成不同完整 alias，让 WorkBuddy 可以区分它们：

```text
A/gpt-6.2-sol → Provider A → gpt-6.2-sol
B/gpt-6.2-sol → Provider B → gpt-6.2-sol
```

> 当前桌面版使用 Tauri + Rust。系统 WebView 通过 IPC 调用管理内核，不启动 HTTP 管理服务，也不需要一次性登录链接。仅推理网关监听本机回环地址。架构见 [ADR-013](docs/ARCHITECTURE.md#adr-013纯-rust--tauri-全量重写取代-adr-010011012)。

## 快速开始

日常使用打开 `BuddyMux.app`。关闭窗口只隐藏到托盘，不停止网关；从托盘选择「退出 BuddyMux」才退出应用。若主动停止网关，重新打开应用也不会擅自拉起。网关默认端口为 `12322`，可用 `BUDDYMUX_GATEWAY_PORT` 覆盖。

从源码运行或构建时，先由用户安装项目依赖、Rust 工具链和 Tauri 系统依赖，再从工程根执行：

```sh
pnpm dev            # 隔离开发启动：独立数据、工具配置、端口和应用标识
pnpm start          # 非隔离源码启动：默认使用正式数据，仍为 Tauri 开发模式
pnpm build          # 唯一根构建入口；macOS 目标为 .app 和 .dmg
pnpm doctor         # 只报告环境与建议路径
```

`dev` 默认使用 `.data/tauri-dev` 数据目录、`.data/tauri-dev/workbuddy/models.json` 工具配置目标、端口 `12323` 和应用标识 `com.buddymux.desktop.dev`；通过现有桌面隔离脚本执行。该脚本依次读取 `apps/desktop/.env`、`.env.dev`、`.env.local`（后者覆盖前者），隔离定位参数不继承 shell 中的同名值，拒绝环境文件指定正式数据目录、正式 WorkBuddy 目录或端口 `12322`。隔离配置只改变 BuddyMux 的写入目标，不保证真实 WorkBuddy 客户端读取它。

`start` 不加载上述开发隔离配置，继承当前进程环境；默认定位正式数据与端口 `12322`，会影响日常实例。它不是启动已打包的 APP，日常使用仍直接打开 `BuddyMux.app`。

`build` 统一调用 `tauri build --ci` 并在 Cargo 参数段默认加入 `--locked`，不允许构建改写依赖锁定结果；默认不强制离线，复用缓存，但必要时可联网获取锁定依赖或索引。离线构建使用同一个入口：

```sh
pnpm build -- --offline
```

`--offline` 只限制 Cargo 联网，缓存不足则失败，不保证其他打包工具完全离线。`--ci` 用于非交互构建，不等于离线。桌面子包的 `build` 也委托同一脚本，不再绕过默认锁定参数。已移除 `desktop`、`desktop:build`、`build:app`、`release:local` 重复别名及空转调脚本；目前没有独立发版命令。旧 Node `start` 和 `service` 命令已停用。构建不会启动、安装或替换正在运行的应用。

若有旧实例，先停止写入并备份整个数据目录，再用隔离副本核验。当前版本不自动复制旧 `state.db`、合并 `credentials.db` 或读取旧钥匙串。详细门禁见 [PROGRESS](docs/PROGRESS.md)。

获取模型：选择 Provider →「从上游导入…」→「获取模型列表」。端点填写上游 API 基础地址，不要填写完整的 `/models` 或 `/chat/completions` URL。列表不可用时仍可手填模型 ID；列表成功不代表推理可用。

安装依赖由用户完成。聚焦测试、build/typecheck 仅限 BuddyMux 项目，不操作 Teld，不执行 Git 或部署。真实 WorkBuddy 仅限本轮明确授权的测试项，且不得改变原有内容；默认用隔离演示与临时夹具。操作范围见 [AGENTS.md](AGENTS.md)，实际测试证据见 [PROGRESS](docs/PROGRESS.md)。

### 用户安装：pnpm 依赖脚本配置

若旧副本的 `pnpm-workspace.yaml` 出现 `allowBuilds.esbuild: set this to true or false`，它是占位字符串，不是有效的脚本许可。保持不执行 esbuild 安装脚本的最小修正是由用户把该值改为未加引号的布尔值：

```yaml
allowBuilds:
  esbuild: false
```

pnpm 11 中 `false` 明确禁止依赖安装脚本，`true` 明确允许；详见 [pnpm 构建脚本设置](https://pnpm.io/settings/build)。自行审查后才决定是否允许该脚本。如果用户选择不跑安装脚本，可在 BuddyMux 根手动运行 `pnpm --dir /Users/mac/WorkBuddy/BuddyMux install --frozen-lockfile --ignore-scripts`。布尔配置只解决占位问题，不保证 esbuild 平台包可用或安装成功。代理不运行安装、不批准钩子，也不使用可能隐式安装的 pnpm 入口执行验证。

## 配置如何生效

1. 保存 Provider 与模型，SQLite 中的“已保存”版本更新。
2. 网关运行中保存时会尝试应用；只有应用成功才更新“已应用”版本。网关停止时，显式启动会加载当前保存版本。
3. 在工具接入中按目标预览并确认写入；成功后只更新该目标的回执。文件写入不等于工具已刷新。

保存、应用与同步是三个不同的状态。停止网关不删除模型或已经写入工具配置的条目。排查推理问题时可记录响应头 `x-buddymux-request-id`，不要附带凭据或推理正文。

## 安全原则

- 管理页面通过 Tauri IPC 调用，不监听 HTTP 管理端口；推理接口仅监听本机回环地址，要求本机 Bearer。
- 桌面端将上游 API Key、自定义头值和本机网关令牌保存在 `buddymux.db`，数据库及其备份包含明文凭据，须私下保管。配置导出不含这些凭据。
- WorkBuddy 配置和备份只包含本机网关令牌，不包含上游 API Key，也须私下保管。已有实例凭据缺失时明确报错，不回读旧存储。
- WorkBuddy 同步只替换当前安装 owner 的条目，保留其他条目与未知字段，冲突时拒绝覆盖。
- 文件同步带锁、备份、内容冲突检测和原子替换；外部程序不遵守锁时，最后检查到替换之间仍有极短竞态窗口。

## 首版协议范围

下游只暴露 OpenAI Chat Completions（`WorkBuddy` 唯一会调用的接口）。上游协议按 Provider 配置：

- `chat`（默认）：同协议代理，模型改写后原样透传请求与响应。
- `responses`：网关把下游 Chat 请求转成 OpenAI Responses 格式发给上游 `/responses`，再把 Responses 响应（含流式 SSE 的 `output_text` / `function_call` 增量）转回 Chat Completions 结构；下游无需改动。

协议转换覆盖文本、图片/文件输入块、工具调用、结构化输出、显式推理强度、usage 改名与流式增量；未涵盖的高级 Responses 字段（如内置工具）不会透传。不做 Anthropic 或跨厂商协议。模型发现优先采用上游有效能力声明，缺失时回落到带出处的本地精确模型目录（目前含 `gpt-4o`、`gpt-4o-mini`），两者都没有则显示未知。用户可按字段覆写。Responses 上游的真实兼容性只在隔离 mock 上验证过，尚未用本轮真实 WorkBuddy 对话完成验收。声明和默认值不代表真实兼容性已验证。

## 文档导航

- [ROADMAP](docs/ROADMAP.md)：已确认的产品路线图——后台日用、可安装分发、重启语义与阶段验收。
- [GOAL](docs/GOAL.md)：首版范围、验收与后续能力方向。
- [ARCHITECTURE](docs/ARCHITECTURE.md)：进程、主存、凭据、协议与同步决策。
- [UI](docs/UI.md)：信息架构、三态反馈、操作和视觉规范。
- [PLAN](docs/PLAN.md)：首版历史接口、文件责任和实现步骤。
- [能力识别增量实施计划](docs/plans/2026-11-20-model-capability-discovery.md)：逐字段解析、来源、兼容性和验证门禁。
- [PROGRESS](docs/PROGRESS.md)：实际进度、审查和验证结果。

## 仍需真实验收

已执行的自动化测试和构建见 [PROGRESS](docs/PROGRESS.md)。当前仍需核验同版本的 release DMG、WebView 与托盘交互、网关状态同步，以及备份后的真实实例切换。真实上游、WorkBuddy 热加载与斜杠 alias、Windows/Linux 实机均不能用 mock 测试代替。

隔离验收应同时指定 `BUDDYMUX_DATA_DIR` 和 `WORKBUDDY_CONFIG_DIR`，并使用独立的系统用户或测试环境验证真实客户端。`WORKBUDDY_CONFIG_DIR` 只改变 BuddyMux 的写入目标，不代表 WorkBuddy 客户端会读取该目录。
