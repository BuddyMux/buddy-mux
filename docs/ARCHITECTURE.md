# 架构与边界

## ADR-001：本地 Web + 双进程
管理服务持有 SQLite、凭据访问、模型发现、WorkBuddy 配置写入和 Web 静态托管。网关是 `fork()` 子进程，只有收到版本化完整快照后才接受推理请求；IPC 确认后才更新 appliedVersion。浏览器关闭不退出管理服务；总开关只控制网关。管理退出时停止子进程；父进程断开时子进程自停。

源码按 pnpm workspace 分层：`apps/{web,server,gateway,cli}`，`packages/{contracts,core,workbuddy-adapter}`。脚本不依赖 POSIX shell，路径/权限/凭据封装在核心边界。

## ADR-002：SQLite 主存 + 系统凭据库
使用 Node 22.13+ 内置 `node:sqlite`，避免 SQLite 原生依赖安装时触发编译。此 API 在 Node 22 为实验状态，启动警告需如实说明。SQLite 存业务定义与 saved/applied/synced 版本；单写者为管理进程。凭据通过 `@napi-rs/keyring` 预编译绑定放系统凭据库，Linux 强制 Secret Service，禁止静默回退到不持久化的内核 keyring。演示模式使用明确标识的内存凭据，绝非真实模式降级。

Provider 凭据包 `{apiKey, headers}` 整体存系统凭据库；DB 只存 credentialRef/headerNames/hasCredentials。每次变更采用新凭据引用，DB 保存失败清理新引用，成功后再清旧引用；失败不得破坏旧业务定义。浏览器只见布尔状态与头名，不得回显 key/头值。

## ADR-003：路由与能力
code 使用 `[A-Za-z0-9][A-Za-z0-9._-]*`，区分大小写；Provider code 创建后固定。alias 为 providerCode/modelCode，完整字符串唯一、精确查表，不按 `/` 再拆。modelCode 与 upstreamModelId 独立，后者允许包含 `/`。显示名可改。

能力字段为 `contextWindow`、`maxOutputTokens`、`inputModalities`、`outputModalities`、`tools`、`reasoning`、`reasoningEfforts`、`canDisableReasoning`。增量设计按字段择优：手工覆盖 > 已保存 Provider `/models` 的有效显式声明（包括 `false`，不把缺失、空值或类型错误当作否定）> 带出处的本地目录精确上游 ID 匹配 > 未知。缺少一个字段不能抹去其他有效字段。既有路由在发现、启动、应用与同步时均不被自动重算。

目录随源码维护，按完整区分大小写的 ID 查表，不用命名、前缀、截短 ID 或 alias 猜测。模型列表解析只投影允许的类型化元数据，不回显原始正文；不发送额外推理请求、不访问远程能力目录，也不把凭据交给其他端点。能力只作描述和同步投影，不改变网关透传行为；声明和目录默认都不是实测结果。

## ADR-004：协议透传
endpoint 为 OpenAI 兼容 API 基础地址（如 `https://example.test/v1`）；模型发现统一追加 `/models`。下游只暴露 `/v1/chat/completions`。上游协议按 Provider.protocol 分支：

- `chat`（默认）：调用地址追加 `/chat/completions`，仅改写请求 model 为 upstreamModelId，透传 tools/tool_choice、stream_options、thinking 等剩余 JSON 字段；SSE 字节透传，不缓冲完整响应。
- `responses`：调用地址追加 `/responses`，`apps/gateway/src/protocol.ts` 把下游 Chat 请求转成 Responses（system→instructions、messages→input、tools/tool_choice 展平、max_tokens→max_output_tokens、显式 reasoning effort），再把 Responses 响应转回 Chat（output 文本/function_call 聚合、usage 改名、model 回填 alias）；流式用 TransformStream 解析 Responses SSE，把 output_text/refusal/function_call 增量转成 Chat chunk，仅在上游 `response.completed` 后补 `[DONE]`。HTTP 200 中的 `failed`、`cancelled`、`error` 与空输出会分类为 502，不会伪装成空成功；首字节后失败会中断下游连接而不混入 JSON。未覆盖的 Responses 高级字段不向下游透传。未接真实上游，仅隔离 mock 验证。

