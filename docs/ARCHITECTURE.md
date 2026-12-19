# 架构与边界

## 当前实现口径（2026-12-12）

- 产品运行入口为 Tauri：Rust Host 承载管理内核与本机 HTTP 推理网关，Vue 管理界面通过 IPC 调用，不再作为 Node HTTP 管理页发布。下文 Node、Electron 和旧发布包章节属于架构演进记录，不作为当前运行指南。
- 桌面仅使用 `buddymux.db` 保存配置及明文凭据；不再自动复制旧库、升级旧表结构、合并独立凭据库或读取旧钥匙串。已有主库须符合当前结构，凭据缺失直接拒绝启动；仅全新实例初始化网关令牌。
- 保留初始化建表、事务、权限保护、SQLite 完整性设置与业务恢复点。已有工具目标和历史同步信息保留，但不再自动补建旧默认目标、不再以旧全局同步水位替代逐目标写入回执。
- 根启动入口仅保留 `dev`（委托桌面隔离脚本，默认 `.data/tauri-dev`、独立工具配置、端口 `12323` 和开发应用标识）与 `start`（非隔离源码启动，默认使用正式数据，继承进程环境）；两者都为 Tauri 开发模式，不等于启动已安装 APP。根构建仅保留 `build`，桌面子包也委托同一构建脚本：Tauri 默认 `--ci`，Cargo 默认 `--locked`；不默认离线，可通过 `pnpm build -- --offline` 限制 Cargo 联网。已删除重复启动/构建别名及空转调发布脚本，未实现独立发版流程。Tauri 钩子先构建 Vue 产物；直接运行旧 CLI 的 start/service 拒绝执行，旧 Node 模块暂留供逻辑测试。
- 当前产品的 MacBook 后台日用与核心 GUI 主流程已由用户实测验收；范围仅限该环境，不外推到其他平台、客户端版本或所有真实上游。统一版本/草稿发布配置、Tauri updater Host 与界面、Windows NSIS 配置已实现并通过本地 Rust/Node/Vue 检查；macOS 与 Windows 的 Release 构建、代码签名/公证、安装升级和卸载仍属未通过的分发门禁，实际记录见 `docs/PROGRESS.md`。

## 历史架构决策记录

以下 ADR-001 至 ADR-012 是架构演进历史。它们保留原始决策、取舍和迁移背景，但其中被 ADR-013 取代的实现方案（Node 管理服务、HTTP 管理平面、浏览器管理页、fork 网关、Electron、launchd 等）**不是当前运行方式，不得作为开发或使用指南**。当前实现只以本节和 ADR-013 为准。

## ADR-001（历史）：本地 Web + 双进程

**历史实现，不是当前 Tauri APP 的运行方式。** 管理服务持有 SQLite、凭据访问、模型发现、WorkBuddy 配置写入和 Web 静态托管。网关是 `fork()` 子进程，只有收到版本化完整快照后才接受推理请求；IPC 确认后才更新 appliedVersion。浏览器关闭不退出管理服务；总开关只控制网关。管理退出时停止子进程；父进程断开时子进程自停。

源码按 pnpm workspace 分层：`apps/{web,server,gateway,cli}`，`packages/{contracts,core,workbuddy-adapter}`。脚本不依赖 POSIX shell，路径/权限/凭据封装在核心边界。

## ADR-002（历史）：SQLite 主存 + 系统凭据库

以下是旧 Node 管理服务的存储和凭据方案，桌面端已被 ADR-013 的 Rust + `buddymux.db` 方案取代。旧 TS CLI/server 仍可保留相关系统凭据库语义，不能据此推断当前 Tauri 桌面端行为。

使用 Node 22.13+ 内置 `node:sqlite`，避免 SQLite 原生依赖安装时触发编译。此 API 在 Node 22 为实验状态，启动警告需如实说明。SQLite 存业务定义与 saved/applied/synced 版本；单写者为管理进程。凭据通过 `@napi-rs/keyring` 预编译绑定放系统凭据库，Linux 强制 Secret Service，禁止静默回退到不持久化的内核 keyring。演示模式使用明确标识的内存凭据，绝非真实模式降级。

Provider 凭据包 `{apiKey, headers}` 整体存系统凭据库；DB 只存 credentialRef/headerNames/hasCredentials。每次变更采用新凭据引用，DB 保存失败清理新引用，成功后再清旧引用；失败不得破坏旧业务定义。常规 state/保存回执/导出只含布尔状态与头名。仅 Provider 编辑时经受会话及同源保护、禁止缓存的 `GET /api/providers/:id/api-key` 读取 `{apiKey}`；真实值回填密码输入框，默认隐藏，小眼睛切换明文/隐藏，直接编辑保存，无替换步骤或假掩码。Key 只在当前编辑内存中保留，退出清除；不写浏览器存储/日志/诊断，不回显头值。更新省略 apiKey 表示保留，显式空字符串表示清除，非空值按长度和空白/控制字符规则校验，不假设厂商前缀。

