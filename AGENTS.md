# BuddyMux 工程协作说明

## 工作范围与操作门禁

- 唯一工程根：`/Users/mac/WorkBuddy/BuddyMux`。项目命令、源码、构建产物和测试计划只面向 BuddyMux；测试或演示可使用专门创建的系统临时夹具，不读写其他项目或用户配置。不触碰 Teld（包括读写、命令、构建、类型检查、测试和进程操作）。
- 依赖由用户安装。代理不运行安装、更新、重建、批准安装脚本或替代链接/复制依赖，也不走 pnpm 自动安装路径；缺依赖或工具不可用就停下并说明。
- BuddyMux 允许聚焦测试、build、typecheck；不能把授权当成已经运行或通过。文档任务不运行它们。不执行 Git 的提交推送等操作或部署（git 提交、推送除非获得明确授权）。
- 默认使用 mock 回环上游、内存凭据、隔离的 SQLite 与 WorkBuddy 夹具。真实 WorkBuddy 仅限本轮明确指定的测试项：使用隔离数据目录生成的专用测试 owner、唯一测试 alias 与本机回环 mock；优先用隔离客户端配置。不得使用真实 Provider 密钥，不得更改原有条目或复用现有安装 owner；无法隔离或保留原有内容就停下。当前文档工作不打开、同步、恢复或改动真实文件。
- 仅记录实际执行的命令、结果和未验证项，不复制密钥、原始上游错误正文或本机 token 到文档、测试和日志。

## 源码导航

| 路径 | 责任 |
|---|---|
| `apps/web/src/` | Vue 管理台，API 客户端、页面、发现/能力编辑组件与纯表单逻辑 |
| `apps/server/src/` | 管理 API、SQLite 单写编排、上游发现、会话/CSRF、演示上游与运行装配 |
| `apps/gateway/src/` | 独立网关进程、IPC 控制器、运行快照和 Chat Completions 透传 |
| `apps/cli/src/` | `doctor` 只读诊断；旧 `start` / `service` 仅给出停用提示 |
| `apps/desktop/src-tauri/src/` | Tauri 桌面 APP（迁移中，ADR-013）：Rust Host 可靠性锚点（`lib.rs` 装配、`tray.rs` 托盘、`commands.rs` IPC、`core/` Rust 业务内核）；`apps/web` 是打包界面，经 `invoke()` 调用命令、经事件订阅刷新，无 HTTP 管理页 |
| `packages/contracts/src/` | Zod 校验及共享请求/状态/快照 TypeScript 类型 |
| `packages/core/src/` | SQLite 仓库、凭据接口及实现、路由快照和安全错误 |
| `packages/workbuddy-adapter/src/` | WorkBuddy 配置投影和 owner 合并、锁、备份与原子替换 |
| `docs/` | 产品路线图、目标、架构、UI、历史方案、增量计划和实际验证记录 |
| `apps/{web,server,gateway,cli}/test/`、`packages/{core,workbuddy-adapter}/test/` | `*.test.ts` 单元/集成测试；contracts 用例在 `packages/core/test/contracts.test.ts` |
| `scripts/test.mjs` | 从 BuddyMux 根收集测试，也接受显式的仓库内测试文件路径 |

源码与运行数据分开：`node_modules/` 属于用户管理的依赖，`apps/web/dist/` 是生成物，不作为源码编辑。桌面端使用 `buddymux.db`，其中含凭据；旧数据库、工具配置及其锁和备份也属于运行数据。安装 ID 与本机 token 不写入源码。桌面测试使用隔离目录，不使用真实路径。

## 变更入口

先读 `docs/GOAL.md` 和 `docs/ARCHITECTURE.md`；后台日用、重启语义和可安装分发以 `docs/ROADMAP.md` 为产品范围；界面改动读 `docs/UI.md`。能力识别以 `docs/plans/2026-11-20-model-capability-discovery.md` 为实施入口，`docs/PLAN.md` 保留初始方案背景。实际验证、限制和结果写入 `docs/PROGRESS.md`，不把历史验证当作当前结果。保持完整 alias 精确匹配、能力来源判断、自动更新网关的真实回执、逐工具预览/确认写入及启用与模型分配分离的边界；不把历史全局synced水位当作多工具已写入。
