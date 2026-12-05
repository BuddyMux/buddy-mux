# 纯 Rust + Tauri 全量重写迁移方案

- 日期：2026-11-24
- 分支：`refactor/tauri-app`（用户已创建，当前工作区）
- 决策来源：用户裁定「省掉本地 web 服务托管管理页面，只保留网关服务，没有管理页面服务了，没有 electron desktop 了」+「纯 Rust 全量重写」
- 架构地位：本方案落地后取代 ADR-010/ADR-011/ADR-012，见 ADR-013

## 1. 目标终态

| 维度 | 迁移前 | 迁移后 |
| --- | --- | --- |
| 桌面壳 | Electron 45（内嵌 Chromium，APP 269M） | Tauri 2 + 系统 WebView（目标 < 30M） |
| 业务内核 | TypeScript/Node（`apps/server` + `packages/*`） | Rust（`apps/desktop/src-tauri/src/core`） |
| 管理界面传输 | Fastify HTTP `/api/*` + bootstrap/cookie/CSRF | Tauri IPC `#[tauri::command]` + `invoke()` |
| 页面加载 | WebView 请求 `http://127.0.0.1:port` | Tauri 打包静态资源（`frontendDist`），无管理 HTTP 服务 |
| 网关服务 | Node `fork()` 子进程 + Node IPC | Rust tokio task，进程内，仍监听本机 `127.0.0.1:12322` |
| 托盘状态 | Electron 事件推送（已无轮询） | Rust 状态机直接刷新托盘 + `emit` 推送前端（零轮询） |
| 持久化 | `node:sqlite` + `@napi-rs/keyring` | `rusqlite` + `keyring`（macOS Keychain） |

不变的产品语义（ADR-008/009 保留）：恢复点、`gateway_desired`、显式启动加载最新保存、崩溃限次恢复、保存即应用、凭据不落明文、目标级预览/确认写入。

## 2. 目录结构

```
apps/desktop/
├── package.json                    # tauri 脚本（替换 electron）
├── src-tauri/
│   ├── Cargo.toml
│   ├── build.rs
│   ├── tauri.conf.json             # frontendDist 指向 web/dist，无 devUrl
│   ├── capabilities/default.json   # 最小权限
│   ├── icons/                      # app 图标
│   └── src/
│       ├── main.rs                 # 入口 + tauri::Builder
│       ├── state.rs                # AppState：内核 Mutex + 窗口引用
│       ├── events.rs               # 事件名常量 + emit 辅助
│       ├── tray.rs                 # TrayIconBuilder + 菜单 + 事件驱动刷新
│       ├── commands.rs             # #[tauri::command] 全集（对齐旧 HTTP 路由）
│       └── core/
│           ├── mod.rs
│           ├── models.rs           # serde 数据结构（对齐 contracts）
│           ├── errors.rs           # AppError + public_error 脱敏
│           ├── repository.rs       # rusqlite：providers/routes/state/restore_point/targets
│           ├── credentials.rs      # keyring：凭据包 get/set/delete
│           ├── routing.rs          # 快照构建 + alias 精确路由
│           ├── service.rs          # ManagementService 等价物（串行队列/版本链/恢复点）
│           ├── targets.rs          # WorkBuddy/CodeBuddy 投影 + 锁/备份/原子替换
│           └── gateway.rs          # 进程内网关：axum + chat/responses 转换 + 状态机
├── assets/                         # 托盘模板 PNG（复用现有 Lucide network 图）
└── src/                            # 保留作迁移期参考，完成后清空
```

`apps/web` 保留 Vue 管理台源码，但 `api.ts` 传输层从 fetch 换成 `invoke()`；不再请求 `/api/*`，不再有 session/CSRF/轮询。

## 3. IPC 命令契约（对齐旧 HTTP 路由）

中文名列即用户要求的方法业务中文名。

