# BuddyMux v0.1 Implementation Plan

> 以下是首版历史计划，保留当时的能力接口与运行限制。已授权的能力识别增量、现行工程边界和后续验证分别以 [增量实施计划](plans/2026-11-20-model-capability-discovery.md)、[根目录 AGENTS](../AGENTS.md)、[GOAL](GOAL.md) 为准。

## 2026-11-21 多工具首轮开发准备（以此节为增量入口）

**本轮仅准备，不是实施完成声明。** 只读 Git 与源码核对时的基线为 `57f17cf`（main，19:27:47 +08:00），进入时工作区无未提交改动。实施前重新检查 HEAD 与工作区，若有变化，先复核差异再更新基线。用户本轮允许读取 Git 记录；不授权提交、切分支、worktree 或部署。本次没有运行测试、构建、类型检查、发布脚本或真实客户端；现有测试文件只证明有回归断言，不证明当前全量通过。

### A. 已吸收的提交与保留红线

- `fd9e730`：运行中定义保存自动更新网关、独立配置错误、投影等价时延续同步水位；同时撤回强制 `onlyReasoning`。不能只看 `3a4c46f` 的提交标题恢复错误思考策略。
- `71ce174`：本机独立运行包、编译态网关入口、按管理端口隔离 Cookie。
- `57f17cf`：真实数据目录锁、Provider UA 策略、真实 Key 编辑、独立暂存发布和失败保护。