## ADR-003：路由与能力（共享数据契约，现行）
code 使用 `[A-Za-z0-9][A-Za-z0-9._-]*`，区分大小写；Provider code 创建后固定。alias 为 providerCode/modelCode，完整字符串唯一、精确查表，不按 `/` 再拆。modelCode 与 upstreamModelId 独立，后者允许包含 `/`。显示名可改。

能力字段为 `contextWindow`、`maxOutputTokens`、`inputModalities`、`outputModalities`、`tools`、`reasoning`、`reasoningEfforts`、`canDisableReasoning`。增量设计按字段择优：手工覆盖 > 已保存 Provider `/models` 的有效显式声明（包括 `false`，不把缺失、空值或类型错误当作否定）> 带出处的本地目录精确上游 ID 匹配 > 未知。用户可在能力表单将单个布尔能力显式重置为未知，不推断占位值为实际支持或否定。缺少一个字段不能抹去其他有效字段。既有路由在发现、启动、应用与同步时均不被自动重算。

目录随源码维护，按完整区分大小写的 ID 查表，不用命名、前缀、截短 ID 或 alias 猜测。模型列表解析只投影允许的类型化元数据，不回显原始正文；不发送额外推理请求、不访问远程能力目录，也不把凭据交给其他端点。能力只作描述和同步投影，不改变网关透传行为；声明和目录默认都不是实测结果。

## ADR-004：协议透传（现行网关协议边界）

