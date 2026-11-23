# BuddyMux

本地多 Provider 模型路由台。把同一个上游模型映射成不同完整 alias，让 WorkBuddy 可以区分它们：

```text
A/gpt-6.2-sol → Provider A → gpt-6.2-sol
B/gpt-6.2-sol → Provider B → gpt-6.2-sol
```

采用本地 Web + Node.js/TypeScript 管理服务 + 独立网关子进程；
桌面 APP 用 Electron 壳（自带 Node 运行时）拉起服务，见下方「桌面 APP」与 [ARCHITECTURE ADR-011](docs/ARCHITECTURE.md)；Tauri 未采用。

## 快速开始

### 日常使用

依赖已安装且前端已构建时，在 BuddyMux 根目录运行：

```sh
pnpm start --production
```

打开终端给出的一次性登录链接，即可添加自己的 Provider（包括本机 OpenAI 兼容地址）。`pnpm start` 默认同时启动管理页和网关；`--no-gateway` 只启动管理页。保存只写 BuddyMux 的配置与凭据，不检查上游是否在线；需要时再点「获取模型列表」。启动不请求上游，也不写 WorkBuddy 配置，只有确认同步才会写入。没有前端构建产物时可运行 `pnpm start`；旧命令中的 `--real` 仍可用。

获取模型：选择 Provider →「从上游导入…」→「获取模型列表」。打开弹窗不会请求上游。端点填写 OpenAI 兼容 API 基础地址；例如 [Ollama](https://docs.ollama.com/api/introduction) 填 `http://localhost:11434/v1`，BuddyMux 会请求 `/v1/models`。不要填写完整的 `/models` 或 `/chat/completions` URL。列表不可用时仍可手填模型 ID；列表成功不代表推理可用。

仅想试用演示，请运行 `pnpm start --production --demo`；开发用 `pnpm dev`。演示数据临时保存，只允许演示上游，退出后不保留。不要把真实 API Key 填入演示。

需要让 WorkBuddy 日常使用不受源码目录继续改动影响时，在根目录运行 `pnpm release:local`。脚本在独立暂存目录构建前后端、组装包内依赖并校验，再以 `releases/buddymux-<本地时间>-<后缀>` 发布；不会覆盖旧版本或改动源码的 `build/`、`apps/web/dist/`。进入新目录执行 `./start` 才会启动，参数透传给 CLI。旧产物不随脚本更新，须重新生成。发布包使用本机 Node 和当前平台已有的原生依赖，不是跨平台安装包。

- 稳定版使用 `./start`（默认管理端口 `12321`、网关端口 `12322`）；并行开发使用源码目录的 `pnpm dev`（默认演示模式，端口 `12341`、`12342`）。发布包可另外用 `./start --demo --port 12341 --gateway-port 12342` 隔离试跑。管理会话 Cookie 按管理端口隔离，一次性登录链接仍需分别打开。
- 同一真实数据目录只允许一个支持目录锁的实例；旧产物不持锁，切换时仍须先停旧实例，不要只改端口再开一个真实实例。锁由 SQLite 持有，进程退出会释放；不要删除 `instance-lock.db`。
- 生成发布包不会切换或重启日用进程。切换时先等在途请求完成。`./start` 始终管理服务与网关一起启动：有恢复点时按「最后一次成功应用的配置」恢复；首次使用、旧库升级或恢复点损坏时用当前保存配置直接启动，成功即建立恢复点。保存即应用，「同步到工具」是唯一需要单独确认的动作。

### 后台托管（macOS launchd，需在本机发布包内执行）

```sh
cd releases/buddymux-<版本>
./start                    # 或直接 node build/apps/cli/src/index.js
node build/apps/cli/src/index.js service install [--autostart] [--port 12321 --gateway-port 12322]
```

- `service install` 安装 LaunchAgent（默认不登录自启；`--autostart` 显式开启）。崩溃（非零退出）由 launchd 节流重拉；`service quit` 干净退出且**不会**被当成崩溃重启，也不改动自启偏好。
- `service start` 启动、`service quit` 退出、`service status` 查看状态与当前一次性登录链接、`service uninstall` 移除。托管服务与前台实例共用真实数据目录，由目录锁互斥——先停前台实例再启动托管服务。
- 网关子进程意外退出时，管理服务按最后一次成功应用的配置自动恢复，最多 3 次（退避递增）；主动停止的网关在服务重启或自启后保持停止，直到显式启动。语义见 [ARCHITECTURE ADR-009](docs/ARCHITECTURE.md)。

### 桌面 APP（Electron，窗口+托盘；服务由 APP 拉起）

```sh
pnpm install        # 由用户执行；electron 依赖二进制下载已在 pnpm-workspace.yaml allowBuilds 声明
pnpm desktop        # 启动桌面 APP：主进程拉起管理服务+网关，窗口加载管理台
```

桌面 APP 用 Electron 自带的 Node 运行时在启动时拉起管理服务和网关，无需 launchd，也无需机器预装 Node（ADR-011）。关闭窗口只隐藏到托盘，**服务和网关都不停止**；任何停止都来自用户显式操作：管理页的网关启停，或托盘的「启动网关 / 停止网关」；托盘「退出 BuddyMux」= 停网关 + 停管理服务 + 退出 APP，不改登录自启偏好。托盘与 Web 管理页读写同一个管理服务，看到的是同一份网关状态。第一次打开即生成一次性登录链接，令牌在服务存活期内可重复交换（壳重启/服务重启/会话失效均自愈）。

桌面 APP 当前仍是开发形态：`@buddymux/server` 以 workspace 依赖由 Electron 运行时配 `tsx` loader 加载；签名/公证与打包分发另行设计。它不进本机 CLI 服务发布包。launchd `service` 命令仅保留给既有本机发布包用户，不再是分发路径。

端口规划（统一 5 位，`123` 专属段；倒数第二位定用途、个位定角色）：生产 `12321`/`12322`、桌面开发 `12331`/`12332`、演示 `12341`/`12342`、测试 `12351`/`12352`。桌面 APP 可由 `BUDDYMUX_MANAGEMENT_PORT`/`BUDDYMUX_GATEWAY_PORT` 环境变量覆盖，与应用内其它实例隔离。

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

三者不是同一件事。启用/禁用同时控制网关可用性与是否进入 WorkBuddy（下次同步生效）；停止网关不删除模型或已写入的条目。关闭浏览器也不停止管理进程；`Ctrl+C` 会同时停止管理进程与由它启动的网关，全部进程退出后需要重新启动。需要脱离终端常驻时，用发布包内的 `buddymux service` 托管到 launchd（见上节）。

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