| 保留项 | 当前实现证据（均为仓库相对路径） | 后续回归入口 |
| --- | --- | --- |
| Provider CRUD、稳定 code、精确 alias、路由独立启停；停用 Provider 不改旗下路由开关 | `packages/contracts/src/index.ts`、`packages/core/src/routing.ts`、`apps/server/src/service.ts` | `packages/core/test/core.test.ts`、`apps/server/test/service.test.ts` |
| API Key 真实回填，默认隐藏，框内显隐，直接编辑；未传保留、空串清除；读取失败阻止保存，关闭清内存 | `apps/web/src/components/ProviderDialog.vue:35–125,166–177`、`apps/server/src/service.ts:107–157`、`apps/server/src/app.ts:23–31` | `apps/server/test/app.test.ts:60`、`service.test.ts:204`、`apps/web/test/model.test.ts:146` |
| Key 与认证头整体存系统凭据库；新引用保存失败不破坏旧值；常规状态、导出无秘密；自定义头显式整体替换 | `packages/core/src/credentials.ts`、`apps/server/src/service.ts:117–157,315–337`、`apps/web/src/model.ts:127–138` | `apps/server/test/regressions.test.ts`、`service.test.ts`、`packages/core/test/core.test.ts` |
| Provider 出站 UA 目标随持久化/导入导出/快照保留；配置时覆盖入站 UA 与发现请求，未配置时透传非空入站 UA | `packages/contracts/src/index.ts`、`packages/core/src/repository.ts`、`apps/gateway/src/app.ts`、`apps/server/src/service.ts`、`apps/desktop/src-tauri/src/core/http.rs` | `packages/core/test/contracts.test.ts`、`apps/gateway/test/app.test.ts`、`apps/server/test/service.test.ts`、`apps/desktop/src-tauri/src/core/http.rs` |
| 运行中所有定义变更自动更新；失败保留已保存定义、显示配置错误，停止/错误时不自启；真实 IPC 回执后才标应用成功 | `apps/server/src/service.ts:64–90,275–312`、`apps/gateway/src/controller.ts:119–150` | `apps/server/test/service.test.ts:274–434`、`regressions.test.ts:38`、`apps/gateway/test/controller.test.ts` |
| 同步投影不需要上游秘密；Key/端点/UA 等不改变客户端投影时不应无端要求重写；已有待同步变化不能被等价修改抹去 | `apps/server/src/service.ts:60–78,301–312` | `apps/server/test/service.test.ts:436–464` |
| 模型发现显式发起、可取消；同端点刷新保留选项，跨端点证据失效；部分成功不重复提交；含本机 Ollama 详情发现 | `apps/server/src/service.ts:210–273`、`apps/web/src/components/DiscoverDialog.vue`、`apps/web/src/model.ts:72–119` | `apps/server/test/discovery.test.ts`、`apps/web/test/discovery.test.ts` |
| 能力逐字段来源、明确 false、未知/历史分离、仅提交修改字段、同值转手工；思考强度全选及派生默认值 | `apps/server/src/service.ts:170–200`、`apps/web/src/model.ts:140–202`、`components/RouteDrawer.vue` | `apps/server/test/service.test.ts:96–202`、`apps/web/test/model.test.ts:188–274` |
| WorkBuddy 完整 alias 同时作 id/name；已知字段按来源投影；不生成 onlyReasoning、不重置客户端思考偏好 | `packages/workbuddy-adapter/src/index.ts:50–90` | `packages/workbuddy-adapter/test/adapter.test.ts:23–105`；客户端偏好非本轮实机验证 |
| 安全增量合并：旧 owner、未知字段、对象/数组、非空白名单；同名非自有冲突拒绝；锁、备份、摘要复检和原子替换 | `packages/workbuddy-adapter/src/index.ts:11–47`、`src/sync.ts:26–62` | `packages/workbuddy-adapter/test/adapter.test.ts:112–252` |
| Chat 透传和 Responses 上游转换，包括函数工具、流式、200 内失败/空输出；取消、超时、排空、在途快照隔离、脱敏结构化错误与诊断 | `apps/gateway/src/{app,protocol,controller,index}.ts` | `apps/gateway/test/{app,protocol,lifecycle,controller}.test.ts` |
| 真实数据目录生命周期锁（realpath 归一）、稳定 installation/token、迁移前私密备份、demo 与真实数据隔离 | `apps/server/src/{index,data-lock}.ts`、`packages/core/src/repository.ts` | `apps/server/test/{runtime,data-lock,regressions}.test.ts`、`packages/core/test/core.test.ts` |
| 回环/Host/Origin/Fetch Metadata/会话/CSRF/no-store；按端口隔离 Cookie；前端写队列与回执协调、轮询不覆盖较新写入 | `apps/server/src/{security,app}.ts`、`apps/web/src/{api.ts,App.vue}` | `apps/server/test/app.test.ts`、`apps/web/test/{api,mutation,state,conflict}.test.ts` |
| 黛蓝明暗与跟随系统、首屏初始化、浮层继承、Reka 行为组件、窄屏、脏表单保护、设置内脱敏 Bearer 与复制、无秘密增量导入导出 | `apps/web/src/{appearance.ts,theme.css,styles.css}`、`apps/web/index.html`、`apps/web/src/components/{UiSheet,SettingsDrawer,RouteDrawer}.vue` | 纯表单及状态测试保留；视觉和键盘行为需后续浏览器验收，不能由旧截图证明 |
| 正常启动/隔离开发入口、端口冲突仍可管理、编译态子进程、独立可移动运行包；失败不覆盖旧版或污染源码构建目录 | `apps/cli/src/index.ts`、`apps/gateway/src/controller.ts:58–64`、`scripts/release-local.mjs`、`tsconfig.release.json` | `apps/cli/test/{cli,release-local}.test.ts`、`apps/server/test/{runtime,static,development}.test.ts` |

UA 的九种识别标签不是九种工具已接入；UA 白名单不是权限。当前没有已验证的 CodeBuddy UA 前缀，不能伪装成 WorkBuddy 或未经验证加标签。非空 UA 策略不匹配时回退自身 UA，是当前行为，应在真实接入时核对上游是否接受。

### B. 原型不是代码基线，以下差异必须处理