[协议矩阵](../README.md#协议矩阵)按客户端入口与上游接口分别列出能力。当前 Responses 仅作为上游转换目标，不提供客户端 `/v1/responses` 入口。Responses 直连和 Codex 工具适配是[分别验收的规划项](ROADMAP.md#后续协议与工具接入)；下文的 Codex CLI 出站标识预设不代表已支持 Codex 接入。

endpoint 为 OpenAI 兼容 API 基础地址（如 `https://example.test/v1`）；模型发现统一追加 `/models`。下游只暴露 `/v1/chat/completions`。上游协议按 Provider.protocol 分支：

- `chat`（默认）：调用地址追加 `/chat/completions`，只改写请求 model 为 upstreamModelId，透传 tools/tool_choice、stream_options、thinking 等剩余 JSON 字段。SSE 字节透传，不缓冲完整响应，也不伪造上游未返回的用量。CodeBuddy 自定义模型的流式请求本身会设置 `stream_options.include_usage`；网关不注入请求方未发送的选项。
- `responses`：调用地址追加 `/responses`，`apps/desktop/src-tauri/src/core/protocol.rs` 把下游 Chat 请求转成 Responses（system→instructions、messages→input、tools/tool_choice 展平、max_tokens→max_output_tokens、显式 reasoning effort），不把 Chat 专属 `stream_options` 发送到 Responses 上游；仅读取下游 `include_usage` 选择控制转换后的 Chat 用量帧。再把 Responses 响应转回 Chat（output 文本/function_call 聚合、usage 改名、model 回填 alias）；流式解析 Responses SSE，把 output_text/refusal/function_call 增量转成 Chat chunk；仅当下游显式请求用量且上游提供可映射 usage 时，才在终止帧后、`[DONE]` 前下发独立 `choices: []` 用量 chunk。HTTP 200 中的 `failed`、`cancelled`、`error` 与空输出会分类为 502，不会伪装成空成功；首字节后失败会中断下游连接而不混入 JSON。未覆盖的 Responses 高级字段不向下游透传。

两种协议都：下游断开取消上游；禁自动跳转，防带密钥跨域。错误仅返回稳定脱敏信息，不把上游正文或系统凭据异常直接回显。停止时关闭新请求入口，排空在途，截止时间到后 abort。

### CodeBuddy 用量、压缩与轮次边界

- CodeBuddy 的用量解析消费 `prompt_tokens` / `completion_tokens` / `total_tokens`、`prompt_tokens_details.cached_tokens`、`completion_tokens_details.reasoning_tokens`，并兼容 `prompt_cache_hit_tokens`、`prompt_cache_write_tokens`、`completion_thinking_tokens`。Responses 转换保留缓存命中、缓存写入、思考 Token 及上游提供的 `credit` / `model_calls`；非流式仅在有可映射用量时附上 `usage`，流式仅在下游显式请求且上游提供可映射用量时附用量帧。Chat 协议只做真实数据透传。
- 自动压缩由 CodeBuddy 客户端执行，不由网关执行。客户端需要真实输入用量和模型的 `maxInputTokens`；BuddyMux 将已知 `contextWindow` 投影为单值的 `maxInputTokens`，未知时刻意省略，不按模型名猜窗口，也不宣称支持 CodeBuddy 的多上下文档位 API。上游上限按首个有效候选取值：`capabilities` 同名 > 顶层同名 > 有格式识别证据的结构化 `limit.context` / `limit.output` > 明确别名 `context_window` / `context_length` / `max_output_tokens` > `top_provider.max_completion_tokens` 推荐值。推荐值不会覆盖明确上限；无法识别格式时不把通用 `limit` 当能力证据。
- “本轮会话已达到 N 轮”属于客户端 Agent 执行循环的上限，不是 Token 上下文上限，也不是 OpenAI Chat Completions 协议字段。本机 CodeBuddy 5.0.0 静态代码存在 `requestMaxStepLimit → CODEBUDDY_CODE_MAX_TURNS` 的产品配置链路，Harness 也支持通过环境变量覆盖主 Agent 最大轮次；两个 Harness 静态 `product.json` 写的是 `100`，Genie 打包 `product.json` 写的是 `100000`，Harness 普通 CLI 缺省值为 `500`。实际运行会合并产品配置和入口传值，因此这些静态值不能断定历史会话实际阈值；未找到字面 `105`。BuddyMux 网关不计数、不重置该上限。

### Provider 的出站 User-Agent 改写

`uaAllowlist` 存在 SQLite 定义侧，不是凭据；字段名保留以兼容旧库。界面恢复为多选白名单：勾选该上游允许的客户端，BuddyMux 按勾选顺序取第一个有效项作为出站 UA，其余作为候选保留。选择预设时 **覆盖** CodeBuddy、SDK 或其他客户端发来的入站 UA；选择自定义时发送填写的完整值。自定义候选首次启用插到首位，之后编辑原位替换，不以预设在前、自定义在后的方式重建数组；取消勾选只移除候选并保留输入文本，避免普通编辑意外切换实际出站 UA。全部留空时透传非空入站 UA；入站缺失时使用 `BuddyMux/0.2.0`。推理请求与模型发现使用同一出站 UA。通用自定义头不接受 User-Agent，旧凭据中的同名头保留但不发送；网关仍要求独立 Bearer。此设置是兼容性标识，不是身份验证，也不等于伪造特定客户端的完整请求特征。

| 可选客户端 | 构造的出站 UA | 格式与版本依据 |
| --- | --- | --- |
| DeepSeek Harness | `deepseek-harness/0.2.3-alpha.3 (+https://github.com/deepseek-ai/deepseek-harness)` | [官方源码](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/llm/llm/src/attribution.ts) 格式为 `product/version (+url)`，版本取公开包 0.2.3-alpha.3 |
| OpenCode | `opencode/2.4.3` | [v1 模型请求](https://github.com/anomalyco/opencode/blob/v1.19.0/packages/opencode/src/session/llm/request.ts) 格式为 `opencode/version`；[v2 源码](https://github.com/anomalyco/opencode/blob/dev/packages/core/src/app.ts) 为 `opencode/channel/version/name`，版本取 core 包 2.4.3 |
| ZCode | `ZCode/3.11.2` | 本机官方包 3.11.2，`Resources/glm/zcode.cjs` 默认 Provider 请求头，可被配置覆盖 |
| Codex CLI | `codex_cli_rs/0.172.0` | [官方源码](https://github.com/openai/codex/blob/main/codex-rs/login/src/auth/default_client.rs) 为 `originator/version (os; arch) terminal`；版本取 npm `0.172.0`，此处为兼容前缀形式 |
| Claude Code | `claude-cli/2.1.332 (external, cli)` | 源码镜像格式为 `claude-cli/version (USER_TYPE)`；版本取 npm `@anthropic-ai/claude-code` 2.1.332 |
| Hermes Agent | `HermesAgent/0.13.0` | [官方 PR](https://github.com/NousResearch/hermes-agent/pull/81321/files) 为 `HermesAgent/version`；版本取仓库记录 0.13.0，仅部分 Provider 默认发送 |
| OpenMinis | `Minis/1.10` | [iOS](https://github.com/OpenMinis/OpenMinis/blob/main/src/ios/Shared/MinisUserAgent.swift) 和 [Android](https://github.com/OpenMinis/OpenMinis/blob/main/src/android/app/src/main/java/com/openminis/app/provider/UserAgentOverride.kt) 格式为 `Minis/version (platform; model)`；此处为兼容前缀形式 |
| WorkBuddy | `WorkBuddy/5.11.3` | 本机桌面 5.11.3 官方包静态链路：`main/client-info-env.js` 注入产品名，CLI 共享 REST 层前置它；特殊模式可能省略 |
| Cursor | `Cursor/1.0.0` | [桌面自定义 API 实录](https://github.com/archestra-ai/archestra/issues/7375)，仅第三方记录，精确值请用自定义完整 UA |

预设是按公开格式和版本元数据构造的兼容值，不代表本机实际客户端版本；带平台、终端、渠道等动态字段的真实 UA 已压缩为可被上游前缀识别的稳定形式。上游若要求精确字节匹配，使用“自定义完整 UA”。这些值不构成任一 Provider 的兼容性验收。

## ADR-005：自动更新网关与目标级文件状态（现行产品语义）

下文“子进程”是旧 Node 网关实现的描述；当前 Tauri 版本由 Rust Host 在进程内管理网关。保存即应用、失败重试和目标级回执语义仍保留。

业务变更事务递增 savedVersion；网关运行中保存后由 Rust Host 应用最新配置，只有网关真实回执后更新 appliedVersion；失败保留保存结果并显示重试入口，停止时不自启。显式启动与后台恢复按恢复点语义执行（见 ADR-008），常规流程没有独立「应用」步骤。

工具接入持久化于 `client_targets` / `client_target_meta`，独立于 definitions 与 saved 版本。按目标模型分配及工具字段生成期望投影，receipt保存投影摘要、alias/providerId元数据、时间及备份位置，不存上游秘密或完整含token投影。实际内容未变化无需重写，但不代表重新读取外部文件；显式预览才核对外部状态。历史 `versions.synced` 只保留原WorkBuddy兼容水位，不代表多个工具已经更新。

预览令牌绑定目标revision、物理位置、期望投影及原文摘要，5分钟有效且单次使用；写前重复检查，使用锁、私密备份、临时文件及原子替换。父目录不存在不自动创建；拒绝末级链接和重复物理文件。macOS/Windows对大小写路径变体保守识别，可能拒绝敏感卷case-only不同文件。外部进程不遵守锁，最终检查与rename仍有残余竞态；不宣称绝对隔离。

停用Provider/路由保留分配；删除路由只裁剪真正失效的稳定ID，不能因definitions整表重建丢分配。停止网关不清除文件。文件写入与SQLite回执非跨资源原子事务，记录失败单独告知文件可能已写。HTTP旧WorkBuddy同步入口复用目标流程并要求预览approvalId；不保留第二条无检查写入路径。

## ADR-006：WorkBuddy 投影（现行字段契约）
投影条目使用 `id/name/vendor/url/apiKey` 与能力字段；`id` 与 `name` 都使用完整 alias（例如 `xingchi/gpt-6.1-sol`），保证客户端下拉直接显示路由坐标，不再出现“上游名:alias”的重复文案。url 是完整本地 `/v1/chat/completions`，apiKey 是本机网关 token（不是上游 key），owner 字段 `buddyMuxOwner` 值为安装实例 ID。只替换当前 owner 条目，同 alias 非自有项拒绝覆盖；自有条目未知字段保留；未知顶层/非自有条目保持。数组输入保持数组形态，对象保留对象形态。availableModels 缺失或空不创建白名单；非空白名单增减当前 owner ID。

归属冲突仍返回 `CONFIG_CONFLICT`，附白名单结构化详情 `{kind:model_ownership_conflict, scope:duplicate_id|managed_history, conflicts:[{id,reason}]}`，reason 区分 `missing_owner`、`different_owner`、`invalid_owner`。一次汇总当前校验范围内的冲突，按 ID/原因去重；只公开模型 ID 和原因，不携带实际 owner、凭据、URL 或配置正文。公开错误及前端均严格校验详情，未知详情丢弃并回退通用提示；不改变精确 ID/owner 校验或引入自动接管。

文件写入用侧车 `wx` 锁、写前原始内容摘要比对、备份、0600 临时文件、同目录 rename 替换。锁不强制破除；外部编辑并不遵守本工具锁，因此摘要检查不能消除最后检查到 rename 间的所有外部竞态，此限制需公开。同步失败不标记成功，恢复由用户重试或手动选择备份；不自动覆盖还原。文件与备份虽然没有上游 key，但有本机网关 token，应作为私密文件保管。空文件与 BOM 空白按首启空配置处理，非空无效 JSON 拒绝覆盖。

带新能力来源的路由仅投影已知字段（保留明确 `false`，省略未知可选支持标记）；来源缺失与显式未知都按未知处理，不投影为已知能力。能力映射的字段兼容性基于参考实现，实际 WorkBuddy 接受性、热加载和别名显示仍需在授权范围内实机确认，不以注释当实证。

### CodeBuddy CN 首轮字段合同

基线为本机 `/Applications/CodeBuddy CN.app` **4.12.4** 安装包静态代码；该本机版本已实机验证配置同步可用，字段投影仍以静态代码为依据。共享JSON合并及安全写入机制；独立字段投影固定 `vendor:user`、保留完整alias、完整本机Chat URL和本机Bearer。省略无消费证据的 `thinkingLevelMap` 与WorkBuddy内部能力包，不恢复 `onlyReasoning`，不改变上游协议转换。

模型路径为用户Home下 `.codebuddy/models.json`，项目同名模型和availableModels可覆盖；不因 `--user-data-dir` 就宣称模型文件隔离。CodeBuddy自带编辑界面重建当前条目可能丢owner；历史回执对应条目若归属丢失，预览拒绝覆盖/清理，不自动接管。仅停止管理始终保留文件；清理退出必须可证明归属。

## ADR-007（历史）：安全和演示

以下为旧 Node/Web 管理平面的安全方案。当前 Tauri 管理界面不监听 HTTP 管理端口、不使用登录链接、Cookie 或管理平面 CSRF；当前安全边界以 ADR-013 为准。

只绑定 `127.0.0.1`。管理端精确 Host 校验、同源 Origin/Fetch Metadata 检查、HttpOnly SameSite=Strict 会话 cookie + 写操作 CSRF。CLI 只输出带一次性 bootstrap token 的本机 URL；交换后用 history.replaceState 清 URL。推理端独立 Bearer token，存凭据库、IPC 下发，不允许浏览器读取。demo token 与真实凭据严格隔离，demo 网关只访问创建的 mock 上游。

默认 `pnpm start` 为正常模式，使用持久化 SQLite 和系统凭据库；`--real` 保留为兼容写法。启动会同时拉起管理页和网关子进程，但不请求上游，不读写 WorkBuddy 模型文件；写入仍须单独确认同步。网关端口被占用时管理页保留，启动提示会说明失败；`--no-gateway` 只启动管理页。`pnpm dev` 或 `pnpm start --demo` 才启用隔离演示：临时目录、演示上游、演示 Provider 和模型，不使用真实配置或系统凭据。`--production` 只选择已构建的界面。

`BUDDYMUX_DIAGNOSTICS=1` 时网关向终端输出按 `x-buddymux-request-id` 关联的结构化摘要：协议与路径、上下游状态和结束原因、字段/消息类型/内容块计数以及工具形状；不记录正文、秘密或地址。它只用于定位协议转换和上游失败，不替代真实客户端验收。

## ADR-008（历史决策，生命周期语义仍有效；实现已迁移至 Rust）：服务生命周期状态机与恢复点

本 ADR 的进程图、实现描述和命令均属于旧 Node 服务，不是当前 Tauri APP 的操作方式。只有恢复点、期望状态及主动停止/自动恢复等产品语义继续有效，并已迁移到 Rust；现行实现以 ADR-013 为准。

### 状态定义（历史实现模型）

以下“服务/网关”进程拆分描述属于旧 Node 实现。当前 Tauri 版本由 Rust Host 管理进程内网关；状态名称和主动停止/异常恢复语义保留，但具体进程拓扑以 ADR-013 和当前实现为准。

「服务」指管理进程（未来由 launchd 托管），「网关」指其 fork 的子进程。网关状态沿用 `stopped / starting / running / stopping / error`；服务层面只有运行与退出，服务退出时网关随 IPC 断开自行停止（受测行为）。

### 恢复点（restore point）

SQLite 单行表 `restore_point(id=1, version, definitions)`。**每次成功应用后写入**——显式应用、运行中保存的自动应用、显式启动、无恢复点时的首次启动，四者共用同一条写入路径；写入内容是当次成功生效的完整定义与版本号。定义侧不含秘密（凭据在系统凭据库，恢复点只有 credentialRef），恢复点落库不引入明文凭据。读取时经 `definitionsSchema` 校验，JSON 损坏或校验失败一律按「无恢复点」处理，不致命。

### 恢复语义（对齐路线图 §2）

产品模型中保存即应用是一体的动作，「同步到工具」是唯一需要用户单独确认的动作；不存在独立的「应用配置」前置步骤。当前 Tauri APP 的显式启动会启动 Rust Host 管理内核与进程内网关。

| 动作 | 行为 |
| --- | --- |
| APP 启动 / 故障自动恢复 | 有恢复点：按恢复点版本与定义启动网关，applied 标为恢复点版本（即使 saved 更大）。无恢复点（首次使用 / 恢复点损坏）：用当前保存配置启动，成功即建立恢复点。 |
| 显式启动（启动网关按钮） | 始终使用当前最新保存定义启动；成功后更新 applied 与恢复点。停止期间保存的修改因此会生效。显式启动是用户的明确意图，不受自动恢复点约束。 |
| 显式应用 / 保存后自动应用 | 加载最新保存定义，成功后更新恢复点并标 applied；失败保留保存结果与既有恢复点，configurationError 呈现原因。 |
| 恢复失败 | 凭据不可用、子进程启动失败等：报告原因，不静默切换到更新保存版本，不把未就绪标为可用。 |
| 主动停止网关 | 保持停止；服务重启或自启恢复不得擅自拉起，显式启动后才按恢复点恢复。 |

旧库升级兼容：已有 `applied` 版本号但无恢复点行（或损坏）时视为无恢复点，用当前保存配置启动；版本号本身不能证明对应配置内容，故不把它当作恢复点。

### 已知边界

- 运行中应用失败时，网关子进程内部是否保留旧配置由子进程实现决定；本轮不做运行中热回滚，恢复点只在成功应用时更新。
- `GatewayController.apply` 失败会将展示版本置空（现有行为）；恢复语义不受影响，但错误态版本显示有缺口。
- 目录锁只约束双方都支持锁的实例；首次切换新版本仍需先停旧实例。

### 三条数据流（现行语义；旧实现拓扑仅作历史背景）

1. **配置流**：Tauri 管理界面编辑 → Rust Host 写队列 → SQLite 事务全量替换（saved+1）→ 网关运行中自动构建快照并在进程内应用 → 回执后标 applied 并更新恢复点。
2. **推理流**：WorkBuddy/CodeBuddy → 网关 `/v1/chat/completions`（Bearer + alias 精确路由）→ 按 Provider 协议转换调用上游；不经过管理界面。
3. **同步流**：Tauri 管理界面显式预览/确认 → Rust 目标级投影写入客户端模型文件 → 回执记录；与保存、应用相互独立，同步成功不代表客户端已刷新。

## ADR-009（历史，托管方式已被 ADR-013 取代）：launchd 托管、期望状态与崩溃限次恢复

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

## ADR-010（历史，已作废）：桌面壳 spike（Electron，窗口+托盘）

选型：**Electron**。理由：现有主干是 TypeScript/Node/Web 管理台，桌面壳与现有技术栈同语言，托盘/窗口 API 成熟；Tauri 需 Rust 壳加 sidecar 打包 Node 运行时，Swift 原生壳通信与生命周期改动面最大（比较过程见 2026-11-23 会话记录）。 spike 验证通过后此决策升级为正式选型；跨平台仍按一套主体代码、平台差异收口在壳与脚本的原则执行。

职责边界：**壳不含业务逻辑**。它只做三件事——①窗口：加载管理台一次性登录链接（`login-url.txt`，变化时才重新加载，交换后靠会话 Cookie 复用；服务未运行时显示占位说明）；②托盘：服务状态展示（`launchctl print` 解析 pid）、打开管理台、启动服务（`kickstart`）、退出；③退出代理：`bootout` 后台服务（沿用 ADR-009 干净退出语义，不改自启偏好）再退出壳。服务状态/控制是 launchctl 的薄代理，与 `apps/cli/src/service.ts` 共用同一 label 与路径约定。

生命周期语义（对齐路线图方案 B）：关闭窗口=隐藏到托盘，服务不受影响；「退出 BuddyMux」=服务退出+壳退出，两步显式完成；单实例锁保证重复启动唤起已有窗口；macOS 隐藏 Dock（窗口+托盘一体）。

发布边界：**spike 不进本机服务发布包**——`apps/desktop` 不在 `tsconfig.release.json` include 与 `release-local.mjs` workspacePackages 清单中；electron 为 devDependencies，发布脚本 store 拷贝已过滤 `electron`/`@electron+*`，避免壳运行时二进制混入服务包。壳自身打包分发（签名/公证/dmg 或 app 目录）待 spike 验收后另行设计。

已知边界：托盘状态为事件推送（无轮询）；渲染进程无 Node 集成，仅加载本机管理台。

## ADR-011（历史，已被 ADR-013 取代）：桌面 APP 即服务（取代 ADR-009/ADR-010 的 launchd 托管路径）

**状态：采纳，覆盖阶段二可安装分发的服务托管方式。** ADR-009 的 `gateway_desired`、恢复点、网关崩溃限次恢复继续有效（产品语义，与托管方式无关）；其 launchd plist 安装/自启/崩溃重拉部分，以及 ADR-010 的「launchctl 薄代理」职责边界，被本 ADR 取代。前台 CLI `pnpm start` 保留给开发/排障，不再是日用前提。

### 决策

分发形态是「窗口 + 托盘」的桌面 APP。**服务由 APP 进程自己拉起**：Electron 主进程用自带的 Node 运行时直接启动管理服务（`startManagement`），网关仍是其管理的独立子进程。不引入 launchd、不另带一份 Node、不依赖用户机器已安装 Node。判定依据：

1. 可安装 APP 的一次安装必须自带服务运行时。Electron 45 内嵌 Node 24.22.3（实测 `node:sqlite` 可用，`>=22.13` 要求满足），再塞一份独立 Node 属重复且体积翻倍；让 launchd 指向 `.app` bundle 内路径在签名/公证与升级后脆弱。
2. 首次打开即启动服务：APP 启动时在主进程调用 `startManagement`（real 模式，数据与 WorkBuddy 路径沿用 `resolveRealPaths` 约定），从返回的 `runtime.url` 加载管理台；`login-url.txt`（0600）仍写入数据目录供重放。用户拿到 APP 后不需要执行任何 `service install`。
3. 登录自启用 Electron 的 `app.setLoginItemSettings`，只改开关；`app.quit()` 不改这个偏好。

### 生命周期语义（用户裁定）

- **关窗口** = 只关窗口：窗口 `close` 事件 `preventDefault` + `hide`，托盘留在菜单栏，管理服务与网关**都不受影响**。`window-all-closed` 不退出 APP。
- **任何「停」只由用户显式操作触发**：旧 Node 管理页曾提供 `/api/gateway/start|stop`；当前 Tauri APP 由管理窗口与托盘提供「启动网关 / 停止网关 / 退出 BuddyMux」操作。没有因关窗或窗口销毁而隐含停止网关的动作。
- **托盘「启动网关 / 停止网关」**：读写同一个 `ManagementService`，与 Web 管理页共享 `gateway_desired` 与恢复点；停止走 `stopGateway('user')`（写 `stopped`，重启后不擅自恢复），启动走 `startGateway()`（加载当前最新保存配置）。状态走**事件推送**：`GatewayController.setState()` 收口全部状态赋值，state/version/error 变化时通知监听方（`onStateChange` 构造注册 + `setOnStateChange` 动态注册，两个监听源各自隔离异常）；壳经 `ManagementService.setGatewayStatusListener()` 订阅后刷新托盘，退出时先注销监听再关库。无轮询——轮询曾是退出卡死（`Database is not open` 未捕获异常）的根源。
- **托盘「退出 BuddyMux」** = 停网关（`stopGateway('shutdown')`，不改期望状态）+ 停管理服务（`runtime.close()`）+ 退出壳。`before-quit` 统一收敛到这一个函数，避免重复退出逻辑；`quitAll` 幂等。

### 与旧 Web 管理页的一致性（历史）

托盘不是独立控制面，是同一 `ManagementService` 的第二个视图。网关状态、`gateway_desired`、恢复点、配置版本全部来自服务本身，Web 页与托盘看到的是同一份事实；`login-url.txt` 可重复交换令牌，使壳重启、服务重启、会话失效三种情况都能幂等重建会话（ADR-010「会话引导与壳生命周期适配」保留）。

### 已知边界

- 分发打包（签名/公证/dmg 或 app 目录）与升级、卸载流程不在本 ADR 的实现范围；本 ADR 只确立运行与生命周期契约，打包方案后续另行设计。
- 开发态桌面壳通过 workspace 依赖加载 `@buddymux/server`（Electron 运行时 + `tsx` loader）；发布态应使用编译产物并去掉 loader，具体随打包方案定。
- `apps/cli/src/service.ts` 的 launchd 命令保留但不再是分发路径，避免打断现有本机发布包用户；后续版本再评估移除。

## ADR-012（历史，已被 ADR-013 取代）：桌面 APP 打包（零新依赖的 .app 目录）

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

## ADR-013：纯 Rust + Tauri 全量重写（取代 ADR-010/011/012）

**状态：当前实现，已取代 ADR-010/011/012；ADR-009 的托管方式也不再是当前运行路径。** 用户裁定删除 Electron 壳与本地管理 HTTP 服务：Tauri 承载界面与托盘，系统 WebView 呈现；业务逻辑、SQLite、凭据、目标投影与网关协议转换全部用 Rust 重写；只保留网关服务（本机推理端点）。ADR-010（Electron 选型）、ADR-011（Node 进程内起服务 + HTTP 管理页）、ADR-012（Electron 打包）作废；ADR-008 的恢复点、期望状态和崩溃限次属于产品语义，按当前 Rust 实现保留并以现行代码为准。

### 决策

1. **Rust Host 为可靠性锚点**：`tauri::Builder` 掌管单实例、窗口生命周期（关窗隐藏、托盘常驻）、托盘（`TrayIconBuilder`）、退出编排；状态机与事件推送在 Rust 侧，前端不持有权威状态。
2. **无 HTTP 管理平面**：Tauri 打包 `apps/web/dist` 静态资源，前端通过 `#[tauri::command]` + `invoke()` 调用后端；删除 Fastify `/api/*`、bootstrap token、HttpOnly cookie、CSRF 整套机制。管理页不再监听端口。
3. **网关进程内化**：网关作为 Rust tokio task 监听回环推理端口，经 `Arc<Mutex<…>>` 与内核共享快照；不再 `fork()` Node 子进程和 Node IPC。恢复点、`gateway_desired`、崩溃限次恢复在新形态下保留语义。
4. **零轮询**：网关状态变化由状态机主动 `emit` 事件；托盘直接刷新，前端 `listen` 订阅。禁止 `setInterval`/递归 `setTimeout` 拉取状态。
5. **体积目标**：仅系统 WebView + Rust 二进制，去除 Chromium 与 Node 运行时，目标安装包 < 30MB（对比 Electron 269MB）。

### 安全边界

Tauri capabilities 只放行本 APP 命令；推理 Bearer 不进前端持久化。**2026-11-25 用户明确选择个人本机明文存储并要求合库**：桌面端 Provider API Key、自定义认证头和本机网关令牌存于 `buddymux.db` 的凭据表；Provider 定义、凭据变更及不再引用的旧凭据清理使用同一 SQLite 事务。恢复点只存引用，常规状态和配置导出不含凭据包。此决策取代 ADR-002 对桌面端的钥匙串约定；旧 TS CLI/server 仍使用系统凭据库。

`buddymux.db` 使用 DELETE 回滚日志、FULL 同步与 secure_delete；专用数据目录权限 `0700`、数据库及启动时已存在的 journal/WAL/SHM 权限 `0600`，拒绝末级符号链接。权限不是加密，secure_delete 不保证抹除文件系统快照、SSD 或备份；同用户进程仍可能读取密钥。数据库、SQLite 日志及数据库备份均为敏感文件，不得当作脱敏配置分享或加入诊断附件。备份前退出应用并停止写入，私下保留整个数据目录及必要的 SQLite 伴生文件。

现行桌面版本不迁移旧 `state.db` 或 `credentials.db`，不读取旧钥匙串，不修改这些旧数据。仅在全新实例初始化网关令牌；已有实例的令牌或当前配置、禁用 Provider、恢复点所需的凭据缺失或无效时明确报错，不轮换令牌或回退到旧存储。

删去 HTTP 后，Host/Origin/CSRF 防护不再适用于管理平面，但推理端点的 Bearer 校验、回环监听、上游失败脱敏继续保留。

### 2026-11-27 收尾：配置交换、归属恢复和异常数据

- **配置交换保留**：导入/导出用于迁移 Provider 与模型定义，不是网关运行前置条件，也不是完整备份；不含凭据、工具目标、回执或运行状态。定义仍含端点与模型信息，分享前检查。设置页通过只读 IPC 导出，工具路径和回执统一逐目标展示。
- **可确认的丢标记恢复**：补充 ADR-006 的拒绝策略。仅当本目标历史回执记录了模型 ID、文件中该 ID 唯一、`buddyMuxOwner`（托管归属标记）缺失/null/空串，且 URL 与本机网关凭据均匹配当前实例时，预览列出待恢复项；用户单独确认后才恢复并按本次投影更新/移除。不自动接管，没有回执、其他实例标记、畸形字段、重复 ID 或连接信息不匹配仍报脱敏冲突。普通更新、取消分配及清理都检查历史条目。备份保留修复前原文，提交持锁重核验文件摘要与归属证据。未知字段保留，托管字段仍以 BM 为准。客户端若同时改写连接信息或实例换端口，不在本轮恢复范围。
- **异常数据不降级**：Rust 仓储逐行读取完整集合；Provider、模型路由及目标结构化字段损坏时返回 `DATABASE_READ_FAILED`（数据库读取或内容校验失败），不跳行、不默认空能力/全选/无回执；定义替换前校验已有定义与目标，失败不进入替换事务。提示要求退出、备份后检查或恢复，不暴露 SQL、原始数据或凭据，不自动修库。这是读取/反序列化保护，不声称覆盖全部业务语义或替代 SQLite 完整性检查。

### 当前已知边界与门禁

P0–P4 范围见 [迁移方案](plans/2026-11-24-tauri-full-rewrite.md)；实际测试和打包记录见 [PROGRESS](PROGRESS.md)。MacBook 上的后台日用、托盘/窗口与核心 GUI 主流程已由用户实测验收；公开分发仍需完成 release DMG、正式签名、公证、升级、卸载及 Windows/Linux 适配等门禁。
