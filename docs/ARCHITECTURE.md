# 架构与边界

## ADR-001：本地 Web + 双进程
管理服务持有 SQLite、凭据访问、模型发现、WorkBuddy 配置写入和 Web 静态托管。网关是 `fork()` 子进程，只有收到版本化完整快照后才接受推理请求；IPC 确认后才更新 appliedVersion。浏览器关闭不退出管理服务；总开关只控制网关。管理退出时停止子进程；父进程断开时子进程自停。

源码按 pnpm workspace 分层：`apps/{web,server,gateway,cli}`，`packages/{contracts,core,workbuddy-adapter}`。脚本不依赖 POSIX shell，路径/权限/凭据封装在核心边界。

## ADR-002：SQLite 主存 + 系统凭据库
使用 Node 22.13+ 内置 `node:sqlite`，避免 SQLite 原生依赖安装时触发编译。此 API 在 Node 22 为实验状态，启动警告需如实说明。SQLite 存业务定义与 saved/applied/synced 版本；单写者为管理进程。凭据通过 `@napi-rs/keyring` 预编译绑定放系统凭据库，Linux 强制 Secret Service，禁止静默回退到不持久化的内核 keyring。演示模式使用明确标识的内存凭据，绝非真实模式降级。

Provider 凭据包 `{apiKey, headers}` 整体存系统凭据库；DB 只存 credentialRef/headerNames/hasCredentials。每次变更采用新凭据引用，DB 保存失败清理新引用，成功后再清旧引用；失败不得破坏旧业务定义。常规 state/保存回执/导出只含布尔状态与头名。仅 Provider 编辑时经受会话及同源保护、禁止缓存的 `GET /api/providers/:id/api-key` 读取 `{apiKey}`；真实值回填密码输入框，默认隐藏，小眼睛切换明文/隐藏，直接编辑保存，无替换步骤或假掩码。Key 只在当前编辑内存中保留，退出清除；不写浏览器存储/日志/诊断，不回显头值。更新省略 apiKey 表示保留，显式空字符串表示清除，非空值按长度和空白/控制字符规则校验，不假设厂商前缀。

## ADR-003：路由与能力
code 使用 `[A-Za-z0-9][A-Za-z0-9._-]*`，区分大小写；Provider code 创建后固定。alias 为 providerCode/modelCode，完整字符串唯一、精确查表，不按 `/` 再拆。modelCode 与 upstreamModelId 独立，后者允许包含 `/`。显示名可改。

能力字段为 `contextWindow`、`maxOutputTokens`、`inputModalities`、`outputModalities`、`tools`、`reasoning`、`reasoningEfforts`、`canDisableReasoning`。增量设计按字段择优：手工覆盖 > 已保存 Provider `/models` 的有效显式声明（包括 `false`，不把缺失、空值或类型错误当作否定）> 带出处的本地目录精确上游 ID 匹配 > 未知。缺少一个字段不能抹去其他有效字段。既有路由在发现、启动、应用与同步时均不被自动重算。

目录随源码维护，按完整区分大小写的 ID 查表，不用命名、前缀、截短 ID 或 alias 猜测。模型列表解析只投影允许的类型化元数据，不回显原始正文；不发送额外推理请求、不访问远程能力目录，也不把凭据交给其他端点。能力只作描述和同步投影，不改变网关透传行为；声明和目录默认都不是实测结果。

## ADR-004：协议透传
endpoint 为 OpenAI 兼容 API 基础地址（如 `https://example.test/v1`）；模型发现统一追加 `/models`。下游只暴露 `/v1/chat/completions`。上游协议按 Provider.protocol 分支：

- `chat`（默认）：调用地址追加 `/chat/completions`，仅改写请求 model 为 upstreamModelId，透传 tools/tool_choice、stream_options、thinking 等剩余 JSON 字段；SSE 字节透传，不缓冲完整响应。
- `responses`：调用地址追加 `/responses`，`apps/gateway/src/protocol.ts` 把下游 Chat 请求转成 Responses（system→instructions、messages→input、tools/tool_choice 展平、max_tokens→max_output_tokens、显式 reasoning effort），再把 Responses 响应转回 Chat（output 文本/function_call 聚合、usage 改名、model 回填 alias）；流式用 TransformStream 解析 Responses SSE，把 output_text/refusal/function_call 增量转成 Chat chunk，仅在上游 `response.completed` 后补 `[DONE]`。HTTP 200 中的 `failed`、`cancelled`、`error` 与空输出会分类为 502，不会伪装成空成功；首字节后失败会中断下游连接而不混入 JSON。未覆盖的 Responses 高级字段不向下游透传。未接真实上游，仅隔离 mock 验证。