1. v2 HTML 的 Provider 表单只是样例，缺少真实 Key 编辑、UA 策略、认证头等现成功能；正式版应增量复用现有 Vue 表单，不能按 HTML 重写丢功能。主题和 Reka 不换回原生演示控件。
2. 当前仍是单目标 `workbuddy`、全局 `versions.synced` 和 `/api/workbuddy/sync`；目标级分配、diff、回执、退出管理和快捷更新只存在于原型，不得标已落地。
3. `ProviderDialog.vue:199`、`RouteDrawer.vue:124` 的“保存不会自动应用”过时；`ARCHITECTURE.md` ADR-005、`UI.md` 的历史常规应用步骤也与当前自动更新冲突。实现时更新对应文案与规范，不改变底层真实回执纪律。
4. 当前显式启动加载最新保存定义；ROADMAP 要求重启恢复最后成功配置，尚未实施。首轮多工具不顺带做后台恢复，也不能把当前行为写成已满足路线图；有关恢复的产品语义仍需在该阶段单独统一。
5. `onlyReasoning` 已撤回，不主动投影。但当前未知字段保留逻辑也不会保证清除外部文件已有的同名字段；本轮不扫描或清除真实文件，后续如需迁移应先预览、证明归属。
6. 新版不能凭版本号延续所有目标的同步记录。必须逐目标比较期望投影；内容等价不冒称已重新读过外部文件，定义变化与文件外部漂移分开显示。
7. 当前 `Repository.replace()` 会整体删重建 providers/routes。新增 target-route 关系若用外键，必须避免整表重建导致级联删掉分配；需显式事务维护及回归验证。
8. 新管理写接口要纳入 `apps/web/src/api.ts:59` 的 mutation 协调与 `parseAppState()` 校验；只加后端/页面会漏掉串行回执和轮询保护。
9. 若新增 workspace 包，`scripts/release-local.mjs` 的硬编码包清单与 `tsconfig.release.json` 的 include 同步更新；否则源码能用而本机包漏模块。不要生成运行包来代替这项源码审计。

### C. 首轮范围与技术建议（待实施前确认）

- 在当前 Vue/Node 双进程主体上增量扩展为 WorkBuddy + CodeBuddy；不重建工程、不复制 Provider 库；Codex、多 Key、自动轮询、账户接管、后台恢复不进本轮。
- 增加稳定 `ClientTarget`（工具、发行形态、作用域、配置位置、分配规则/所选路由）；逐目标期望投影与写入回执独立。持久化于现有 SQLite，元数据不含 token、API Key 或完整带凭据投影；必要摘要/回执信息按秘密安全边界设计。
- 初始化只从原 CLI 路径、安装身份和既有同步水位幂等迁移一个 WorkBuddy 目标，保留“全部启用”行为。迁移或启动不打开客户端文件；没有摘要证据的旧水位仅代表历史记录，不伪造已核对文件。
- 保留既有 WorkBuddy 字段投影/合并用例作为兼容护栏。抽取安全文件机制与 Buddy JSON 的共享部分，工具/版本字段映射独立，避免“换路径等于兼容”。旧 `/api/workbuddy/sync` 建议作为已有目标的薄兼容入口，不能持续复制第二套同步业务。
- 保存模型/Provider仍自动更新运行网关；保存目标/模型分配不改变推理快照或偷偷写文件。停用后的快捷更新来自真实逐目标差异，预览目标的全部差异，不只展示触发改动。
- 外部文件由显式预览/检查时读取；只读探测检查固定候选，多候选让用户选，手填不被替换。写前校验目标身份、路径、基线摘要和期望投影；同物理文件不重复认领。不存在路径与 realpath/链接别名的归一策略需在实施计划明确。
- 写入仍由管理服务单写编排；每目标锁/备份/回执；批量逐项报告，不以跨文件事务包装。清理只动可证明归属条目，保留退出时的外部配置。
- 现有 Provider/route 安全导出语义不变。首轮目标元数据只在当前机器持久化，不混入可移植 definitions 导出；尤其不能把绝对路径、本机 token 或同步回执随定义导入去接管别的机器。

### D. CodeBuddy 官方证据与首轮限制

