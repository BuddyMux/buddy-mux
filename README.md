# BuddyMux

本地多 Provider 模型路由台。把同一个上游模型映射成不同完整 alias，让 WorkBuddy 可以区分它们：

```text
A/gpt-6.2-sol → Provider A → gpt-6.2-sol
B/gpt-6.2-sol → Provider B → gpt-6.2-sol
```

采用本地 Web + Node.js/TypeScript 管理服务 + 独立网关子进程；不依赖 OpenCode，不使用 Electron/Tauri。

## 快速开始

### 日常使用

依赖已安装且前端已构建时，在 BuddyMux 根目录运行：

```sh
pnpm start --production
```

打开终端给出的一次性登录链接，即可添加自己的 Provider（包括本机 OpenAI 兼容地址）。`pnpm start` 默认同时启动管理页和网关；`--no-gateway` 只启动管理页。保存只写 BuddyMux 的配置与凭据，不检查上游是否在线；需要时再点「获取模型列表」。启动不请求上游，也不写 WorkBuddy 配置，只有确认同步才会写入。没有前端构建产物时可运行 `pnpm start`；旧命令中的 `--real` 仍可用。

获取模型：选择 Provider →「从上游导入…」→「获取模型列表」。打开弹窗不会请求上游。端点填写 OpenAI 兼容 API 基础地址；例如 [Ollama](https://docs.ollama.com/api/introduction) 填 `http://localhost:11434/v1`，BuddyMux 会请求 `/v1/models`。不要填写完整的 `/models` 或 `/chat/completions` URL。列表不可用时仍可手填模型 ID；列表成功不代表推理可用。

仅想试用演示，请运行 `pnpm start --production --demo`；开发用 `pnpm dev`。演示数据临时保存，只允许演示上游，退出后不保留。不要把真实 API Key 填入演示。

需要让 WorkBuddy 日常使用不受源码目录继续改动影响时，在根目录运行 `pnpm release:local`。它会构建前端、编译后端，并生成带独立依赖和运行入口的本机发布目录（默认 `releases/buddymux-<本地时间>`）。生成不会切换正在运行的实例；进入新目录执行 `./start` 才会启动该版本，参数透传给 CLI。`./start --demo --port 4331 --gateway-port 4332` 可在发布包上做隔离验证。切换稳定版前仍应避开在途请求；保存与应用是不同操作。并行实例必须使用不同管理端口；管理会话 Cookie 已按端口隔离，同一个浏览器可分别登录稳定版与开发版，但启动 URL 中的一次性 token 仍只能使用一次。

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
2. 启动网关或“应用到网关”，收到子进程确认后才更新“已应用”版本。
3. 点“同步到 WorkBuddy”，文件写入成功后才更新“已同步”版本。已启用的路由即进入同步配置（启用即发布），无需单独勾选。

三者不是同一件事。启用/禁用同时控制网关可用性与是否进入 WorkBuddy（下次同步生效）；停止网关不删除模型或已写入的条目。关闭浏览器也不停止管理进程；`Ctrl+C` 会同时停止管理进程与由它启动的网关，全部进程退出后需要重新启动，无系统自启/守护。

排查一次实际推理时可在启动命令前设置 `BUDDYMUX_DIAGNOSTICS=1`（例如 `BUDDYMUX_DIAGNOSTICS=1 pnpm start`）。每条记录包含可从响应头 `x-buddymux-request-id` 关联的请求 ID、协议、上游路径、上游状态码、下游状态码、请求字段和消息/内容类型计数、工具形状、结束原因与耗时；不记录消息正文、提示词、API Key 或 Bearer。诊断写到终端，不能代替真实 WorkBuddy 界面验收。

## 安全原则

- 管理和推理端都只监听本机回环地址。
- 管理页面使用一次性登录入口、会话和 CSRF 防护；推理接口使用独立本机 Bearer。
- 真实模式上游 API Key 与自定义头值存系统凭据库；SQLite/导出只存定义及非敏感状态。
- WorkBuddy 配置只包含本机网关 token，不包含上游 API Key。该配置和备份仍含本机 token，应当作为私密文件保管。
- 凭据库不可用会失败，不降级到明文。演示内存凭据是独立开发模式，不是真实模式的兜底。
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

隔离测试、生产构建和 Node/Web TypeScript 检查已运行，结果见 [PROGRESS](docs/PROGRESS.md)。浏览器全流程、真实系统凭据、真实上游、WorkBuddy 热加载/斜杠 alias、Windows/Linux 实机均不由 mock 测试代替。Node 22 的内置 `node:sqlite` 为实验 API，运行时可能输出实验警告。

以下仅用于复现隔离测试：在 BuddyMux 根运行 `pnpm start --production --demo`，打开终端输出的一次性本机链接。要添加自己的 Provider，请用上面的日常启动命令，不带 `--demo`。

1. 选择演示 Provider A，获取列表并添加 `gpt-4o`。应看到“视觉：支持（模型默认）”与“工具：不支持（上游声明）”。
2. 打开该路由的「能力」，在「工具调用支持」旁点「设为手工」，再保存。工具仍为“不支持”，来源变为“手工”；视觉来源不变。
3. 启动网关并同步，`A/gpt-6.2-sol`、`B/gpt-6.2-sol` 两条默认启用的路由会进入临时配置。这里写的是临时文件，不验证真实 WorkBuddy 是否读取。

真实客户端验收优先用独立的系统用户或测试环境；仅设置 BuddyMux 的 `WORKBUDDY_CONFIG_DIR` 只改变它的目标路径，不证明 WorkBuddy 客户端跟着切换配置。没有可验证的隔离环境时，不建议直接将演示文件覆盖到用户配置。