两种协议都：下游断开取消上游；禁自动跳转，防带密钥跨域。错误仅返回稳定脱敏信息，不把上游正文或系统凭据异常直接回显。停止时关闭新请求入口，排空在途，截止时间到后 abort。

### Provider 的 User-Agent 透传

`uaAllowlist` 存在 SQLite 定义侧，不是凭据。旧库添加列前备份；旧定义缺字段与空数组等效。网关仅按入站 UA 的首个产品标识作大小写不敏感的前缀匹配，命中保留原值，不改版本或附加信息。空列表透传任何非空 UA；未匹配、缺失或管理服务发起的模型发现使用 `BuddyMux/0.1.0`。不合成其他客户端的 UA；通用自定义头不再接收 UA，旧凭据中的同名头保留但不发送。白名单不阻断请求，也不是身份验证；网关仍要求独立 Bearer。

| 可选客户端 | 识别前缀 | 证据与范围 |
| --- | --- | --- |
| DeepSeek Harness | `deepseek-harness/` | [官方发送代码](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/llm/llm/src/attribution.ts) |
| OpenCode | `opencode/` | 官方 [v1 模型请求](https://github.com/anomalyco/opencode/blob/v1.19.0/packages/opencode/src/session/llm/request.ts)、[v2 UA 定义](https://github.com/anomalyco/opencode/blob/dev/packages/core/src/app.ts) |
| ZCode | `ZCode/` | 本机官方包 3.11.2，`Resources/glm/zcode.cjs` 默认 Provider 请求头，可被配置覆盖 |
| Codex CLI | `codex_cli_rs/` | [官方 CLI 默认 Originator 和 UA](https://github.com/openai/codex/blob/main/codex-rs/login/src/auth/default_client.rs)，不泛化到其他 Codex 客户端 |
| Claude Code | `claude-cli/` | [自定义端点实录](https://dev.to/peter_kelly_741c8f476225d/fun-monitoring-claude-code-1ind)，非官方协议承诺 |
| Hermes Agent | `HermesAgent/` | [部分 Provider 的发送代码](https://github.com/NousResearch/hermes-agent/pull/21701/files)；[普通自定义端点](https://github.com/NousResearch/hermes-agent/blob/main/tests/agent/test_provider_attribution_headers.py) 可能只发通用 SDK UA，不据此匹配 |
| OpenMinis | `Minis/` | 官方 [iOS](https://github.com/OpenMinis/OpenMinis/blob/main/src/ios/Shared/MinisUserAgent.swift) 和 [Android](https://github.com/OpenMinis/OpenMinis/blob/main/src/android/app/src/main/java/com/openminis/app/provider/UserAgentOverride.kt) |
| WorkBuddy | `WorkBuddy/` | 本机桌面 5.11.3 官方包静态链路：`main/client-info-env.js` 注入产品名，CLI 共享 REST 层前置它；特殊模式可能省略 |
| Cursor | `Cursor/` | [桌面自定义 API 实录](https://github.com/archestra-ai/archestra/issues/7375)，不泛化到 Cursor CLI |

以上为可识别的自然请求标识，不保证实际版本一定发送，也不是任一 Provider 的兼容性验收。

## ADR-005：自动更新网关与目标级文件状态
业务变更事务递增 savedVersion；运行中保存后自动发送最新快照，只有子进程回执后更新 appliedVersion；失败保留保存结果并显示独立重试入口，停止时不自启。显式启动与后台恢复均按恢复点语义执行（见 ADR-008），不再加载最新保存定义。常规流程没有独立「应用」步骤。

工具接入持久化于 `client_targets` / `client_target_meta`，独立于 definitions 与 saved 版本。按目标模型分配及工具字段生成期望投影，receipt保存投影摘要、alias/providerId元数据、时间及备份位置，不存上游秘密或完整含token投影。实际内容未变化无需重写，但不代表重新读取外部文件；显式预览才核对外部状态。历史 `versions.synced` 只保留原WorkBuddy兼容水位，不代表多个工具已经更新。

预览令牌绑定目标revision、物理位置、期望投影及原文摘要，5分钟有效且单次使用；写前重复检查，使用锁、私密备份、临时文件及原子替换。父目录不存在不自动创建；拒绝末级链接和重复物理文件。macOS/Windows对大小写路径变体保守识别，可能拒绝敏感卷case-only不同文件。外部进程不遵守锁，最终检查与rename仍有残余竞态；不宣称绝对隔离。

停用Provider/路由保留分配；删除路由只裁剪真正失效的稳定ID，不能因definitions整表重建丢分配。停止网关不清除文件。文件写入与SQLite回执非跨资源原子事务，记录失败单独告知文件可能已写。HTTP旧WorkBuddy同步入口复用目标流程并要求预览approvalId；不保留第二条无检查写入路径。

## ADR-006：WorkBuddy 投影
投影条目使用 `id/name/vendor/url/apiKey` 与能力字段；`id` 与 `name` 都使用完整 alias（例如 `xingchi/gpt-6.1-sol`），保证客户端下拉直接显示路由坐标，不再出现“上游名:alias”的重复文案。url 是完整本地 `/v1/chat/completions`，apiKey 是本机网关 token（不是上游 key），owner 字段 `buddyMuxOwner` 值为安装实例 ID。只替换当前 owner 条目，同 alias 非自有项拒绝覆盖；自有条目未知字段保留；未知顶层/非自有条目保持。数组输入保持数组形态，对象保留对象形态。availableModels 缺失或空不创建白名单；非空白名单增减当前 owner ID。

归属冲突仍返回 `CONFIG_CONFLICT`，附白名单结构化详情 `{kind:model_ownership_conflict, scope:duplicate_id|managed_history, conflicts:[{id,reason}]}`，reason 区分 `missing_owner`、`different_owner`、`invalid_owner`。一次汇总当前校验范围内的冲突，按 ID/原因去重；只公开模型 ID 和原因，不携带实际 owner、凭据、URL 或配置正文。公开错误及前端均严格校验详情，未知详情丢弃并回退通用提示；不改变精确 ID/owner 校验或引入自动接管。

文件写入用侧车 `wx` 锁、写前原始内容摘要比对、备份、0600 临时文件、同目录 rename 替换。锁不强制破除；外部编辑并不遵守本工具锁，因此摘要检查不能消除最后检查到 rename 间的所有外部竞态，此限制需公开。同步失败不标记成功，恢复由用户重试或手动选择备份；不自动覆盖还原。文件与备份虽然没有上游 key，但有本机网关 token，应作为私密文件保管。空文件与 BOM 空白按首启空配置处理，非空无效 JSON 拒绝覆盖。

带新能力来源的路由仅投影已知字段（保留明确 `false`，省略未知可选支持标记）；无来源的历史路由不重算或改变原投影。能力映射的字段兼容性基于参考实现，实际 WorkBuddy 接受性、热加载和别名显示仍需在授权范围内实机确认，不以注释当实证。

### CodeBuddy CN 首轮字段合同

基线为本机 `/Applications/CodeBuddy CN.app` **4.12.4** 安装包静态代码；该本机版本已实机验证配置同步可用，字段投影仍以静态代码为依据。共享JSON合并及安全写入机制；独立字段投影固定 `vendor:user`、保留完整alias、完整本机Chat URL和本机Bearer。省略无消费证据的 `thinkingLevelMap` 与WorkBuddy内部能力包，不恢复 `onlyReasoning`，不改变上游协议转换。

模型路径为用户Home下 `.codebuddy/models.json`，项目同名模型和availableModels可覆盖；不因 `--user-data-dir` 就宣称模型文件隔离。CodeBuddy自带编辑界面重建当前条目可能丢owner；历史回执对应条目若归属丢失，预览拒绝覆盖/清理，不自动接管。仅停止管理始终保留文件；清理退出必须可证明归属。

## ADR-007：安全和演示
只绑定 `127.0.0.1`。管理端精确 Host 校验、同源 Origin/Fetch Metadata 检查、HttpOnly SameSite=Strict 会话 cookie + 写操作 CSRF。CLI 只输出带一次性 bootstrap token 的本机 URL；交换后用 history.replaceState 清 URL。推理端独立 Bearer token，存凭据库、IPC 下发，不允许浏览器读取。demo token 与真实凭据严格隔离，demo 网关只访问创建的 mock 上游。

默认 `pnpm start` 为正常模式，使用持久化 SQLite 和系统凭据库；`--real` 保留为兼容写法。启动会同时拉起管理页和网关子进程，但不请求上游，不读写 WorkBuddy 模型文件；写入仍须单独确认同步。网关端口被占用时管理页保留，启动提示会说明失败；`--no-gateway` 只启动管理页。`pnpm dev` 或 `pnpm start --demo` 才启用隔离演示：临时目录、演示上游、演示 Provider 和模型，不使用真实配置或系统凭据。`--production` 只选择已构建的界面。

`BUDDYMUX_DIAGNOSTICS=1` 时网关向终端输出按 `x-buddymux-request-id` 关联的结构化摘要：协议与路径、上下游状态和结束原因、字段/消息类型/内容块计数以及工具形状；不记录正文、秘密或地址。它只用于定位协议转换和上游失败，不替代真实客户端验收。

## ADR-008：服务生命周期状态机与恢复点

### 状态定义

「服务」指管理进程（未来由 launchd 托管），「网关」指其 fork 的子进程。网关状态沿用 `stopped / starting / running / stopping / error`；服务层面只有运行与退出，服务退出时网关随 IPC 断开自行停止（受测行为）。

### 恢复点（restore point）

SQLite 单行表 `restore_point(id=1, version, definitions)`。**每次成功应用后写入**——显式应用、运行中保存的自动应用、显式启动、无恢复点时的首次启动，四者共用同一条写入路径；写入内容是当次成功生效的完整定义与版本号。定义侧不含秘密（凭据在系统凭据库，恢复点只有 credentialRef），恢复点落库不引入明文凭据。读取时经 `definitionsSchema` 校验，JSON 损坏或校验失败一律按「无恢复点」处理，不致命。

### 恢复语义（对齐路线图 §2）

产品模型中保存即应用是一体的动作，「同步到工具」是唯一需要用户单独确认的动作；不存在独立的「应用配置」前置步骤。`./start` 的承诺始终是管理服务与网关一起启动。

| 动作 | 行为 |
| --- | --- |
| 服务启动 / 故障自动恢复 | 有恢复点：按恢复点版本与定义构建快照启动网关，applied 标为恢复点版本（即使 saved 更大）。无恢复点（首次使用 / 旧库升级 / 恢复点损坏）：用当前保存配置直接启动，成功即建立恢复点，保证 `./start` 同时起管理与网关。 |
| 显式启动（启动网关按钮） | 始终使用当前最新保存定义启动；成功后更新 applied 与恢复点。停止期间保存的修改因此会生效。显式启动是用户的明确意图，不受自动恢复点约束。 |
| 显式应用 / 保存后自动应用 | 加载最新保存定义，成功后更新恢复点并标 applied；失败保留保存结果与既有恢复点，configurationError 呈现原因。 |
| 恢复失败 | 凭据不可用、子进程启动失败等：报告原因，不静默切换到更新保存版本，不把未就绪标为可用。 |
| 主动停止网关 | 保持停止；服务重启或自启恢复不得擅自拉起，显式启动后才按恢复点恢复。 |

旧库升级兼容：已有 `applied` 版本号但无恢复点行（或损坏）时视为无恢复点，用当前保存配置启动；版本号本身不能证明对应配置内容，故不把它当作恢复点。

### 已知边界

- 运行中应用失败时，网关子进程内部是否保留旧配置由子进程实现决定；本轮不做运行中热回滚，恢复点只在成功应用时更新。
- `GatewayController.apply` 失败会将展示版本置空（现有行为）；恢复语义不受影响，但错误态版本显示有缺口。
- 目录锁只约束双方都支持锁的实例；首次切换新版本仍需先停旧实例。

### 三条数据流

1. **配置流**：管理台编辑 → 管理服务串行队列 → SQLite 事务全量替换（saved+1）→ 网关运行中自动构建含凭据快照经 IPC 应用 → 回执后标 applied 并更新恢复点。
2. **推理流**：WorkBuddy/CodeBuddy → 网关 `/v1/chat/completions`（Bearer + alias 精确路由）→ 按 Provider 协议转换调用上游；不经过管理服务。
3. **同步流**：管理台显式预览/确认 → 目标级投影写入客户端模型文件 → 回执记录；与保存、应用相互独立，同步成功不代表客户端已热加载。

## ADR-009：launchd 托管、期望状态与崩溃限次恢复

### 期望状态（gateway_desired）

state 表新增 `gateway_desired`（`running` / `stopped` / 未设置），持久化「用户是否希望网关在运行」：显式启动写 `running`，管理台/CLI 显式停止写 `stopped`，**干净关停整个服务不改动它**。服务重启、登录自启后的自动恢复先读它：`stopped` 不擅自拉起（路线图 §2「主动停止后服务重启或自启不得擅自恢复」）；未设置或 `running` 时按恢复点恢复。限次计数是内存态，只在显式用户操作时重置。

### 网关崩溃限次自动恢复

管理进程存活时，控制器仅在「running 状态意外退出」时回调 `onCrash`（显式停止、启动/应用失败路径标 `stopping`，不误报）。服务按恢复点自动重启网关，**最多 3 次、退避 1s/2s/4s**；成功后网关回到恢复点版本，限次仅由显式启动/停止/应用重置。恢复失败原因进 configurationError，不静默换配置。应用失败会终止子进程但不触发自动恢复——恢复点仍是旧的好配置，是否回滚由用户显式决定。

### launchd 托管（macOS）

`buddymux service install/uninstall/status/start/quit`，**仅支持本机发布包（编译产物）**；源码模式拒绝，避免后台进程依赖开发中的工作区。plist 关键项：`KeepAlive: { SuccessfulExit: false }`——崩溃（非零退出）由 launchd 节流重拉（`ThrottleInterval: 15`），干净退出（SIGTERM 处理后 exit 0，即 `service quit`）不重启；`RunAtLoad` 仅在 `install --autostart` 时为 true（登录自启显式开启）。`quit` 只 `bootout` 当前加载，**不删除 plist、不改自启偏好**。托管模式无终端，一次性登录链接写入数据目录 `login-url.txt`（0600，干净退出移除），`service status` 读取展示；日志落在数据目录 `logs/`。托管服务与前台实例共用真实数据目录，由 `instance-lock.db` 互斥。

### 会话引导与壳生命周期适配

登录引导改为**令牌在服务存活期内可重复交换**（`security.ts` exchange 移除一次性消费标记）：壳与本机用户同 uid、链接只落 0600 文件，"一次性"防重放在本机场景收益趋近于零；放开后壳每次打开管理台重放当前链接，幂等重建会话。自愈覆盖三个场景——壳重启（内存 cookie 丢失）、服务重启（新令牌重写 login-url.txt）、会话失效。前端加载保持方案 1：WebView 直接加载 `http://127.0.0.1:port`，Host/Origin/Fetch Metadata、HttpOnly SameSite=Strict cookie 与内存 CSRF 全部照常；`app://`+IPC bridge 方案否决——会话凭证已是 HttpOnly、推理 Bearer 本就不进前端（ADR-007），改造只扩大攻击面。跨进程管理（会话过期时间、令牌轮换策略）属服务重启边界，随阶段二产品化再评估。

### 已知边界

- 服务级崩溃重拉由 launchd 节流承担，无服务自身计数；网关恢复限次见上。
- 管理台 Web UI 暂无「退出 BuddyMux」入口，暂由 `service quit` 承担；app 壳（阶段二）接管。
- Windows 托管（计划任务/服务）未实现，属后续平台适配。

## ADR-010：桌面壳 spike（Electron，窗口+托盘）

选型：**Electron**。理由：现有主干是 TypeScript/Node/Web 管理台，桌面壳与现有技术栈同语言，托盘/窗口 API 成熟；Tauri 需 Rust 壳加 sidecar 打包 Node 运行时，Swift 原生壳通信与生命周期改动面最大（比较过程见 2026-11-23 会话记录）。 spike 验证通过后此决策升级为正式选型；跨平台仍按一套主体代码、平台差异收口在壳与脚本的原则执行。

职责边界：**壳不含业务逻辑**。它只做三件事——①窗口：加载管理台一次性登录链接（`login-url.txt`，变化时才重新加载，交换后靠会话 Cookie 复用；服务未运行时显示占位说明）；②托盘：服务状态展示（`launchctl print` 解析 pid）、打开管理台、启动服务（`kickstart`）、退出；③退出代理：`bootout` 后台服务（沿用 ADR-009 干净退出语义，不改自启偏好）再退出壳。服务状态/控制是 launchctl 的薄代理，与 `apps/cli/src/service.ts` 共用同一 label 与路径约定。

生命周期语义（对齐路线图方案 B）：关闭窗口=隐藏到托盘，服务不受影响；「退出 BuddyMux」=服务退出+壳退出，两步显式完成；单实例锁保证重复启动唤起已有窗口；macOS 隐藏 Dock（窗口+托盘一体）。

发布边界：**spike 不进本机服务发布包**——`apps/desktop` 不在 `tsconfig.release.json` include 与 `release-local.mjs` workspacePackages 清单中；electron 为 devDependencies，发布脚本 store 拷贝已过滤 `electron`/`@electron+*`，避免壳运行时二进制混入服务包。壳自身打包分发（签名/公证/dmg 或 app 目录）待 spike 验收后另行设计。

已知边界：托盘状态为事件推送（无轮询）；渲染进程无 Node 集成，仅加载本机管理台。

## ADR-011：桌面 APP 即服务（取代 ADR-009/ADR-010 的 launchd 托管路径）

**状态：采纳，覆盖阶段二可安装分发的服务托管方式。** ADR-009 的 `gateway_desired`、恢复点、网关崩溃限次恢复继续有效（产品语义，与托管方式无关）；其 launchd plist 安装/自启/崩溃重拉部分，以及 ADR-010 的「launchctl 薄代理」职责边界，被本 ADR 取代。前台 CLI `pnpm start` 保留给开发/排障，不再是日用前提。

### 决策

分发形态是「窗口 + 托盘」的桌面 APP。**服务由 APP 进程自己拉起**：Electron 主进程用自带的 Node 运行时直接启动管理服务（`startManagement`），网关仍是其管理的独立子进程。不引入 launchd、不另带一份 Node、不依赖用户机器已安装 Node。判定依据：

1. 可安装 APP 的一次安装必须自带服务运行时。Electron 45 内嵌 Node 24.22.3（实测 `node:sqlite` 可用，`>=22.13` 要求满足），再塞一份独立 Node 属重复且体积翻倍；让 launchd 指向 `.app` bundle 内路径在签名/公证与升级后脆弱。
2. 首次打开即启动服务：APP 启动时在主进程调用 `startManagement`（real 模式，数据与 WorkBuddy 路径沿用 `resolveRealPaths` 约定），从返回的 `runtime.url` 加载管理台；`login-url.txt`（0600）仍写入数据目录供重放。用户拿到 APP 后不需要执行任何 `service install`。
3. 登录自启用 Electron 的 `app.setLoginItemSettings`，只改开关；`app.quit()` 不改这个偏好。

### 生命周期语义（用户裁定）

- **关窗口** = 只关窗口：窗口 `close` 事件 `preventDefault` + `hide`，托盘留在菜单栏，管理服务与网关**都不受影响**。`window-all-closed` 不退出 APP。
- **任何「停」只由用户显式操作触发**：管理页的网关启停（既有 `/api/gateway/start|stop`）、托盘的「启动网关 / 停止网关」、托盘「退出 BuddyMux」。没有因关窗、失焦或窗口销毁而隐含的停止。
- **托盘「启动网关 / 停止网关」**：读写同一个 `ManagementService`，与 Web 管理页共享 `gateway_desired` 与恢复点；停止走 `stopGateway('user')`（写 `stopped`，重启后不擅自恢复），启动走 `startGateway()`（加载当前最新保存配置）。状态走**事件推送**：`GatewayController.setState()` 收口全部状态赋值，state/version/error 变化时通知监听方（`onStateChange` 构造注册 + `setOnStateChange` 动态注册，两个监听源各自隔离异常）；壳经 `ManagementService.setGatewayStatusListener()` 订阅后刷新托盘，退出时先注销监听再关库。无轮询——轮询曾是退出卡死（`Database is not open` 未捕获异常）的根源。
- **托盘「退出 BuddyMux」** = 停网关（`stopGateway('shutdown')`，不改期望状态）+ 停管理服务（`runtime.close()`）+ 退出壳。`before-quit` 统一收敛到这一个函数，避免重复退出逻辑；`quitAll` 幂等。

### 与 Web 管理页的一致性

托盘不是独立控制面，是同一 `ManagementService` 的第二个视图。网关状态、`gateway_desired`、恢复点、配置版本全部来自服务本身，Web 页与托盘看到的是同一份事实；`login-url.txt` 可重复交换令牌，使壳重启、服务重启、会话失效三种情况都能幂等重建会话（ADR-010「会话引导与壳生命周期适配」保留）。

### 已知边界

- 分发打包（签名/公证/dmg 或 app 目录）与升级、卸载流程不在本 ADR 的实现范围；本 ADR 只确立运行与生命周期契约，打包方案后续另行设计。
- 开发态桌面壳通过 workspace 依赖加载 `@buddymux/server`（Electron 运行时 + `tsx` loader）；发布态应使用编译产物并去掉 loader，具体随打包方案定。
- `apps/cli/src/service.ts` 的 launchd 命令保留但不再是分发路径，避免打断现有本机发布包用户；后续版本再评估移除。

## ADR-012：桌面 APP 打包（零新依赖的 .app 目录）

**状态：采纳。** 目标是把 ADR-011 的「APP 即服务」交付成可安装的 macOS `.app` 目录。本 ADR 只覆盖**可运行的 app bundle**；签名、公证、dmg、升级与卸载流程不在范围。

### 决策

不引入 electron-builder/packager（需新增依赖，工程门禁禁止代理安装）。用现有 Electron 二进制 + `scripts/build-app.mjs` 手工组装标准 `.app` 结构：

```
BuddyMux.app/
  Contents/
    Info.plist              # 标识 com.buddymux.app、名称 BuddyMux、LSUIElement=true、图标
    MacOS/Electron          # 原样拷贝 Electron 可执行文件
    Resources/
      electron.icns         # 应用图标（由 assets 生成）
      default_app.asar      # 删除，避免 Electron 默认页抢入口
      app/                  # 应用根：package.json + main.mjs + build/ + node_modules/
```

- **发布态入口** `apps/desktop/src/main.prod.mjs`：与开发态 `main.mjs` 同语义，但**不用 tsx**——直接 import 编译产物 `@buddymux/server`（workspace 包在包内解析为 `build` 里的 JS）。
- **依赖组装**：复用 `release-local.mjs` 的 `assembleDependencies` 逻辑（把 pnpm store 拷进包、为运行时依赖与内部包建相对符号链接），但**不过滤 electron**（APP 需要它本体；CLI 发布包仍过滤）。
- **构建产物**：先跑 `pnpm build`（web/dist）+ `tsc -p tsconfig.release.json`（编译服务 JS），再把 `build/`、`apps/web/dist/`、桌面壳入口与图标、组装好的 `node_modules` 一起放进 `Contents/Resources/app/`。
- **App 图标**：`scripts/make-tray-icons.mjs` 已有托盘模板 PNG；应用图标 `.icns` 由同一套图形生成（零依赖 PNG→ICNS 编码）。
- **验证**：不签名直接打开会被 Gatekeeper 拦，所以用 `ELECTRON_RUN_AS_NODE`/`open -W` 或 `xattr -cr` + `codesign -s -` 做进程级验证（与既有 spike 实机验收方式一致）；正式分发签名公证另行设计。

### 已落地的构建能力（`pnpm build:app`）

- **依赖闭包裁剪**：从运行时依赖入口遍历 `package.json` 依赖闭包，只拷可达的 pnpm store 条目（73 个），而非全量 store；原样拷 `.pnpm/node_modules` 隐藏 hoist 并清理悬空链接。tree-shaking 对 Node 后端无效，靠闭包裁剪控体积。
- **图标**：用托盘 Lucide network 图（@2x 32px）经 `sips` 生成 iconset、`iconutil` 合成 `buddymux.icns`，Info.plist `CFBundleIconFile` 指向它。
- **签名**：分层 ad-hoc 签名（framework `Versions/A` → helpers → app bundle）。**必须签**——改了 Info.plist 不重签会让 macOS Keychain 拒绝访问（`@napi-rs/keyring` 报 `Info.plist无效`，服务启动即失败）。
- **dmg**：`hdiutil create -format UDZO` 产出安装包。

### 已知边界

- 产物为 **ad-hoc 签名**：本机可运行、Keychain 可访问，但未公证，首次打开需右键「打开」；正式分发须补 Developer ID 签名 + 公证 + 可能需 `com.apple.security.keychain-access-groups`。
- `.app` 约 294MB、dmg 约 150MB（Electron 259M + 裁剪后依赖）。
- 升级/卸载、登录自启偏好持久化随发布形态再设计；本 ADR 只保证首次安装后可运行、服务由 APP 自拉起。