核对时间 2026-11-21：
- 国内 IDE 官方指南：<https://www.codebuddy.cn/docs/ide/Features/models>。
- 国际 CLI 官方指南：<https://www.codebuddy.ai/docs/cli/models>。
- 两者均说明用户级 `~/.codebuddy/models.json`、项目级 `<project-root>/.codebuddy/models.json`；项目同 id 覆盖用户级，项目 `availableModels` 完全覆盖用户级。未配置或空列表代表显示全部。上述是文档证据，不是已安装版本的运行验证。
- 国内 IDE 文档列出 OpenAI Chat 完整路径，以及 id/name/vendor/apiKey、输入/输出上限、工具/图片/思考标记。国际 CLI 文档还出现 `api=openai-responses`、环境引用、相关模型等，不据此推定国内 IDE 同样消费。首轮维持下游 Chat 路径；不把上游 Responses 配置直接投影成客户端 Responses。
- 官方声明有自动热重载，但写入回执依旧只表示文件成功。首次接入需确认列表可见、完整 alias 实际路由和至少一轮工具调用；不定时器延迟 1 秒就伪造加载成功。
- 用户级首轮建议不主动接管任意项目的配置。提供项目覆盖排查提示；如需检查项目路径，先由用户指定，不遍历个人工程。IDE/CLI 若消费同一实际文件，只能一个配置目标；发行版字段是证据描述，不是凭空制造不同目录。
- CodeBuddy 的 reasoning 细项、未知字段/owner 容忍、真实 UA 仍须目标版本验证。只投影有证据的字段，不宣称推理强度/客户端偏好已等价兼容。
- **目标已于本轮确认：** 用户本机 `CodeBuddy CN.app`，标准位置 `/Applications/CodeBuddy CN.app`；只读 `Contents/Info.plist` 与 `Resources/app/product.json` 确认 CN IDE **4.12.4**、bundle `com.tencent.codebuddycn`。仅检查两个固定标准入口，未枚举应用目录，未读真实模型配置。安装包静态代码证实模型路径仍为 `.codebuddy/models.json`，不能由 `.codebuddycn` 应用数据目录反推；用户/项目合并、`vendor: user`、完整 Chat URL 和 `reasoning` 细项有静态消费证据。`thinkingLevelMap` 无消费证据，CodeBuddy 不投影。
- CodeBuddy UI 编辑当前模型会重建条目并丢失其 `buddyMuxOwner`。新版按历史回执识别归属丢失后拒绝覆盖/清理，不自动接管。`--user-data-dir` 不单独隔离此模型路径；本轮不启动客户端，不声称实机刷新或调用验证。

### E. 实施顺序与放行门槛

1. **先锁定兼容合同。** 确认目标版本；按上述基线把需保留断言映射到任务。准备阶段不运行测试，不以历史 53/53 或 131/131 作为当前全量通过证明。
2. **先写失败用例，再做数据与迁移。** 目标、分配、每目标回执和旧 WorkBuddy 幂等迁移；特别覆盖 `replace()` 后分配不丢、旧 owner/token/CLI 保留。备份先于升级，迁移失败不得部分提交。
3. **适配与安全写入。** 先保留 WorkBuddy 测试，再加 CodeBuddy 文档夹具，验证能力边界、外部同名、未知字段、白名单、空模型、损坏文件、文件变化和锁失败。新文件空分配不创建；已有受管内容归零需明确确认。
4. **管理 API 与前端闭环。** 将所有写动作接入双端队列与回执校验；加入工具工作区、分配、预览和停用快捷入口，复用当前 Provider/模型表单、主题与组件。旧工作流仍能同步，不让已有用户重新填凭据。
5. **按任务开展规格与代码质量两轮检查。** 只运行实施获准的隔离聚焦测试，收集当轮实际结果；未获准不 build/typecheck、不启动或切换真实发布包。新包入口先审计，真实发布由用户执行。
6. **最后才做目标版本实机验证。** 需要隔离数据/目标/专用 alias 和回环 mock，并确认客户端支持隔离；不能隔离时先停，不改真实原有条目。文件写入、列表可见、实际调用分别记证据。

准备完成后，用户确认本机 CodeBuddy CN 并要求继续；本轮进入增量实现。实现保留矩阵与 v2 讨论为依据，不重复选择本地 Web、双进程及跨平台主体。实际命令、隔离测试和未验证项以 `PROGRESS.md` 最新节为准；CodeBuddy 实机兼容尚未验收。

### F. 首轮实现收口与审查边界

