# BuddyMux 首版目标与验收

状态：首版目标于 2026-11-20 批准；2026-11-21 增量纳入 WorkBuddy + CodeBuddy CN IDE 多工具接入。本文中的功能清单保留早期 Node/Web 目标及验收口径，未勾选状态不表示当前 Tauri 桌面版未实现或未验收。当前产品阶段和用户确认的实机验收以 [路线图](ROADMAP.md) 与 [实施记录](PROGRESS.md) 为准；当前架构见 [ADR-013](ARCHITECTURE.md#adr-013纯-rust--tauri-全量重写取代-adr-010011012)，旧启动命令不再适用。

## 目标
用独立的本地 Web 工具管理任意 OpenAI Chat Completions 兼容 Provider；让 WorkBuddy 同时使用 `A/gpt-6.2-sol` 和 `B/gpt-6.2-sol`，网关按完整 alias 精确映射到各自真实上游模型。不依赖 OpenCode，不采用桌面壳。

## 验收闭环
- [ ] Provider 增删改、启用、端点与凭据配置；稳定 code 与可改显示名分离。
- [ ] 获取模型列表、搜索多选、手填模型 ID；优先接收有效的上游逐字段能力声明，缺失时使用有出处的精确模型默认（含已知视觉模型），其余显示未知；允许手工覆写，不把列表返回当作能力实测。
- [ ] 持久化模型路由、上下文/输出上限、模态、工具、思考及强度配置。
- [ ] 网关启动/停止独立于管理页；`pnpm start` 默认同时拉起两者，`--no-gateway` 只开管理页；管理进程以 IPC 管理子进程并等待 ready / applied 确认。
- [ ] 下游 Chat Completions 流式与非流式、工具调用、取消、上游错误和扩展请求字段透传。
- [ ] 上游协议按 Provider 选择 chat 或 responses；responses 由网关在内部做请求/响应（含流式 SSE）双向转换成 Chat 供下游使用；HTTP 200 中的失败事件和空输出不得伪装为空成功。
- [ ] 启用即发布：启用的路由进入网关与 WorkBuddy 同步配置；停止网关不删除条目。
- [ ] 配置同步保留用户/未知字段，拒绝非自有同 ID 冲突；备份、锁、冲突检测、原子替换。
- [ ] 正常保存自动更新运行中网关，失败单独重试；工具接入按目标分配、预览、确认写入与记录结果，不把文件写入等同客户端界面刷新。原WorkBuddy路径与owner幂等迁移，兼容水位不代表其他工具已更新。
- [ ] 仅回环监听，管理 API 防 Host/Origin/跨站请求，推理接口要求本机 Bearer；秘密不入日志、上游投影或常规状态；桌面端凭据明文存于 `buddymux.db`（2026-11-25 用户确认，见 ADR-013）；Provider 编辑可经受保护接口回填 API Key，默认隐藏、小眼睛切换显示，仅编辑内存暂存。

## 开发与交付边界
日常 `pnpm start` 进入正常模式，允许配置用户自己的上游，使用系统凭据库，失败不得明文降级。启动与保存 Provider 不调用上游、不写 WorkBuddy 配置。开发使用 `pnpm dev`，也可用 `pnpm start --demo`：演示上游、临时 SQLite、内存演示凭据与临时 WorkBuddy 配置。

依赖安装由用户完成。获准在 BuddyMux 内执行聚焦单元/集成简测及 build/typecheck（是否已运行与结果见 PROGRESS）；Teld 禁止操作。不执行 Git、clone/worktree 或部署。真实 WorkBuddy 仅限本轮明确授权的测试项，且仅使用专用测试 owner、唯一 alias、本机回环 mock；不得改变原有内容。不满足条件则保持隔离演示与临时夹具，设计阶段不操作真实文件。未验证的生产构建、真实凭据库、WorkBuddy 热加载/斜杠别名、真实上游兼容性和 Windows/Linux 实机均要明确标注。

## 后续迭代
产品形态按 [ROADMAP](ROADMAP.md) 推进：先后台日用（含系统托管与登录自启），再可安装分发；以路线图为准，不属于首版已实现能力。

其余后续能力方向：Anthropic/跨厂商协议转换、Responses 高级字段（内置工具、推理项）、default/auto/fallback。首版不把 thinking、多模态通用透传误称为所有厂商均兼容；Responses 转换仅在隔离 mock 验证，～～未接真实上游～～ 已验证xingchi API。
