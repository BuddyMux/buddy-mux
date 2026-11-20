# BuddyMux v0.1 Implementation Plan

> 以下是首版历史计划，保留当时的能力接口与运行限制。已授权的能力识别增量、现行工程边界和后续验证分别以 [增量实施计划](plans/2026-11-20-model-capability-discovery.md)、[根目录 AGENTS](../AGENTS.md)、[GOAL](GOAL.md) 为准。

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