- 沿用现有包，不新增 workspace：contracts 添加目标合同，core SQLite 持久化目标/回执；原 WorkBuddy 按原路径/owner 幂等迁移，删除目标后不会自动重建。分配关系独立于 definitions 导出，整表重建时保留稳定路由 ID，仅裁剪真正删除路由。
- 目标路径保存后固定；换路径用新增目标验证后退出旧目标。创建/预览/提交检查物理位置及重复认领，拒绝末级软/硬链接；macOS/Windows 对大小写/Unicode 变体保守拒绝重复认领（敏感卷可能保守误拒绝）。不创建缺失父目录，不读取任意项目配置。
- 预览令牌在服务内存保存 5 分钟且单次使用，绑定目标revision、路径、物理位置、期望投影和原文件摘要；提交前再次检查，网关IPC等待后再核对目录。文件写入与SQLite回执非跨资源事务，记账失败明确标记文件已写、需重新检查。
- GUI目标更新支持 `expectedRevision` 防过期草稿；模型侧分配只提交相对打开时快照的真实改变，不能用轮询后的新revision替旧草稿背书。逐目标独立更新，不承诺批量跨文件原子提交；批量预览/汇总UI本轮未实现。
- HTTP兼容 `/api/workbuddy/sync` 复用同一预览提交路径，必须携带已确认的 `approvalId`，不再允许无批准写文件。服务内部无参调用保留旧测试调用合同，但不绕过路径校验和文件摘要检查。
- 不存在文件且模型为空禁止创建；已有托管模型归零明确勾选确认。新目标保存仅元数据，自动探测为固定推荐位置的只读检查，不自动替换手填。停止管理保留外部文件；清理后退出仅处理可证明归属条目。
- CodeBuddy采用 `vendor:user`，已知字段保留明确false、完整alias、本机token及完整Chat地址；不继承WorkBuddy的thinkingLevelMap/buddyMuxCapabilities，不恢复onlyReasoning。UA保持既有规则，不擅自添加未经验证的CodeBuddy自然UA前缀。

---

> **For agentic workers:** Use subagent-driven-development to implement this plan task-by-task. Steps use checkbox syntax for tracking. 本目录无 Git，用户禁止自动 Git 写操作；因此审查采用源码清单与测试证据，不创建 worktree/commit。

**Goal:** 交付可在隔离演示环境中运行的本地多 Provider 管理、Chat 代理及 WorkBuddy 配置投影首版。

**Architecture:** 管理服务单写 SQLite、持有凭据与同步文件，子进程使用版本化内存快照代理请求。Vue 管理台和 API 同源；演示环境完全隔离真实配置与上游。

**Tech Stack:** Node >=22.13、TypeScript/tsx、pnpm workspace、Fastify、node:sqlite、@napi-rs/keyring、Zod、Vue 3、Vite、Element Plus、Commander。HTTP 上游采用 Node 内置 fetch（Undici 实现），避免重复传输栈。

## Global Constraints
- 只在 `/Users/mac/WorkBuddy/BuddyMux` 创建工程，不 clone/worktree，不执行任何 Git 写操作、部署、build 或 typecheck。
- 只运行聚焦 node:test 简测；测试不调用真实上游、不读写真实 WorkBuddy 配置、不操作真实系统凭据库。
- 初始方案曾默认 demo；现行启动方式见 README：日常 `start` 为正常模式，开发与 `--demo` 仍使用临时数据目录、演示上游和内存凭据。正常模式系统凭据不可用时不明文降级。
- code 与显示名分离，alias 精确匹配；只有 enabled 表达启用即发布，saved/applied/synced 分离。
- 首版 Chat Completions；Responses/default/auto/fallback/守护后置。
- 管理端与网关只绑定 127.0.0.1；管理 API 需 Host/Origin/会话/CSRF，推理需独立 Bearer。
- 不记录秘密、提示词、上游错误正文；配置投影不携带上游秘密。

## 文件责任与接口