| 中文名 | command | 旧路由 | 入参 | 返回 |
| --- | --- | --- | --- | --- |
| 读取状态 | `get_state` | GET /api/state | — | AppState |
| 读取网关令牌 | `gateway_token` | GET /api/gateway/token | — | `{token}` |
| 读取 Provider 密钥 | `provider_api_key` | GET /api/providers/:id/api-key | id | `{apiKey}` |
| 创建 Provider | `create_provider` | POST /api/providers | ProviderInput | AppState |
| 更新 Provider | `update_provider` | PUT /api/providers/:id | id, ProviderUpdate | AppState |
| 删除 Provider | `delete_provider` | DELETE /api/providers/:id | id | AppState |
| 发现模型 | `discover_models` | POST /api/providers/:id/discover | id | `{endpoint, models}` |
| 创建路由 | `create_route` | POST /api/routes | RouteInput | AppState |
| 更新路由 | `update_route` | PUT /api/routes/:id | id, RoutePatch | AppState |
| 删除路由 | `delete_route` | DELETE /api/routes/:id | id | AppState |
| 启动网关 | `start_gateway` | POST /api/gateway/start | — | AppState |
| 停止网关 | `stop_gateway` | POST /api/gateway/stop | — | AppState |
| 应用网关 | `apply_gateway` | POST /api/gateway/apply | — | AppState |
| 同步到工具 | 已移除 | 不再暴露一次性 IPC；统一走目标预览 + `commit_target` | — | AppState |
| 工具预设 | `target_presets` | GET /api/targets/presets | — | presets |
| 探测工具 | `detect_targets` | POST /api/targets/detect | input | detected |
| 创建目标 | `create_target` | POST /api/targets | input | AppState |
| 更新目标 | `update_target` | PUT /api/targets/:id | id, update | AppState |
| 删除目标 | `remove_target` | DELETE /api/targets/:id | id | AppState |
| 预览目标 | `preview_target` | POST /api/targets/:id/preview | id, input | `{approvalId, diff}` |
| 确认目标 | `commit_target` | POST /api/targets/:id/commit | id, input | AppState |
| 导出定义 | `export_definitions` | POST /api/export | — | definitions |
| 导入定义 | `import_definitions` | POST /api/import | input | AppState |

安全：命令在 Rust 侧，无 cookie/CSRF/bootstrap；Tauri capabilities 限制前端只能 invoke 白名单命令。发现模型可取消通过 command 参数 `request_id` + `cancel_discovery` 命令实现（对齐旧 AbortController）。

## 4. 事件模型（零轮询）

| 中文名 | 事件名 | 触发点 | 订阅方 |
| --- | --- | --- | --- |
| 网关状态变化 | `gateway://state-changed` | GatewayController.setState（state/version/error 变化） | 托盘刷新 + 前端 `listen` |
| 配置已变更 | `config://mutated` | 每个写命令成功后 | 前端更新状态（已有 mutation observer 语义） |
| 内核错误 | `app://error` | 内核不可恢复错误 | 托盘 tooltip + 前端提示 |

**删除的轮询**：`apps/web/src/App.vue` 的 5 秒 `schedulePoll()` 整体删除；状态刷新改由 `gateway://state-changed` 与命令返回的新状态驱动。关窗不退出由 Tauri `WindowEvent::CloseRequested` + `prevent_close` + `hide()` 实现。

## 5. 分阶段实施（每阶段可验证）

| 阶段 | 范围 | 验收 | 状态 |
| --- | --- | --- | --- |
| P0 | Tauri 基座 + 托盘 + 生命周期 + IPC 命令签名（本轮） | `cargo check`；APP 启动、托盘菜单、关窗隐藏、退出链 | 已完成；启动崩溃已修复，托盘/GUI 全链路待手动确认 |
| P1 | core models/errors/repository/credentials + service 读写 | 单测：CRUD/版本链/恢复点/凭据隔离 | 已完成 |
| P2 | 网关 Rust 化：axum + chat 协议 + 恢复点/期望状态/崩溃恢复 | 隔离 mock：启动/应用/停止/SSE/取消 | 已完成 |
| P3 | responses 双向转换 + 目标投影 + 导入导出 | 协议转换用例 + 目标写入夹具 | 已完成 |
| P4 | 前端传输层切换 + 打包签名 + 删 Electron + 文档收尾 | `cargo build` + dmg + GUI 实机 | 进行中；前端已切换 IPC，Electron 壳与旧发布编译配置已移除，`scripts/build-app.mjs` 是现行 Tauri 入口。当前代码已有 Rust 测试及 macOS debug `.app` 构建记录，仍待真实实例核验、WebView/托盘交互和当前版本 release DMG 验收；正式签名与公证尚未验证。 |

实际验证以 `docs/PROGRESS.md` 为准，旧版本产物不作为当前版本的验证证据。

## 6. 验证门禁与边界

- 依赖、工具链由用户安装。当前项目的测试和构建边界见 `AGENTS.md`。
- Tauri 构建钩子先运行 Vite 构建；`frontendDist` 指向 `../../web/dist`，打包目标及图标见 `apps/desktop/src-tauri/tauri.conf.json`。
- 不触碰真实 WorkBuddy/CodeBuddy 配置、凭据、运行实例；测试只用临时夹具与 mock。
- 网关协议转换（尤其 HTTP 200 中的失败事件、首字节后失败断连）沿用旧语义，逐项对照 ADR-004 验证后才算完成。