两种协议都：下游断开取消上游；禁自动跳转，防带密钥跨域。错误仅返回稳定脱敏信息，不把上游正文或系统凭据异常直接回显。停止时关闭新请求入口，排空在途，截止时间到后 abort。

## ADR-005：三阶段状态
业务变更事务递增 savedVersion；应用快照只在子进程回执后更新 appliedVersion；WorkBuddy 文件原子替换后更新 syncedVersion。修改默认不自动写 WorkBuddy，用户显式点击“同步 WorkBuddy”，投影范围是全部已启用路由（只有 `enabled`，启用即发布）。网关运行时可以显式“应用配置”。停止网关不会清除启用状态/文件条目；关闭状态下 applied 不等同在线。同步后 UI 仍提示客户端刷新未验证。

## ADR-006：WorkBuddy 投影
投影条目使用 `id/name/vendor/url/apiKey` 与能力字段；`id` 与 `name` 都使用完整 alias（例如 `xingchi/gpt-6.1-sol`），保证客户端下拉直接显示路由坐标，不再出现“上游名:alias”的重复文案。url 是完整本地 `/v1/chat/completions`，apiKey 是本机网关 token（不是上游 key），owner 字段 `buddyMuxOwner` 值为安装实例 ID。只替换当前 owner 条目，同 alias 非自有项拒绝覆盖；自有条目未知字段保留；未知顶层/非自有条目保持。数组输入保持数组形态，对象保留对象形态。availableModels 缺失或空不创建白名单；非空白名单增减当前 owner ID。

文件写入用侧车 `wx` 锁、写前原始内容摘要比对、备份、0600 临时文件、同目录 rename 替换。锁不强制破除；外部编辑并不遵守本工具锁，因此摘要检查不能消除最后检查到 rename 间的所有外部竞态，此限制需公开。同步失败不标记成功，恢复由用户重试或手动选择备份；不自动覆盖还原。文件与备份虽然没有上游 key，但有本机网关 token，应作为私密文件保管。空文件与 BOM 空白按首启空配置处理，非空无效 JSON 拒绝覆盖。

带新能力来源的路由仅投影已知字段（保留明确 `false`，省略未知可选支持标记）；无来源的历史路由不重算能力。2026-11-21 用户确认客户端策略：已知 `reasoning=true` 的条目同步 `onlyReasoning: true`，使 WorkBuddy 仅提供开启思考模式；明确不支持或未知不输出此字段，重新同步会清掉旧自有值。此为客户端使用策略，不改写 SQLite 内真实的 `canDisableReasoning` 能力，也不向网关注入参数。`defaultEffort` 仅表示开启时的强度，不是默认开关；已安装客户端代码的模型选项转换、去重与输入框开关均已只读核对。界面实际刷新、真实请求效果仍需用户验收，不把写入成功当作客户端已应用。

## ADR-007：安全和演示
只绑定 `127.0.0.1`。管理端精确 Host 校验、同源 Origin/Fetch Metadata 检查、HttpOnly SameSite=Strict 会话 cookie + 写操作 CSRF。CLI 只输出带一次性 bootstrap token 的本机 URL；交换后用 history.replaceState 清 URL。推理端独立 Bearer token，存凭据库、IPC 下发，不允许浏览器读取。demo token 与真实凭据严格隔离，demo 网关只访问创建的 mock 上游。

默认 `pnpm start` 为正常模式，使用持久化 SQLite 和系统凭据库；`--real` 保留为兼容写法。启动会同时拉起管理页和网关子进程，但不请求上游，不读写 WorkBuddy 模型文件；写入仍须单独确认同步。网关端口被占用时管理页保留，启动提示会说明失败；`--no-gateway` 只启动管理页。`pnpm dev` 或 `pnpm start --demo` 才启用隔离演示：临时目录、演示上游、演示 Provider 和模型，不使用真实配置或系统凭据。`--production` 只选择已构建的界面。

`BUDDYMUX_DIAGNOSTICS=1` 时网关向终端输出按 `x-buddymux-request-id` 关联的结构化摘要：协议与路径、上下游状态和结束原因、字段/消息类型/内容块计数以及工具形状；不记录正文、秘密或地址。它只用于定位协议转换和上游失败，不替代真实客户端验收。