`packages/contracts/src/index.ts`：Zod输入模式与公共TS类型。
```ts
interface Provider { id: string; code: string; name: string; endpoint: string; enabled: boolean; credentialRef: string | null; headerNames: string[]; hasCredentials: boolean }
interface Capabilities { contextWindow: number | null; maxOutputTokens: number | null; inputModalities: string[]; outputModalities: string[]; tools: boolean; reasoning: boolean; reasoningEfforts: string[]; canDisableReasoning: boolean }
interface ModelRoute { id: string; providerId: string; modelCode: string; upstreamModelId: string; name: string; alias: string; enabled: boolean; capabilities: Capabilities }
interface Definitions { providers: Provider[]; routes: ModelRoute[] }
interface Versions { saved: number; applied: number | null; synced: number | null }
interface CredentialBundle { apiKey: string; headers: Record<string, string> }
interface CredentialStore { get(ref: string): Promise<CredentialBundle | null>; set(ref: string, value: CredentialBundle): Promise<void>; delete(ref: string): Promise<void> }
interface RuntimeSnapshot { version: number; token: string; providers: Array<Provider & { credentials: CredentialBundle }>; routes: ModelRoute[] }
```
Provider对浏览器的JSON必须移除credentialRef。能力字段只描述/投影，不在代理阶段注入非标准参数。CredentialStore 真/演示实现共用接口，但演示永不用于 real。

`packages/core/src/{repository,credentials,routing,errors}.ts`：数据事务、凭据适配、路由快照与安全错误；`packages/core/test/` 测试。
```ts
class Repository {
  constructor(path: string);
  definitions(): Definitions;
  versions(): Versions;
  replace(definitions: Definitions): number; // validate + transaction + saved++
  markApplied(version: number): void;
  markSynced(version: number): void;
  installationId(): string;
  close(): void;
}
function buildSnapshot(defs: Definitions, version: number, token: string, store: CredentialStore): Promise<RuntimeSnapshot>;
function resolveRoute(snapshot: RuntimeSnapshot, alias: string): { provider: RuntimeSnapshot['providers'][number]; route: ModelRoute };
```

`packages/workbuddy-adapter/src/{index,sync}.ts`：纯配置投影与文件同步。
```ts
function projectConfig(input: unknown, entries: Record<string, unknown>[], owner: string): unknown;
function createEntries(snapshot: RuntimeSnapshot, owner: string, gatewayBaseUrl: string): Record<string, unknown>[];
function syncConfig(path: string, entries: Record<string, unknown>[], owner: string): Promise<{ backupPath: string | null; count: number }>;
```

`apps/gateway/src/{app,index,controller}.ts`：纯app/子进程入口/父进程控制器；`GatewayController({port})` 提供 async `start(snapshot)`, `apply(snapshot)`, `stop()`，`status()` 返回 `{state:'stopped'|'starting'|'running'|'stopping'|'error',version:number|null,port:number,error:string|null}`。测试用 port=0 支持动态端口。IPC `ready/applied/stopped/error` 带 requestId，父进程等待回执，超时/exit拒绝pending；默认排空5秒。

`apps/server/src/{app,service,security,mock,index}.ts`：管理API/业务服务/会话防护/mock/启动。`createManagementApp({service,origin,bootstrapToken,webRoot?,development?})` 返回Fastify。服务方法对UI只返回公共状态。API约定：
- GET `/api/session?bootstrap=...` 交换一次性token，set cookie，返回 `{csrfToken}`；已登录GET返回同结构。
- GET `/api/state` → `{mode,providers,routes,versions,gateway,workbuddy:{path,lastBackup,lastError,clientRefresh:'unverified'},lastError}`。
- POST `/api/providers` / PUT `/api/providers/:id` → Provider input（code创建后不可改、name/endpoint/enabled/apiKey可选/headers可选），空密钥不抹旧值；删除用 DELETE。
- POST `/api/providers/:id/discover` → `{models:[{id:string}]}`。
- POST `/api/routes` / PUT `/api/routes/:id` → `{providerId,modelCode,upstreamModelId,name,enabled,capabilities}`；DELETE同路径。
- POST `/api/gateway/start`、`/stop`、`/apply`、POST `/api/workbuddy/sync` 均返回最新state。
- POST `/api/export` → 无秘密 definitions JSON（不导出credentialRef）；POST `/api/import` → 从相同安全格式导入（凭据需重填、不覆盖现有定义、碰撞拒绝）。
错误统一 `{error:{code,message}}`，不暴露异常stack/路径外的敏感上下文。写操作请求头 `x-csrf-token`。API响应不含上游 key、头值、本机网关token。

管理业务服务把所有变更与 start/apply/stop/sync/import 放在同一异步串行队列；进入队列后才读取当前定义与版本，避免凭据库 await 期间读取旧快照后覆盖并发保存。每次外部回执记录它实际使用的版本，不在 await 后重新取最新版本冒充已应用/同步。同步投影不读取上游凭据，只使用定义和本机网关 token。删除 Provider 级联移除其路由，但只在随后应用/同步时影响运行与文件。发现模型请求设超时、关闭redirect并校验响应格式；演示模式强制改写/限制到本次 mock endpoint，不接受表单引入真实网络请求。

`apps/web/src/{App,main}.vue/ts` 与 `components/{ProviderDialog,DiscoverDialog,RouteDrawer,StatusStrip}.vue`、`api.ts`、`styles.css`：按 `docs/UI.md` 实现，不伪造后端成功；bootstrap交换后清理URL，轮询state可取消，错误可重试；动作后重新取state。

`apps/cli/src/index.ts`：Commander start（默认demo）/doctor；管理进程前台常驻；打印一次性登录URL；无 shell 平台绑定。

## Task 1：核心与配置投影
- [ ] 建立workspace/package.json/tsconfig基础配置，安装依赖使用 `--ignore-scripts`；不触发编译。
- [ ] 先写node:test：同upstream不同alias正确路由、禁用路由拒绝、持久化重开/版本事务、能力验证、owner增量合并/冲突/unknown字段、空白名单保留、临时文件备份/锁；先观察失败，再实现。
- [ ] 实现上述contracts/core/workbuddy-adapter接口；凭据库真实实现动态加载，测试只注入内存store。
- [ ] 聚焦测试命令 `pnpm exec tsx --test packages/core/test/*.test.ts packages/workbuddy-adapter/test/*.test.ts`（通过程序化测试清单避免平台shell通配差异）。代码审查记录在 PROGRESS.md。

## Task 2：Chat代理与进程生命周期
- [ ] 先写node:test，使用本机mock：上游model改写/tools与扩展字段/鉴权透传、SSE原样/取消、错误脱敏、Bearer拒绝、禁用、停止排空、子进程ready/apply/stop。
- [ ] 实现gateway app/index/controller；请求不逐次查DB；snapshot切换不改变在途请求捕获版本；停止期间拒绝新请求。
- [ ] 运行聚焦gateway测试，完成规格/质量审查。

## Task 3：管理服务与CLI
- [ ] 先写node:test：Provider与route CRUD/稳定code/删除依赖、凭据不回显与失败不覆盖、mock发现、独立三态版本、临时配置同步、Host/Origin/无会话/CSRF拒绝。
- [ ] 实现 service/app/security/mock/index 与 CLI；默认demo隔离，real启动不自动写WorkBuddy，真实路径需UI显式同步。
- [ ] 同源开发页面通过Vite middleware（不是build）供手动预览，生产dist由Fastify静态托管；没有dist时明确开发模式。不执行生产构建。
- [ ] 运行聚焦测试，检查API契约和退出资源释放。

## Task 4：Web界面与交付
- [ ] 先为纯界面状态选择/能力表单序列化写轻量行为测试，之后实现UI；避免为静态文案写源码匹配测试。
- [ ] 按UI规范实现Provider编辑、发现多选、手填route、能力配置、独立发布/启用、网关控制与同步/导入导出、三态错误。
- [ ] 独立审查规格与质量，修复重要问题；适度使用开发服务器预览检查，不运行build/typecheck。
- [ ] 写 README.md 与 PROGRESS.md：命令、临时/真实路径、安全边界、测试证据、未验证项；更新GOAL实际状态，不冒称全部真实验收完成。
