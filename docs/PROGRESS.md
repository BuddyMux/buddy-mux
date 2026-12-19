# 实施记录

## 2026-12-12 · 接入桌面更新与双平台候选发布准备

- **实现内容：** Rust 注册 `tauri-plugin-updater` 2.14.1，应用 `rust-version` 提升为 1.90。debug 构建、非正式 identifier、无效/空公钥及非目标平台关闭更新；正式候选 Host 固定访问 public `BuddyMux/buddy-mux` HTTPS latest manifest，候选 URL 受仓库/tag 校验，版本说明按纯文本限长。检查、下载与安装分离；更新包仅在内存留存且由官方 verifier 验签。更新操作串行，安装前写队列门禁、抑制崩溃恢复、停止新请求并排空；安装失败只按安装前恢复点恢复原运行网关，不读取更新的保存配置、不改变 `gateway_desired`，用户主动停止的实例不会被擅自启动。
- **用户入口：** 托盘增加「检查更新 / 发现新版」入口；设置新增「关于与更新」，主窗口有可见更新提醒和独立详情面板。展示说明和真实下载字节进度；检查不下载，下载不安装，下载及安装都需用户确认；失败状态保留并提供检查/下载/安装相应重试。用户选择暂不增加 `tauri-plugin-notification`，因此不发送 OS 原生通知；提醒通过托盘与 BuddyMux 窗口呈现。原生通知仍可单独评估。
- **Windows：** 新增 Tauri Windows 专属配置：只出 NSIS、current-user 安装、中文/英语语言、联网 WebView2 引导程序，复用 updater 安装器。修复 `credentials.rs` / `targets.rs` 的 Unix 专属文件接口：新增平台路径与保护，Unix 保留 0700/0600、单硬链接约束；Windows 在写入秘密前以当前用户受保护 ACL 创建应用私有目录/文件，并检查 reparse point/hardlink。补 Windows 原生 Unicode 剪贴板接口。Linux/macOS Windows 分支仍需 Windows hosted runner/实机验证，不能把本机 Unix 测试当作 Windows 编译或 ACL 证明。
- **发版：** 根版本是唯一人工源；新增版本只读检查和同步、稳定版/签名/资产预检、Tauri signed artifact staging、独立 minisign 验签、`latest.json`/manifest/SHA256 清单生成复核、远端 public/既有标签/重复 release/远端资产 digest 门禁。`.github/workflows/release-candidate.yml` 仅 `workflow_dispatch`、已存在 `vX.Y.Z` tag；Mac ARM64 构建 DMG + `.app.tar.gz` 更新包，Windows x64 原生 NSIS `*-setup.exe` + `.sig`；构建只 `contents: read`，最后审批环境的 job 才能创建候选 draft，action 不创建/修改 tag、不自动 publish。Actions 引用固定官方 commit；release environment required reviewers、updater secrets 与 public-key variable 必须在 GitHub 仓库手工设置。
- **版本及本地验证：** `node scripts/version.mjs check` 通过，版本仍是 `0.2.0`、本轮未升版。`cargo check --manifest-path apps/desktop/src-tauri/Cargo.toml --locked --offline` 通过；同路径 `cargo test --locked --offline --lib` **75/75 通过**；聚焦 Node 发布/构建/更新合同测试 **41/41 通过**；`node_modules/.bin/tsc -p apps/web/tsconfig.json --noEmit` 通过；`node apps/web/node_modules/vite/bin/vite.js build apps/web` 通过；定向 `ReadLints` 无诊断。Rust 保留既有 `icon_as_template` deprecated warning。
- **尚未验收与必须阻止公开发布：** 未运行 GitHub Actions、未创建 Release/ tag/ commit、未生成真实更新密钥或签名资产、未完成任何候选安装。Windows NSIS 构建、Windows ACL/剪贴板/托盘/工具配置、WebView2 与通知行为尚未在 Windows 测试；用户无 Apple Developer 证书，macOS Developer ID 签名和公证尚未配置；updater 私钥/公钥 GitHub secret/variable 尚未配置；两平台安装、旧到新签名升级、失败恢复、manifest 远端资产和更新后推理均未实机验证。必须先配置 release-candidate required reviewers、`TAURI_SIGNING_PRIVATE_KEY`/`TAURI_SIGNING_PRIVATE_KEY_PASSWORD`、`TAURI_UPDATER_PUBLIC_KEY`，之后完成系统代码签名、公证及独立新旧候选安装/升级验收；在此前不得 Publish 正式 Release。
- **发布操作：** 先选定高于最近公开版的版本，用 `pnpm version:set X.Y.Z` 同步后复核 `pnpm version:check`；人工准备/推送对应 `vX.Y.Z` tag 后，从 GitHub Actions 手动运行「Tauri 候选草稿」并填写此 tag。该 workflow 不创建 tag；它在审批后完成两平台 artifact，并只创建已复核的 draft。审核签名、安全提示、安装/更新实机结果后仍需人工在 GitHub 发布草稿；本轮没有进行这些操作。

## 2026-12-12 · README 定位为 Buddy 家族工具接入

- README 采用专注定位：主要服务 WorkBuddy 与 CodeBuddy 国内版用户。明确说明 Magpie 也支持这两个工具和 `provider/model` 前缀，不把这些共有能力说成 BuddyMux 独有。
- 核对 BuddyMux 源码：逐工具模型分配形成目标独立投影；写入前生成目标级差异预览并要求确认；非 BuddyMux 条目保留，身份冲突时阻止覆盖。对照 Magpie 官方 README、reference 与 `internal/agent/{workbuddy,codebuddy}.go`：其内置支持两类工具，使用逐 Agent 模型选择、各自的配置文件和 `provider/model` 标识；CodeBuddy 的模型列表包含可用 Magpie 模型记录，并用会话设置选择当前模型。Magpie 也有每 Agent 常用模型短名单及更多编排能力，因此不宣称它不能按 Agent 选择模型。
- 推荐边界按工作流表达：若关注这两个工具的独立配置预览、确认与写入回执，可试 BuddyMux；若需要更多 Agent、协议、账号池或自动路由，可考虑 Magpie。未声称同一安装版或同配置完成了体验对比。
- 使用 `python3` 检查 README 的 10 处本地链接、锚点和图片引用，均有效。未运行测试、构建、安装或界面验收。

## 2026-12-12 · 首发平台与应用内更新范围

- 本轮仅更新分发计划与 README。按用户补充，Mac M 系列已实现本地打包；将 Windows x64 列为首发新增平台。首发目标为 macOS Apple Silicon 的 DMG 和 Windows x64 的 NSIS EXE，均须在正式发布前完成应用内签名更新验收。
- 静态核对桌面依赖、打包配置和应用入口：更新插件已有依赖和锁文件记录，尚无完整应用内更新流程；现有打包目标为 macOS APP/DMG。使用 `python3` 检查 README、路线图和发版计划中的 25 处本地链接、锚点及图片引用，均通过。未执行安装、构建、类型检查、测试、签名、更新演练或发布，不将首发计划视为验收结果。

## 2026-12-12 · README 使用场景、协议边界与演示截图

- README 使用「毛小帮 BuddyMux · 本机模型枢纽」作为展示文案，项目名仍为 BuddyMux。以跨工具复用配置、同名模型按服务商选择为例，分列工具支持和协议矩阵。核对 Rust 网关入口与上游协议分支，区分现有 Chat 转 Responses 和规划中的 Responses 直连；路线图分别跟踪直连、Codex 接入及交付时的文案更新。
- 使用 `python3` 在专用临时目录组装离线演示页，复用已有前端产物，以只读内存数据模拟桌面状态。`agent-browser` 单步截图会话曾停在空页，改用同一批次加载、筛选并截图后，核对模型库中 Alpha 与 Beta 的同名路由，以及 Beta 分配给 WorkBuddy、未分配给 CodeBuddy 国内版的弹窗。未提交或写入工具配置。
- 截图仅展示前端，不是 Tauri 原生窗口或真实网关、客户端、模型能力的验收。未使用真实凭据、数据库或客户端配置；未安装依赖，未执行项目测试、构建或类型检查。未核查中文昵称的重名或商标情况。

## 2026-12-12 · 用户确认 MacBook 桌面日用与 GUI 主流程验收

- 用户确认 MacBook 实测完成后台日用闭环：关闭启动终端后仍可推理；异常恢复、主动停止、自启开关，以及保存配置后的应用与恢复行为均已验证。
- 用户确认 MacBook 上关键 GUI 主流程已实测可用并完成验收：配置 Provider 与模型、编辑能力、分配工具、预览并确认写入、查看真实回执，以及冲突与失败处理。
- `docs/ROADMAP.md` 阶段一对应人工验收项据此标记完成。记录范围仅限用户确认的 MacBook 当前环境；本记录未取得 OS/APP 构建版本及逐项日志，不扩大为跨平台或全部 Provider/客户端组合保证。阶段二安装升级、统一升版、版本一致性、updater、签名及卸载验收仍未完成。
- 此为用户提供的实机验收结论；本轮未重新启动应用、访问数据库/凭据/工具配置或重复操作真实客户端。接下来聚焦 UI 文档对齐及 GitHub 首次发布准备。

## 2026-12-11 · 模型能力可恢复为未知

- 能力配置三个布尔下拉框（工具调用、思考支持、允许关闭思考）的“未知”现在可重新选择；明确允许/不允许关闭思考仍仅在思考支持时可用。
- 表单只为选中的字段提交 `unknown` 来源，不发送兼容占位值作为支持/否定。服务和 Rust 桌面内核只把该字段来源改为 `unknown`，充分保留能力值和未触碰字段的来源；来源映射缺失时按未知处理。不新增 `legacy` 来源或历史兼容分支；`capabilitySources` 仅保留上游声明、模型默认、手工和未知来源。同步更新 UI/架构说明并增加服务、前端、适配器与 Rust 回归断言。
- 实际验证：`node scripts/test.mjs` **268/268 通过，0 失败、0 跳过**；聚焦 `node scripts/test.mjs apps/web/test/model.test.ts apps/server/test/service.test.ts packages/workbuddy-adapter/test/adapter.test.ts` **70/70 通过**；`cargo test --offline --locked --manifest-path apps/desktop/src-tauri/Cargo.toml` **56/56 通过**；`node_modules/.bin/tsc -p apps/web/tsconfig.json --noEmit` 通过；`node apps/web/node_modules/vite/bin/vite.js build apps/web` 通过（保留既有 Tauri API 混合导入 chunk 警告）；`ReadLints` 无诊断；`git diff --check` 通过。
- 目录锁夹具：`apps/server/test/runtime.test.ts` 子进程原先丢弃 `lockRealData` 返回的释放句柄，SQLite 连接被垃圾回收时会偶发提前失去锁，导致全量运行偶发 `UNSUPPORTED_DATABASE_FORMAT`；现由子进程持有该句柄。此夹具修正与能力来源改动无关，修正后全量测试连续通过。
- 未验证：未启动桌面应用做 GUI 点击验收；需要重新构建并重启应用后体验修复。本轮未访问真实数据库、Provider 凭据或工具配置，未安装依赖，未执行 Git 提交或部署。

## 2026-12-07 · 收敛根命令入口并接入开发隔离

- 根目录仅保留三个启动/构建入口：`pnpm dev` 委托现有桌面隔离脚本；`pnpm start` 保留非隔离的 Tauri 源码启动，默认使用正式数据并继承进程环境；`pnpm build` 为唯一根构建入口。`doctor` 与 `test` 保留。删除 `desktop`、`desktop:build`、`build:app`、`release:local` 重复别名及只有导入语句的 `scripts/release-local.mjs`。
- `scripts/build-app.mjs` 保留 Tauri `--ci`、桌面工作目录及退出状态透传，在 Cargo 参数段默认加入 `--locked`，调用者已经显式传入时不重复加入。默认不强制离线，必要时允许联网获取锁定依赖或索引；`pnpm build -- --offline` 使用同一入口限制 Cargo 联网，缓存不足即失败。桌面子包 `build` 也委托该脚本，避免绕过锁定规则。没有新增版本同步、发版或安装能力。
- 旧 CLI 停用提示同步改为指向隔离 `dev` 与使用正式数据的 `start`；现行 README、架构口径、路线图及版本发版计划已同步。保留历史命令与历史验证记录，不倒改当时执行结果，未修改其他并行功能。
- 原构建委托测试重命名为 `apps/cli/test/desktop-commands.test.ts` 并扩展：覆盖根入口清单、子包构建统一、空转调脚本已移除、默认锁定/可选离线/不重复参数、工作目录与失败退出码，以及根 `dev` 的默认隔离、正式 shell 定位覆盖、环境文件优先级、正式数据/工具目录/端口拒绝。夹具使用临时工程与纯文本假 CLI，不运行编译器，不复制或链接真实依赖，不读写真实数据。
- 实际验证：`node scripts/test.mjs apps/cli/test/cli.test.ts apps/cli/test/desktop-commands.test.ts` **10/10 通过，0 失败、0 跳过**；`node --check scripts/build-app.mjs`、`node --check apps/desktop/scripts/dev.mjs` 通过；本轮修改的两份包清单、构建脚本、CLI 源码及两份测试 IDE 诊断为 0。回读现行命令说明并检索运行源码及现行文档，旧命令只保留删除说明、缺文件断言或历史记录，不再作为推荐入口。
- 未验证：未执行真实 `dev`/`start`、完整 Tauri 编译与 APP/DMG 打包或 GUI 交互；假 CLI 回归不代替真实启动/打包验收。本轮未安装、更新或下载依赖，未打开真实数据库、工具配置或 Provider 凭据，未执行 Git、部署或操作其他项目。

## 2026-12-07 · 放大菜单栏托盘图标并修正嵌入方式

- 用户确认 Dock 图标已恢复正常，但 macOS 顶部菜单栏托盘图标偏小。定位结果：`tray-icon 0.25.1` 把托盘图像整张画布缩放为 18pt；原 @2x 图虽为 32×32，可见图案 alpha 外接框仅 23×21 像素，实际约 12.9×11.8pt，透明留白被算进显示尺寸。
- `apps/desktop/scripts/make-tray-icons.mjs` 已改为沿用当前猫耳头盔托盘母版，以 1.3 倍放大可见图案后居中生成 16/32 PNG；@2x 可见外接框变为 30×27 像素，约 16.9×15.2pt，保留耳朵、面罩孔与双眼，不再回到 Lucide network 旧图。生成器连续运行两次产物哈希一致。
- `apps/desktop/src-tauri/src/tray.rs` 改用 `include_bytes!` 跟踪 `trayTemplate@2x.png`，并由 `tauri::image::Image::from_bytes` 解码；避免 `include_image!` 的 OUT_DIR 哈希缓存不随源 PNG 改变而重新嵌入。Dock 所用的 `src-tauri/icons/` 未改。
- 实际验证：`node scripts/make-tray-icons.mjs` 生成成功；两档 PNG 均通过 PIL 解码且为 RGBA / 16×16、32×32；`node --check` 通过；`cargo check --tests` 通过；`cargo test --offline --locked --manifest-path apps/desktop/src-tauri/Cargo.toml` 55/55 通过；`git diff --check` 对四个本轮文件通过。
- 未验证：未在真实 macOS 菜单栏用 GUI 像素测量最终观感；需重启开发实例后再确认。未执行 Git 操作，未触碰 Dock 图标或其他项目。本轮工作区还有并行改动，未修改或回滚与本轮无关的文件。

## 2026-12-07 · CodeBuddy 自定义模型 Token 与上下文适配

- 问题定位：Rust Chat 网关只改写 model 并透传 SSE；CodeBuddy CN 5.0.0 本机静态自定义模型实现会请求流式用量。Responses 转 Chat 原本只在非流式响应映射用量，流式 `response.completed` 中的用量被丢弃。CodeBuddy 静态代码确认其用量解析消费 `prompt_tokens_details.cached_tokens`、`completion_tokens_details.reasoning_tokens`，并兼容 `prompt_cache_hit_tokens`、`prompt_cache_write_tokens`、`completion_thinking_tokens`。
- 请求适配：CodeBuddy CN 5.0.0 本机静态自定义模型实现已确认会在普通 Chat 流式请求设置 `stream_options.include_usage=true`；Chat 网关仅改写 model，其余请求字段（包括该选项）原样透传，不为其他客户端或 Provider 注入默认值。Chat 转 Responses 时丢弃 Chat 专属 `stream_options`，但将 `include_usage` 下游选择仅用于控制转换后的 Chat 用量帧；不把该字段发送到 Responses 上游。上游不支持或不返回用量时，不估算、不伪造 Token。
- 响应适配：Responses 非流式有可映射用量时才附上 `usage`；流式仅在下游显式请求且上游提供可映射用量时，于终止帧后、`[DONE]` 前增加标准 `choices: []` 用量 chunk；显式关闭或上游缺少用量时不发空 usage。保留上游提供的 `credit` / `model_calls`。
- 压缩阈值适配：自动压缩由 CodeBuddy 客户端执行，需要真实输入用量与 `maxInputTokens`。模型发现对 CodeBuddy 投影单个已知 `contextWindow`。各上限按首个有效候选选取：`capabilities` 同名 > 顶层同名 > 可识别结构化格式的 `limit.context` / `limit.output` > 明确别名 `context_window` / `context_length` / `max_output_tokens` > `top_provider.max_completion_tokens` 推荐值。这样推荐值不会压过明确上限；结构化字段只有在存在相应格式识别证据时才参与。官方 `models.json` 配置文档仅说明单值 `maxInputTokens`，公开信息未提供自定义模型多档窗口配置格式；不伪造档位或按模型名猜窗口。
- 轮次证据与边界：本机 CodeBuddy 5.0.0 静态代码存在 `requestMaxStepLimit → CODEBUDDY_CODE_MAX_TURNS` 的客户端 Agent 主循环配置链路，Harness 普通 CLI 缺省最大轮次为 500。静态安装包有两份 Harness `product.json` 配置 `requestMaxStepLimit=100`，另有 Genie 打包 `product.json` 配置为 `100000`；产品权限解析器还会叠加入口 bootstrap 与已认证远端 overlay，故不能据静态值推断历史运行时实际阈值。未找到字面 `105`。相关文件位于 `/Applications/CodeBuddy CN.app/Contents/Resources/app/extensions/genie/harness/node_modules/@tencent-ai/agent-harness/cli/product.json`、`.../@tencent-ai/agent-harness-darwin-arm64/bin/runtime/codebuddy/product.json` 和 Genie 的 `product.json`；Harness `rP=500` 与 `resolveDefaultMaxTurns` 在 `.../@tencent-ai/agent-harness/cli/dist-server/5737.cjs` 第 5 行。只能确认此类限制属于客户端 Agent 执行循环，而不是 Token 上下文或 Chat Completions 协议；历史 `105` 来源未复现。BuddyMux 不计数或重置该上限。
- 修复前验证记录（非本次结果）：先前版本 `cargo test --offline --locked --manifest-path apps/desktop/src-tauri/Cargo.toml` **55/55 通过**；`git diff --check` 通过。该版本曾包含错误的 Chat→Responses `stream_options` 透传断言，不能视为本次修复验收。CodeBuddy UI 实际看到真实 Token 用量为用户此前报告的端到端验收；自动压缩未实测。
- 本次闭环验证：同一 Cargo 测试命令 **56/56 通过**；`git diff --check` 通过。新增 HTTP 回环验证 Chat 用量选项不进入 Responses 上游请求且 true/false 控制 Chat 用量帧；能力测试覆盖规范字段、结构化 limit、别名、top_provider 推荐值的冲突顺序与无效候选回退。未调用真实 Provider、未启动 CodeBuddy GUI；仅代码和测试闭环，不代表重新做了端到端验收。
- 构建：`node scripts/build-app.mjs` 已完成 Vite、Rust release 和 `BuddyMux.app`，DMG 阶段复现既有 `bundle_dmg.sh` 与沙箱 `grep` 不兼容失败；改用 `node scripts/build-app.mjs --bundles app` 重试时，工作区同时出现的并行 `tray.rs` 改动一度引用不存在的图标路径导致编译失败。该并行任务随后已把路径修正为 `../../assets/trayTemplate@2x.png`；本适配任务未再重跑完整打包，不能把首次生成的 `.app` 当成当前全部并行改动后的最终安装包。
- 未验证：本轮未调用真实 Provider、未读取真实数据库或 CodeBuddy 配置、未启动 CodeBuddy GUI，未在真实 105 轮会话复现或验收。Chat 路径仅透传调用方提供的 `stream_options.include_usage`；上游不支持/忽略该选项或本身不返回 usage 时，BuddyMux 无法凭空显示 Token。若上游与手动能力均未声明上下文窗口，仍需用户在模型能力中填写真实窗口并重新同步。当前代码变更需重新构建并重启 BuddyMux 后生效。

## 2026-12-07 · 将 updater 接入设为正式发布前置门禁

- 用户进一步确认：首次正式发布 GitHub Release 前，必须实现并验证 Tauri 官方 updater 接入；不再允许首版不带更新器、后续手动过渡的例外。当前个人自用仍不要求立即接入。
- 同步修正路线图、版本发版计划及前一条记录：统一版本与一致性校验 → 构建候选包 → 手动升级/恢复验收 → updater 签名整包更新验收 → 正式发布。候选包和隔离升级演练不算正式 Release。
- 此次仅变更发布门禁文档，updater 仍未实现，待办保持未完成；仅做文档回读与相关表述检索，不运行构建、测试、类型检查或发布操作，不读写运行数据。

## 2026-12-07 · 明确统一版本、发版与后续应用更新计划

- 用户确认当前为个人自用，尚未进入向 GitHub Releases 分发阶段；本轮只维护文档，不实现版本脚本、不接入 updater、不升版或发布。
- 新增 [统一版本、发版与应用更新计划](plans/2026-12-07-versioning-and-release.md)：根产品版本作为唯一人工来源，后续脚本同步 workspace 私有包、Tauri 及 Rust 自身版本，发版前只检查一致性，界面与 Host 整体发布；先验证手动升级，再接入签名整包更新。版本同步及校验脚本尚不存在，首次实际升版或发版准备时先实现并验证，不把建议入口写成现有命令。
- 更新 [ROADMAP](ROADMAP.md) 的分发范围与未完成验收：明确首次正式发布 GitHub Release 前必须完成 Tauri updater 接入及验收，记录签名、更新清单、用户确认、网关重启边界和失败恢复；当前个人自用不提前实施。原先允许首版无更新器、手动过渡的安排已由同日后续确认取消。
- 现状核对：`scripts/release-local.mjs` 只导入 `scripts/build-app.mjs`，后者仅调用 Tauri 构建；未发现版本同步/只检查入口及 updater 接入。历史 APP/DMG 构建不等于当前源码打包、已发布或安装升级验收，后台日用和分发验收不能由旧记录代替。
- 文档校对：已回读新增计划及路线图，检查实现/规划边界、阶段顺序和未完成清单，未把待办勾选为完成。仅文档任务，未运行构建、测试、类型检查、安装或 Git 命令，未启动 APP、未读写真实运行数据或工具配置，未执行发布或部署。

## 2026-12-05 · 修复 Tauri 重构后复制失效

- 定位：主页面通用复制、Provider code（上游稳定代码）、设置页 Bearer（本机网关凭据）仍直接调用浏览器剪贴板 API，而桌面 Host 没有剪贴板命令；两个 Bearer 入口还先异步读取凭据。截图的通用异常提示不能区分 API 缺失和 WebView 权限/用户激活限制，不把提示当成确定的浏览器授权问题。
- `ApiClient.writeClipboardText`（写入系统剪贴板）统一调用 `write_clipboard_text`（系统剪贴板写入命令），所有入口等待真实写入回执后才提示成功。覆盖顶栏地址、完整 alias、上游模型 ID、Provider code 及两个 Bearer 入口；不裁剪内容，设置页继续只保留脱敏预览，错误不包含待复制内容或原始系统异常。
- 新增 `clipboard.rs`：`write_text`（写入系统剪贴板）在 macOS 调用固定 `/usr/bin/pbcopy`，强制 UTF-8、只经 stdin 传值、不经过 shell、不向命令行参数或日志写入内容。`write_and_wait`（写入并确认复制完成）先关闭输入再等待退出，输入失败也回收进程；命令运行在阻塞任务中，不阻塞界面线程。没有新增依赖或开放剪贴板读取权限；Windows/Linux 明确返回失败，仍属未适配平台。
- 实际验证：`node scripts/test.mjs apps/web/test/api.test.ts apps/web/test/settings.test.ts` **11/11 通过**；扩展执行 `node scripts/test.mjs apps/web/test/api.test.ts apps/web/test/settings.test.ts apps/web/test/mutation.test.ts apps/web/test/state.test.ts` **16/16 通过**。新增用例验证原样传参、等待回执、失败脱敏，以及三个入口和两个 Bearer 异步链路的源码契约；源码检查不冒充按钮点击验收。
- Rust：`cargo test --offline --locked --manifest-path apps/desktop/src-tauri/Cargo.toml --lib clipboard::tests` 最终 **5/5 通过**，以纯内存写入替身验证 Unicode/空白/换行、失败退出、等待失败、输入失败回收及关闭顺序；`cargo test --offline --locked --manifest-path apps/desktop/src-tauri/Cargo.toml --lib commands::tests` **4/4 通过**。未安装或更新依赖。
- 编译与诊断：`node_modules/.bin/tsc -p apps/web/tsconfig.json --noEmit` 退出 0；`node apps/web/node_modules/vite/bin/vite.js build apps/web` 通过，保留既有 Tauri API 静态/动态混合导入分块警告。其余本轮源码和测试 IDE 诊断为 0；`ProviderDialog.vue:29` 有原有 `note`（UA 选项说明）重复定义诊断，该行未改，未扩大本轮修复范围。
- 未验证：未实际调用系统剪贴板、未读取或覆盖用户当前剪贴板，未启动或打包桌面 APP、未做 WebView 点击/粘贴验收。未读写真实数据库、工具配置或 Provider 凭据，未调用真实上游，未执行 Git；前端构建不等于已安装 APP 已更新。开发实例须重启含新 Rust 命令的版本，已安装版须重新构建才包含修复。

## 2026-12-05 · 添加模型交互去重

- 工具栏移除「添加模型」下拉菜单，模型空状态由两个分流按钮合并为同名入口；`addModels`（打开模型添加窗口）不再传递预选方式。目标 Provider 的自动选定及多 Provider 显式选择规则保留。
- `DiscoverDialog.vue` 固定标题为「添加模型 · Provider code」，使用已有 Reka UI 页签区分导入和手填；`addMethod`（模型添加方式）是唯一方式状态，`manualMode`（当前是否手填模型）由它派生。去掉正文中的往返切换按钮；获取按钮仅放在导入面板，说明按方式就近呈现，保留黛蓝语义主题。页签采用方向键移动焦点、Enter / Space 激活模式，不自动将焦点挪入正文。
- 切换保留手填草稿、映射代码、列表、勾选和筛选，不触发上游请求；获取或保存期间禁止切换。既有精确 ID / alias 校验、发现端点证据、手填不附发现能力、逐项保存和关闭脏草稿确认未改变；工具接入仍独立预览确认。
- 使用已可用的 Tailwind 技能，另查阅 UI/UX Pro Max 公开技能说明；未安装技能或依赖。扩展既有 `apps/web/test/dialog-close.html`，新增 `runModelTests`（添加模型交互回归），以纯内存 API 替身检查统一标题、默认方式、打开/切换不请求、两种草稿隔离、列表缓存、请求锁定及取消后的晚到响应、两种提交的映射和能力证据。该夹具是浏览器回归，不计入 Node 测试数。
- 已验证：`node scripts/test.mjs apps/web/test/model.test.ts apps/web/test/discovery.test.ts` **30/30 通过**；`node_modules/.bin/tsc -p apps/web/tsconfig.json --noEmit` 退出 0；`node apps/web/node_modules/vite/bin/vite.js build apps/web` 通过，保留既有 Tauri API 静态/动态混合导入分块警告；改动 Vue/HTML 文件 IDE 诊断为 0，`git diff --check` 通过。
- 浏览器：通过 `node apps/web/node_modules/vite/bin/vite.js apps/web --host 127.0.0.1 --port 5173 --strictPort` 仅启动前端夹具，新增 **5 组模型添加交互回归通过**；既有 **16 项弹窗关闭回归通过**，覆盖关闭按钮、页脚、Esc、遮罩和脏草稿继续编辑 / 放弃，未遗留遮罩或指针锁。另以实际点击和 ArrowRight → Enter 验证手填页签激活，焦点保留于页签。首轮发现测试把隐藏面板计入可见面板、仅用 DOM click 未触发 Reka 页签、完成后按钮变为「完成」；更正夹具为可见面板计数、派发组件实际使用的鼠标按下事件、点击「完成」后复验通过。未改第三方依赖。初次误用根目录 Vite 路径报模块不存在，改用前端现有依赖后正常启动，无安装操作。
- 边界：本轮未启动或打包 Tauri APP，未做真实 IPC / 上游调用，未读写真实数据库或 WorkBuddy / CodeBuddy 配置；主页面入口和多 Provider 选择接线经源码核对，不冒充桌面整页点击验收。前端构建不等于已更新已安装 APP。

## 2026-12-05 · Tauri dev 开发实例隔离

- `apps/desktop` 的 `dev` 脚本改为 `scripts/dev.mjs`，依次加载 `.env`、`.env.dev`、`.env.local`（后者覆盖前者）；除隔离参数外，继承当前进程环境。`BUDDYMUX_DATA_DIR`、`WORKBUDDY_CONFIG_DIR`、`BUDDYMUX_GATEWAY_PORT` 只取这些文件中的显式设置，否则强制使用开发默认值，避免 shell 全局变量将开发实例重定向到真实数据。
- 默认隔离数据根为仓库 `.data/tauri-dev`，WorkBuddy 目标为其下 `workbuddy/models.json`，网关端口 `12323`；开发 bundle 标识覆写为 `com.buddymux.desktop.dev`，窗口标题标注开发隔离。正式 build 配置与正式版默认 `com.buddymux.desktop`、`~/Library/Application Support/BuddyMux`、`~/.workbuddy/models.json`、端口 `12322` 均不变。
- 开发脚本拒绝选中正式数据目录、正式 WorkBuddy 目标或端口 `12322`。相对 env 路径按 BuddyMux 根目录解析。`.env*` 当前支持普通 `KEY=value`、可选 `export`、单/双引号和行尾注释；不支持多行值或变量插值。
- 验证：`node --check apps/desktop/scripts/dev.mjs` 通过；`pnpm --filter @buddymux/desktop dev -- --print-dev-config` 输出隔离 bundle ID、数据目录、WorkBuddy 路径及端口；把正式数据目录放入 shell 环境的验证仍输出安全的开发默认目录。`ReadLints` 对 `apps/desktop/package.json` 与脚本无诊断。Tauri `--config` 参数已用 `tauri dev --help` 确认为官方支持的配置合并入口；本轮未启动完整 Rust GUI，也未验证 `.env` 中自定义覆盖或同时运行两实例。

## 2026-12-01 · 修复自定义 UA 候选顺序评审点

- 评审点：编辑自定义 UA 时原 setter 按“预设在前、自定义追加到最后”重建 `uaAllowlist`，若自定义原本排在预设之前，首个有效候选会从自定义变为预设，实际出站 UA 被意外切换；取消再勾选还会丢失输入文本。认定为有效的 P2，不是误报。
- 设计取舍：不把自定义与预设改成互斥模式。实际出站值只能有一个，但 `uaAllowlist` 是多选候选池；互斥会丢掉其余候选，也不符合此前确认的多选白名单语义。改为：自定义首次启用插到候选首位，之后编辑原位替换，取消勾选只移除候选并保留输入文本，重新勾选恢复为首位。新增纯函数 `setCustomUaCandidate`（自定义 UA 候选设置函数）与 `removeCustomUaCandidate`（自定义 UA 候选移除函数）承载顺序规则；前端帮助文案和架构/UI 文档同步说明。
- 验证：`node scripts/test.mjs apps/web/test/model.test.ts` **23/23 通过**；`node_modules/.bin/tsc -p apps/web/tsconfig.json --noEmit` 退出 0；根 `node scripts/test.mjs` **259/259 通过**；`cargo test --offline --locked --manifest-path apps/desktop/src-tauri/Cargo.toml` **44/44 通过**（另一个 bin/doc test 目标 0 项）；改动 TS/Vue 文件 IDE 诊断 0。组件挂载测试框架未引入，候选顺序由纯函数单测覆盖，设置器接线经阅读核对，不冒充已做 GUI 点击验证。
- 打包：`node scripts/build-app.mjs` 完成 Vite 与 Rust release 构建并生成 `.app`，但首次 dmg 阶段因沙箱注入的 `grep` shim 不支持 `bundle_dmg.sh` 的 `--color=never` 而失败，并遗留挂载中的中间镜像。强制卸载残留镜像、清理临时文件后，只对 `target/.../bundle/dmg/bundle_dmg.sh` 这个生成产物把两处 `grep` 改为绝对路径 `/usr/bin/grep`，源码脚本未改；用该脚本重建 dmg。`.app` 以 `codesign --force --deep --sign - --identifier com.buddymux.desktop` 重签，`codesign --verify --deep --strict` 通过；签名后再次重建 dmg，脚本输出确认 `Making link to Applications dir`，`hdiutil verify` 通过。最终产物 `apps/desktop/src-tauri/target/release/bundle/dmg/BuddyMux_0.2.0_aarch64.dmg`，SHA-256 `00d718eb5570043ff34f08c23ca36ac8c768ba491fedc8434f804fbcc40243d2`。未安装、未启动 GUI、未连接真实上游，用户安装后的实机确认仍待进行。

## 2026-11-30 · 修正 Provider UA 为出站改写

- 用户澄清产品语义：Provider 选择一个上游允许的客户端后，BuddyMux 应把 CodeBuddy、SDK 等入站 UA **改写**为该客户端 UA，而不是要求客户端先发对应 UA。此前实现是“入站 UA 白名单筛选”，未命中即发送 `BuddyMux/0.2.0`；这是功能实现错误，不是上游检测差异的证据。
- 历史定位：现有记录显示 2026-11-21 明确“移除固定的第三方 UA，改为透传白名单”；2026-11-24 产品版本统一升 0.2.0 并沿用该实现。工作区没有 0.1.0 源码可直接逐行确认，不能把“0.1.0 正确”写成已复核事实。
- 修正：共享契约保留 `uaAllowlist` 字段名兼容旧库并恢复多选白名单；按勾选顺序取第一个有效项作为出站 UA，其余候选保留。预设 ID 按公开源码格式和版本元数据构造 UA，支持自定义完整 UA；推理和模型发现都使用同一出站 UA；设置目标时没有入站 UA 也照常改写；未配置时透传入站 UA，缺失时才用 BuddyMux。Rust 网关显式跳过历史同名 UA 凭据头，避免重复 User-Agent。
- 补充调查：联网核对 Codex、OpenCode、DeepSeek Harness、OpenMinis、Hermes、Claude Code 的公开源码/版本元数据。此前填的 `1.0.0/2.0.0` 是占位，不是真实版本；现已改为源码格式加可核实版本，带平台/终端/渠道动态字段的真实 UA 压缩为上游前缀可识别的稳定形式。ZCode/WorkBuddy 使用本机包记录，Cursor 仍仅第三方记录并提示用自定义完整 UA。
- 验证：TypeScript 全量 **258/258 通过**，Rust 全量 **44/44 通过**，前端 `tsc --noEmit` 通过，改动文件 0 IDE 诊断。Tauri release `.app` 与 dmg 构建成功；`.app` ad-hoc 重签后 `codesign --verify --deep --strict` 通过。dmg 使用 Tauri 自带 `bundle_dmg.sh` 重建，脚本输出确认创建 `/Applications` 拖放链接，`hdiutil verify` 通过，SHA-256 `1aeb30068aeadff8bff272f809548c77d82238fb80e5a99a7f8a56ef91842fb3`。未安装、未启动新 GUI、未连接真实上游；用户安装后的实机确认仍待进行。

## 2026-11-27 · 人工验收前收尾

### 功能判断与修改

- 配置导入/导出不是网关运行必需条件，但保留作 Provider/模型定义迁移；不是完整备份，不含凭据、目标、回执或运行状态。修复设置页误用 POST 导出导致 IPC 前失败，新增从实际设置页导出函数提取请求并验证 IPC 命令的回归；不将源码契约检查冒充点击按钮的 GUI 验收。
- 客户端编辑丢失 `buddyMuxOwner`（托管归属标记）不再一律要求手改文件：有本目标历史回执、唯一模型 ID、当前网关 URL 与凭据匹配且标记缺失/null/空串时，预览列出恢复项，必须另勾选确认；后端也强制检查确认。确认后按本次投影恢复并更新或移除，原文备份保留修复前字节，未知字段保留。没有历史、不同实例标记、畸形标记、重复 ID 或连接指纹变化仍拒绝。取消分配与清理同时核验历史条目，避免归属变化被静默遗漏。当前不支持客户端同时修改连接信息或换网关端口后的自动恢复。
- 仓储取消 Provider/路由的静默跳行；请求头元数据、白名单、未知协议、能力/来源、目标分配/回执损坏不再默认空值、全选或无历史。公开 `DATABASE_READ_FAILED`（数据库读取或内容校验失败）提示，不输出原始内容/SQL。定义替换前核验已有定义和目标，失败不进入替换事务，坏记录与保存水位保留。不是自动修库，也不声称覆盖全部业务语义。
- 设置页改为凭据明文共库、Tauri IPC 事实；移除旧 HTTP 管理地址、CLI 同步路径和全局 WorkBuddy 回执，统一引导「工具接入」。
- 整理用户指定的 `logs/20261127/验收步骤.md`：恢复 Markdown 标题/命令/表格/清单，补齐三终端操作、归属恢复确认、安全失败及独立真实数据切换门禁；人工项目保持未执行。

### 实际验证与未验证

- 最终 `cargo test --offline --locked`：**44 通过、0 失败**，新增 4 项覆盖完整归属恢复/拒绝/清理及数据库异常不丢行、不改版本。首轮严格协议解析误用了对外协议名而非库内合法 `chat`，修正后复验通过；新增测试类型名误写导致一次编译失败，修正为实际模型路由类型后全绿。没有跳过或排除失败测试。
- 根目录 `node scripts/test.mjs`：**258 通过、0 失败**（本轮新增设置页 2 项）；已有依赖 `./node_modules/.bin/tsc --noEmit -p apps/web/tsconfig.json` 通过；本轮源码 IDE 诊断为 0。
- 最终 `node scripts/build-app.mjs --debug --bundles app -- --offline --locked` 通过；产物 `apps/desktop/src-tauri/target/debug/bundle/macos/BuddyMux.app`，约 **52.58 MiB**。Vite 仍有既有 Tauri API 静态/动态混合导入分块警告，不阻断构建。
- 未打开/安装 APP，未做窗口/托盘/剪贴板或实际恢复确认交互；未重打 release DMG、正式签名或公证。未读写真实运行数据库/客户端配置、未调用真实上游、未执行 Git 或安装依赖。辅助只读调查不计为独立复核通过。

## 2026-11-27 · P4 清理复查

- 保留现行 Tauri 打包入口 `scripts/build-app.mjs`。移除未使用的 `tsconfig.release.json` 和旧 CLI 的 launchd 实现，封堵无参数仍能进入旧管理服务的路径。`doctor` 保留，只报告环境和建议路径；旧 Node 管理与网关模块保留作历史回归，不是第二条产品运行链。
- `node scripts/test.mjs`：清理后 **256 通过、0 失败**；退役的 launchd 契约测试移除，新增无参数拒绝用例。未重打 release DMG，也未启动应用或核验真实数据。
- 清理并复核三个失败打包遗留的中间镜像及三个 Rust 测试夹具；不删除 `releases/` 下的用户产物、正式安装包、真实数据库或来源未确认的临时数据。

## 2026-11-27 · Tauri 关键修复与旧兼容收口

### 任务状态

| 项目 | 状态 | 本轮结果 |
|---|---|---|
| 数据保护边界 | 已确定 | 不操作真实库、钥匙串和客户端配置；实例切换单独验收 |
| 目标增删改卡死 | 已完成 | 命令进入写队列，释放目标锁后读取回执并发布状态事件；覆盖成功及修订冲突 |
| 能力发现与网关停止 | 已完成 | 默认值不冒充目录证据；恢复 Ollama 上下文、视觉、工具与思考声明读取；挂起的错误正文可被停止取消 |
| 旧数据库兼容 | 代码已收口 | 移除旧库复制、结构升级、独立凭据合并与钥匙串迁移；仅新实例创建令牌，已有实例缺失或无效令牌明确失败 |
| 默认目标与全局同步 | 已完成 | 不再自动补建旧默认目标；逐目标写入只记录真实回执，不再更新旧全局同步水位；现有目标及历史水位仍可读取 |
| 桌面入口 | 已完成 | 根启动、构建与本机发布入口统一到 Tauri；直接运行旧 CLI 的 start/service 明确拒绝；旧模块暂留作历史逻辑回归，不是第二条产品运行链 |
| 自动化验收 | 已完成 | Rust 40/40、Node 263/263、前端类型检查与 macOS debug APP 打包通过 |
| 桌面交互及真实实例切换 | 未完成 | 本轮未打开 APP、未核验或备份真实数据，不声称已完成迁移 |

### 数据与构建约束

- 保留新库建表、事务、目录与文件权限、外键、完整同步、安全删除和业务恢复点。当前主库结构不变；旧格式被拒绝而非自动修复。仅有旧数据文件时，不创建替代空主库；已有合法主库不会回读旧凭据文件。
- 令牌缺失时不从旧钥匙串复活、不替换已有令牌。凭据检查包括禁用 Provider 和恢复点专用引用。数据库及其备份含明文凭据，不能分享。
- 不删除真实 `state.db`、`credentials.db`、钥匙串条目或备份。结构迁移取消后，相应的迁移专用备份代码一并移除；业务恢复点、客户端配置原文备份、锁和原子替换保留。
- `pnpm start`、`pnpm dev`、`pnpm desktop` 均进入 Tauri 开发模式，并使用实际数据目录，不是隔离演示模式。`pnpm build`、`pnpm build:app`、`pnpm desktop:build`、`pnpm release:local` 均构建 Tauri。构建不等于启动；本轮未执行这些开发启动命令。
- Tauri 开发与构建钩子直接使用已安装 Vite 构建界面，避免旧 dist；脚本不安装依赖。开发模式当前使用静态构建界面，不承诺 HMR。

### 实际验证

- 在 `apps/desktop/src-tauri` 执行 `cargo test --offline --locked`：最终 **40 通过、0 失败**。涵盖目标锁释放、当前库重开保留历史目标/owner/修订/分配与恢复点、旧库拒绝且内容不变、权限、令牌不轮换、禁用及恢复点凭据、能力来源、Ollama 与挂起错误正文停止取消。
- 在根目录执行 `node scripts/test.mjs`：最终 **263 通过、0 失败**，未跳过或排除失败测试。最初前端夹具缺 targets、全局同步及导出方法过期；另有 6 项旧 CLI/发布包测试与已停用契约冲突，已替换为拒绝旧入口、Tauri 参数/目录/失败状态验证后重跑通过。构建委托使用纯文本假 CLI，不复制或链接真实依赖。
- `node node_modules/typescript/bin/tsc --noEmit -p apps/web/tsconfig.json`：通过。
- `node scripts/build-app.mjs --debug --no-bundle -- --offline --locked`：前端及 Tauri 编译通过。
- `node scripts/build-app.mjs --debug --bundles app -- --offline --locked`：打包通过，产物 `apps/desktop/src-tauri/target/debug/bundle/macos/BuddyMux.app`（debug、约 52.53 MiB）；未打开、安装或分发。DMG、release 优化、正式签名与公证未验证。
- Vite 仍提示 Tauri API 同时静态和动态导入，动态导入不能独立分块；不阻断构建。本轮编辑文件的 IDE 检查无错误或警告。

### 下一验收门禁

1. 真实实例必须先停止写入，并以可恢复方式备份整个数据目录（含必要 SQLite 伴生文件）；备份仅本机私有保存。当前没有完成这一步的证据。
2. 在隔离副本核对主库结构、安装归属、当前/禁用/恢复点凭据完整性、网关令牌延续与已有目标记录；只记录通过与否，不输出令牌或凭据。失败时回到备份及原版本，不删除来源文件或创建替代实例。
3. 通过隔离副本后，再做桌面首次启动/重启、窗口与托盘、IPC/事件、目标增改删、逐目标预览确认写入及网关停止的交互验收；客户端写入仅使用专用 owner、唯一 alias、回环 mock 和隔离配置。
4. 交互及重启均通过后才能认定当前实例切换完成。旧敏感文件是否最终清理另行明确，不自动删除。本轮未执行 Git、合并或部署。

## 2026-11-25 · 桌面端凭据合并至主数据库

- 用户要求取消独立凭据库，将明文凭据放入 `buddymux.db`；凭据和配置共用连接，Provider 新增、修改、删除与凭据写入及安全清理使用同一事务。恢复点仍只含引用；网关应用与数据库事务仍是不同操作。
- 旧 `credentials.db` 若存在，首次启动在事务中读取并校验后复制全部凭据和迁移标志；源文件保留，失败回滚，已完成迁移不会再次覆盖。原钥匙串迁移流程保留。配置数据库及备份现均含明文凭据，不能当作脱敏文件分享。
- `cargo test --offline`：34 项通过，覆盖旧独立库迁移失败回滚、重复迁移、源文件保留和 Provider 事务失败回滚；未使用真实钥匙串或真实用户数据。
- 离线构建 macOS APP 成功；未实机验证真实数据升级、钥匙串迁移与运行中的凭据编辑。旧独立凭据库不会自动删除，仍属敏感文件。

## 2026-11-25 · 桌面端凭据存储改造：系统钥匙串 → 独立本地 credentials.db

- 背景与决策：用户重装新构建 APP 后钥匙串「BuddyMux 想要使用机密信息」授权弹窗反复出现——正式代码无凭据读取缓存（启动恢复/网关快照逐条读 13 个 provider 凭据 + 网关令牌，保存/编辑也会再读），且弹窗按具体钥匙串条目逐条授权；APP 为 adhoc 签名（`codesign` 实测 `TeamIdentifier=not set`），重编译替换后旧授权可能失效。用户明确裁定：个人本机使用，接受明文，不用系统凭据库——按「独立本地 SQLite 凭据库 + 一次性可重试迁移、保留旧钥匙串条目」方案落实（安全边界文档化于 ADR-013，取代 ADR-002 对桌面端的钥匙串约定；旧 TS CLI/server 不在范围仍用钥匙串）。
- 改造（`core/credentials.rs` 重写 + `lib.rs` 装配）：① `CredentialStore::open` 使用数据目录内独立 `credentials.db`：目录 `0700`、主文件及启动时已存在的 journal/WAL/SHM `0600`、拒绝符号链接与非普通文件；DELETE 回滚日志 + FULL 同步 + `secure_delete`（不产生常驻 WAL）。② `get/set/delete` 走本地库，不回退钥匙串；③ `migrate_legacy` 首次迁移：引用集合 = 网关令牌 + 当前配置（含禁用 provider）+ 恢复点 credentialRef 去重；先迁令牌，成功条目立即落库并读回校验；授权失败/缺失/损坏不写完成标志，重启跳过已成功条目继续；完成后记 `keychain_migrated_v1`，此后不再访问钥匙串；旧钥匙串条目不删除。④ 网关令牌仅在钥匙串明确返回 NoEntry 时生成（43 字符 URL-safe），读取错误不轮换令牌（旧代码把错误当缺失会静默换 token，本次消除）；⑤ 迁移未完成时：令牌可用则保留管理台并显示脱敏错误、跳过启动自动恢复（`migration_complete` 门控）；令牌不可用则阻止启动。
- 依赖：`keyring` crate 保留（仅迁移读取用）；无新增依赖。
- 测试：`cargo test --offline` **33/33 通过**（原 27 + 新 6：私有权限与持久化/删除/无 WAL 残留、迁移中断恢复且已完成条目不再读钥匙串、缺失 provider 不忽略且坏令牌不轮换不持久化、全新安装生成稳定令牌、引用收集含禁用/恢复点/令牌去重、符号链接与损坏 JSON 拒绝不回退）。首轮 1 处为新测试夹具错误（`commit_applied(1,…)` 应为版本 0），修正后全绿；`read_lints` 本轮改动文件 0 诊断。
- 构建：`pnpm --filter @buddymux/desktop build -- --offline` 首次 dmg 打包复现 hdiutil「资源忙」，强制卸载残留 disk4 后重试通过（.app 8.20 MiB / dmg 4.14 MiB）。
- 文档同步：`ARCHITECTURE.md` ADR-013 安全边界（明文边界、权限不是加密、secure_delete 不保证抹除快照/SSD/既有备份、凭据库属敏感文件不入诊断附件、完整备份需两库同留）、`ROADMAP.md` 本机边界、`GOAL.md` 秘密不入配置 SQLite 边界行。
- **未验证**：① 真实钥匙串首次迁移实机——用户重装本 APP 后首次启动仍会出现最后一轮钥匙串授权弹窗（逐条「始终允许」），此后日常不再弹；② 迁移中断后重启重试、恢复点引用凭据实际迁移走查；③ 运行中保存凭据、编辑回填 API Key 的实机路径；④ 升级场景完整备份流程未新增入口。

## 2026-11-25 · P4 后修复：旧库迁移后所有定义保存误报 DEFINITION_CONFLICT

- 用户实机反馈：编辑旧 Provider（禁用改启用）保存报「ID、code 或完整 alias 已存在 [DEFINITION_CONFLICT]」，而实际并无冲突。
- 根因（迁移遗留，非数据损坏）：Tauri 重写后 `Repository::open` 将旧 TS 版 `state.db` 只读复制为 `buddymux.db`，但 `CREATE TABLE IF NOT EXISTS` 不会升级已存在的旧表，表结构仍是旧版：`providers.position`、`providers.has_credentials`、`routes.position` 均为 `NOT NULL` 且无默认值；而 `replace_definitions` 的 INSERT 列清单未提供这三列，任何定义写库都触发 NOT NULL 约束失败，该 rusqlite 错误被整体映射为 `AppError::DefinitionConflict`，文案误导为「已存在」。`save_target` 的 `client_targets` upsert 同样缺旧库废列 `payload`（NOT NULL 无默认值），目标写入也会失败。此前 27 项测试全绿是因为内存库走新表结构（两列有默认值），且旧库迁移测试只验证读取未验证写回——测试盲区。
- 只读实测（`sqlite3 mode=ro` 检查真实库 `~/Library/Application Support/BuddyMux/buddymux.db`）：13 provider / 41 路由，无重复 code/alias、无孤儿路由、ua_allowlist/header_names 全部合法；`PRAGMA` 确认旧表结构。数据完好，无需手工修库。
- 修复（`repository.rs`）：① 定义替换的 INSERT 显式补齐 `has_credentials`（按模型值）与 `position`（按序号），新旧表结构通吃；② `migrate_legacy` 重建 `client_targets` 移除 `payload` 废列，目标保存恢复可用，用户下次启动迁移自愈；③ 扩展 `legacy_database_is_copied_and_migrated`：断言 payload 列已移除，并实测迁移后定义替换（saved 3→4）与目标保存（revision 2→3）成功。
- 实测：`cargo test --offline` 27/27 通过；`pnpm --filter @buddymux/desktop build` 重出 `.app` 与 dmg（hdiutil「资源忙」复现一次，强制卸载残留 disk4 后通过）。
- **未验证**：用户重装 APP 后实机重试 Provider 保存；错误映射仍把所有 INSERT 约束失败笼统报为 DEFINITION_CONFLICT（本次未改文案，如再遇冲突需结合日志判断）。

- 用户实机反馈：打开 APP 网关未自动启动，且界面始终显示"已停止"（托盘却可能显示运行中）；此前手动停止后前端也可能读到旧状态。
- 根因定位：`GatewayController` 内部状态漂移（启动成败回停、停止、serve 异常）只经自身 watch 通道刷托盘，不回流 `ManagementService.gateway` 副本；前端 `get_state` 与 `gateway://state-changed` 事件都读该副本。三个漏同步点：`restore_from` 成功分支不发布状态；`stop_gateway_inner` 停机后不同步；启动恢复失败被 `let _ =` 静默吞掉（前端无提示）。此前 11-24 修复的 Keychain service 名解决的是恢复失败本身，本轮解决"恢复成功也不显示"。
- 修复：`restore_from` 成败都 `publish_gateway_configuration` 控制器真实状态；`stop_gateway_inner` 停机后补发同步；`lib.rs` 启动恢复失败写入 `lastError` 供管理台顶部错误条展示；恢复测试补断言（恢复成功后内核副本必须为 `running`）。
- 实测：`cargo test`（本机 cargo 已装，路径 `$HOME/.cargo/bin`）27 项通过、0 失败；`pnpm --filter @buddymux/desktop build` 重新构建 `.app` 与 dmg。dmg 打包曾因 hdiutil 残留挂载"资源忙"失败，强制卸载 5 个构建临时盘后重试通过。
- **未验证**：真实安装后的实机确认——启动即自动恢复运行、托盘与前端状态一致、手动停止后前端同步为已停止、恢复失败原因在管理台可见。

## 2026-11-24 · 分支 refactor/tauri-app：纯 Rust + Tauri 全量重写启动（P0 基座）

- 用户裁定放弃 Electron 与本地 HTTP 管理页服务，改 Tauri + 纯 Rust：TrayIconBuilder 承载托盘、`#[tauri::command]` 承载管理操作、系统 WebView 加载打包界面，网关进程内化；明确不要轮询。架构落档 ADR-013，迁移方案见 `docs/plans/2026-11-24-tauri-full-rewrite.md`，取代 ADR-010/011/012（ADR-008/009 产品语义保留）。
- 新增 `apps/desktop/src-tauri/`：Cargo.toml（Tauri 2 + rusqlite + keyring + axum + reqwest）、build.rs、tauri.conf.json（frontendDist=web/dist）、capabilities 最小权限；Rust 源码 `main.rs`/`lib.rs`/`state.rs`/`tray.rs`/`commands.rs` 与 `core/{models,errors,repository,routing,credentials,service,targets,gateway}.rs`。托盘菜单随网关状态刷新，状态变化由状态机 `emit` 事件推送；前端删 5 秒轮询。
- `apps/web/src/api.ts` 传输层由 fetch/CSRF/session 改为 Tauri `invoke`（路径→命令映射，注入式 invoker，动态 import 避免测试环境缺包）；`App.vue` 删除 session 建立与 `schedulePoll`，改 `listen('gateway://state-changed'|'config://mutated')` 事件订阅；相关 UI 文案改为桌面 APP 语境。package.json 增 `@tauri-apps/api`，desktop 包换 Tauri 脚本，workspace 移除 electron allowBuild。
- 删除 Electron 残留：`apps/desktop/src/{bootstrap.mjs,main.mjs,main.prod.mjs,service-control.mjs,service-control.d.mts}` 与旧托盘测试。
- 产品版本统一升 `0.2.0`（用户裁定）：根与全部 11 个 workspace 包 package.json、src-tauri `Cargo.toml`/`tauri.conf.json`、CLI `.version()`、网关发现 UA 常量 `buddyMuxUserAgent`（`BuddyMux/0.2.0`）及 ADR-004 文档引用同步；对应 3 处测试断言更新。`release-local.test.ts` 夹具里的 manifest 假数据非产品版本，未改。Tauri 相关依赖均为 v2（`tauri = "2"`、`tauri-build = "2"`、`@tauri-apps/cli ^2.0.0`、`@tauri-apps/api ^2.0.0`、config schema `/config/2`），代码仅用 v2 API（TrayIconBuilder/tauri::menu/Emitter/capabilities/frontendDist）。
- 实际执行：`node scripts/test.mjs apps/web/test/api.test.ts apps/web/test/mutation.test.ts` **8/8 通过**（两测试按 IPC 语义重写，覆盖命令映射/参数解析/错误白名单/串行队列）；全量 `node scripts/test.mjs` **263/263 通过**（原 268 减 5 个 Electron 托盘用例）；`tsc -p apps/web/tsconfig.json` 除 `@tauri-apps/api` 未安装（TS2307）外，另见既有 `tool-model.ts:104` flatMap 类型推断错误（本轮未触及该文件，非新引入）；`read_lints` 本轮改动文件 0 诊断。
- **未验证/边界**：本机无 `cargo`/`rustc`（已实测），Rust 代码未经编译，仅人工静态复查；未装 Rust 工具链与 Tauri 系统依赖、未执行 Git/安装/打包；P1–P4 业务内核写事务、网关协议（chat/responses 双向转换与 SSE 失败语义）、目标投影、导入导出尚未实现（IPC 命令返回稳定 `OPERATION_FAILED`，不伪装成功）；未做 GUI 实机、签名公证、真实凭据/WorkBuddy 读写。typecheck 全绿需用户安装依赖并处理既有 `tool-model.ts` 类型问题。

### 图标生成修复（用户实机跑 icons 报错后）
- 用户执行 `pnpm --filter @buddymux/desktop icons` 报 `unexpected argument '--out'`：脚本参数误写，Tauri CLI 2.12.6 的 `tauri icon` 用 `--output`。已修正。
- 顺带预防第二个必现错误：`tauri icon` 要求大尺寸输入，托盘源图仅 32×32。按 ADR-012 既有图形链，`sips -z 1024 1024` 放大生成 `assets/app-icon.png` 作为图标源（后续可换正式 1024 图标重跑覆盖）。
- 实跑 `pnpm --filter @buddymux/desktop icons` 通过：`src-tauri/icons/` 生成 icon.icns（119KB）、32x32/64x64/128x128(@2x) 等全套；`file` 校验 icns/PNG 格式正确。`tauri.conf.json` bundle.icon 由临时 assets 引用改回标准 `icons/` 路径。
- 用户 `pnpm i` 首次输出 `ERR_PNPM_IGNORED_BUILDS: electron@45.4.1` 为 lockfile 同步过渡期提示（electron 已随本轮从依赖移除，第二次 `pnpm i` 已 "Already up to date" 无报错），非当前问题。`cargo check` 仍未执行：本机仍无 Rust 工具链（本轮实测），待用户 `rustup` 安装后运行。
- 托盘图标修正（用户质疑 SVG 支持后）：澄清 Tauri 工具链仅接受位图（`tauri icon` 仅 PNG、`Image` API 仅 PNG/ICO），SVG 不可直用；若以 SVG 为源可用 macOS 自带 `qlmanage -t -s 1024` 零安装转换。托盘由复用 1024 放大图改为 `tauri::include_image!` 编译期嵌入原始 32px `trayTemplate@2x.png` 并启用 `icon_as_template(true)`（菜单栏随深浅色反色，对齐原 Electron 模板图行为），`tauri` features 增加 `image-png`；双击托盘空占位补为真实打开管理台。
- **P0 编译验证通过（用户安装 Rust 工具链后 `cargo check` 实测）**：首轮 11 错误 + 1 警告，全部修复至 `Finished dev profile` 零错误零警告。修复类别：① `versions()/snapshot()` 的 `AppError` 无法自动转命令层 `String`，改显式 `map_err`；② `TrayIconBuilder::with_id` 返回具体 `Wry` 类型，泛型 `<R>` 签名不匹配，`setup_tray` 改用具体 `AppHandle`；③ `TrayIcon` 无 `menu()` getter，改为 managed `TrayHandle`（存 MenuItem 句柄，`set_text`/`set_enabled` 直接更新，不重建菜单）；④ parking_lot `MutexGuard` 跨 await 导致 future 非 Send，守卫收缩到同步段（读版本/期望状态与提交恢复点分段）；⑤ `State` 借用不能进 `'static` future，新增 `GatewayControl`（service/gateway Arc 提取）；⑥ `quit_all` 中 State 借用与 `app` move 冲突，改为块作用域内提取 Arc；⑦ `spawn_tray_status_listener` 先完成首帧 emit 与 subscribe 再 move app；⑧ `MenuItem` 无默认泛型参数，补 `<Wry>`；⑨ manage 处变量名与声明不一致修正；⑩ 未使用 import 因 `GatewayControl` 引用消除警告。
- **P0 仍未验证**：GUI 实机（APP 启动、托盘操作、关窗隐藏、退出链、WebView、IPC 和事件推送）未运行。

## 2026-11-24 · Tauri P1：管理内核写事务与应用回执

- 接通上游服务和模型路由的新增、修改、删除。SQLite 在同一事务内保存定义、清理已删除路由的工具分配并递增保存版本。局部更新保留未提交的能力配置；模型发现地址变化时拒绝使用旧结果。
- 保存与应用串行执行。运行中的网关控制器确认新快照后，原子提交应用版本和同版本恢复点；应用失败保留保存结果、旧恢复点及其凭据，并返回脱敏错误。配置保存不推进工具同步版本。
- 实测 `cargo test --offline`：3 项通过，覆盖凭据补偿、路由与工具分配事务、应用失败及重试。`cargo check --offline` 通过。测试使用内存 SQLite、内存凭据与占位网关控制器，未访问真实钥匙串或 WorkBuddy 配置。

## 2026-11-24 · Tauri P2：进程内 HTTP 网关与协议转换

- 占位网关替换为 axum 回环服务：精确 Host/同源/Bearer 校验、完整 alias 精确匹配、快照按请求捕获、凭据与上游请求头隔离、禁自动跳转、30s 响应头/120s 整请求超时、停止时拒绝新请求并排空或取消在途。测试覆盖本机边界、鉴权、未知路由、Chat 透传与 SSE 字节透传、停止取消。
- 完整移植 Responses/Chat 双向转换：Chat 请求到 Responses 的 instructions/input/tools/tool_choice/token/结构化输出/reasoning 映射；非流式响应聚合文本、拒答、工具调用和 usage；流式事件逐条转换并在 `response.completed` 后补 `[DONE]`。HTTP 200 中的失败、空输出、无终止事件均按 502 分类；首字节后失败断连且不补 JSON；首字节前失败仍返回脱敏 JSON。未覆盖的 Responses 高级字段不向下游透传。
- 启动恢复按 `gateway_desired` 与恢复点决策：用户停止后不拉起；无恢复点或版本异常使用最新保存配置；有恢复点则即使保存版本更新也按恢复点版本启动。意外退出按 1s/2s/4s 退避最多恢复 3 次，显式启动重置计数，用户停止抑制恢复。
- 实测 `cargo test --offline`：19 项通过、0 失败；`cargo check --offline` 通过。测试全部使用内存 SQLite、内存凭据、随机回环端口与 mock 上游，未访问真实密钥、WorkBuddy 配置或真实 Provider。仍未验证：Tauri GUI/IPC 实机、真实 Provider 协议兼容性和进程重启的持久化恢复。

## 2026-11-24 · Tauri P3：模型发现、工具目标与导入导出

- 模型发现改为 Rust 实现：只查询已保存的 `/models`，不试探路径、不跟随重定向；稳定映射认证/重定向/接口缺失/格式错误码；兼容 camelCase、snake_case、OpenRouter、models.dev 与 Ollama 原生能力字段，目录补缺并区分 upstream/catalog 来源。
- 工具目标接通 SQLite 持久化与 owner 增量合并：默认 WorkBuddy 目标初始化、绝对路径规范化与重复占用检查、演示目录隔离、目标 CRUD/选择校验；预览令牌一次性、5 分钟 TTL、绑定目标/版本/路径/摘要；写入前重新校验配置路径并确认运行中的网关已应用最新配置。
- 文件写入实现原文 SHA-256 基线比对、0600 独占锁、原文备份、0600 临时文件 fsync 与原子替换；空投影需显式确认，外部改动拒绝旧批准，默认目标写入后推进 synced 水位。SHA-256 由内置实现提供，未新增依赖。
- 导出剥离凭据引用与密钥；导入仅追加，拒绝秘密字段、未知字段、重复 ID/code/alias 和缺失能力的能力来源。
- 实测 `cargo test --offline`：25 项通过、0 失败；`cargo check --offline` 通过。测试使用内存 SQLite、随机回环端口与隔离临时目录，未访问真实 WorkBuddy/CodeBuddy 配置或真实 Provider。GUI/IPC 实机、打包签名与真实客户端写入仍未验证。

## 2026-11-24 · P0–P3 收口 review

- 静态对账前后端契约发现并修复 4 个阻断项：`TargetSelection` 改为 camelCase 且拒绝未知字段；导出文件现可原样导入；`post` 接受前端已有的 signal 参数；`removalImpacts` 补全返回类型。另修复两项一致性问题：`CONFIG_CONFLICT` 现在携带白名单 details，公开目标状态不再下发 owner。
- 实测 `cargo test --offline`：26 项通过、0 失败；`pnpm exec tsc --noEmit -p apps/web/tsconfig.json`：通过。review 未发现剩余阻断项。
- 非阻断遗留：`app://error` 暂未被 WebView 订阅；`AppState.targets` 前端类型仍为可选；旧式 HTTP method 映射较宽松；Tauri IPC 不支持真正的请求取消，前端 signal 仅用于忽略过期结果；`sync_workbuddy` 保留映射但当前 UI 主要经目标确认写入完成同步。

## 2026-11-24 · P4 前修复与首轮打包

- 按 review 决策完成 P4 前收口：`app://error` 已由 WebView 订阅并展示；`AppState.targets` 前端改为必填并严格校验；旧式路径映射收紧 method 白名单；删除未使用的 `sync_workbuddy` IPC 暴露，工具写入统一走目标预览 + 用户确认。测试同步改为覆盖目标状态反馈。
- 实测 `cargo test --offline` 26 项通过，前端 `tsc --noEmit` 与 `model.test.ts` 22 项通过。
- 首轮 P4 构建：前端 Vite 构建通过；Tauri 产物构建通过；bundle identifier 从 `com.buddymux.app` 修正为 `com.buddymux.desktop`；`.app` 已 ad-hoc 签名并通过 `codesign --verify --deep --strict`，dmg 已重建。
- GUI 实机首启崩溃已定位：崩溃日志显示主线程在 `didFinishLaunching` 阶段 abort。隔离目录直启复现出 `service.rs` 的 “there is no reactor running”，根因是在 Tauri setup 同步段直接 `tokio::spawn` 启动崩溃恢复监听。已改为先进入 `tauri::async_runtime`，再启动监听并执行启动恢复。隔离直启 5 秒后进程仍存活、无 panic。原始崩溃日志保留在 `logs/error-20261124205333000.txt`。
- 补齐 GUI 初始可见性缺口：主窗口默认隐藏防首帧闪烁，但此前只有托盘动作能显示。前端挂载后立即调用 `getCurrentWindow().show()` 和 `setFocus()`；Tauri capability 已包含对应权限。
- 实机进程级冒烟通过：隔离目录两次启动 `/health` 均返回 200；未授权 `/v1/models` 返回 401 和 `UNAUTHORIZED`；首轮 SQLite 状态为 `saved/applied/synced=0/0/null` 且恢复点存在；SIGTERM 关闭后重启仍能用同一恢复点拉起网关，两轮进程日志均为空。Accessibility 查询窗口被系统权限限制，窗口可见性已由代码修复但还待用户手动确认；WebView 内部 IPC 往返仍待实机验收。
- 按用户决策，Tauri 版本改用独立数据库 `buddymux.db`，不再与旧版 `state.db` 冲突。首次启动若新库不存在，使用 SQLite `VACUUM INTO` 从旧库只读复制（含 WAL 已提交数据），随后只在新库执行 schema/capability/target 迁移；旧 `state.db` 原文件不修改。迁移后新库另存时间戳备份。新增旧库夹具测试确认旧文件仍保留 `payload` 结构、新文件完成迁移。全量 Rust 测试 27 项通过；最终 `.app`、dmg（含 `/Applications` 入口）、签名已重新生成。
- 用户实机仍见 `get_state` 返回 `OPERATION_FAILED`。逐段诊断真实新库副本：`definitions=13/41`、`versions=125/125/125`、`targets=2`、`service.state()` 均成功，说明数据迁移本身可用。为避免工具目标字段的局部解析失败让整个配置页打不开，`state()` 改为对目标状态与元数据降级展示，并把定义/版本读取拆为明确错误码 `STATE_DEFINITIONS_FAILED` / `STATE_VERSIONS_FAILED`。临时诊断测试已删除，全量 Rust 测试仍为 27 项通过；`.app`/dmg/签名已再次重建。
- 实机界面仍报“工具接入状态响应格式无效”。生成真实状态载荷定位到 `TargetModel` 未启用 camelCase：后端发出 `provider_id`，前端要求 `providerId`；历史回执也因此被当作无回执。已补 `serde(rename_all = "camelCase", deny_unknown_fields)`，旧库夹具测试同步覆盖回执 `providerId` 序列化/反序列化。真实载荷复查 `desiredModels[0].providerId` 与历史回执均正确；前端 `tsc`、27 项 Rust 测试、`.app`/签名/dmg 已重建。
- 界面通过后启动网关报 `CREDENTIALS_MISSING`。对照旧版 `SystemCredentialStore`，Rust keyring service 错写成小写 `buddymux`；旧版实际是 `BuddyMux`。已对齐旧 service 名，使 `state.db` 迁移到 `buddymux.db` 的 Provider 凭据引用和本机网关 token 引用可复用。只检查钥匙串条目存在性（不读取密钥）：本机 token 与全部 13 个 Provider 引用均存在。正式 `.app` 已重新构建并 ad-hoc 签名，dmg（含 `/Applications` 入口）已重建且校验通过。

## 2026-11-24 · APP 包裁剪第二轮：语言包源头排除 + 依赖生产清理（291M→269M）

- 用户质疑 Electron 形态过大。先量化体积构成：`Electron Framework` 二进制 198M（Chromium 硬底，不可裁）、ICU/资源 pak 24M（必需）、223 个 `.lproj` 语言包 15M、自动更新框架 <1M、包内依赖 33M、前端 dist 440K。结论：裁剪天花板约 23M，Electron 二进制决定 APP 版只能在 270M 级别。
- 落地两项安全裁剪（`scripts/build-app.mjs`）：
  1. **语言包源头排除**：`cp` Electron.app 时用 `filter` 只保留 `en*` / `zh*`（含性/数变体），223→16 个。放在拷贝阶段而非拷后删除，规避环境批量删除阈值（单轮 50 个）。
  2. **依赖生产清理**：删除 900 个 `.d.ts`/`.map`/README/LICENSE 与纯 TS 源码目录（zod/src 的 332 个 `.ts`，运行时零引用，经扩展名与 index.js 引用检查确认）。包内 node_modules 33M→19M，`.d.ts` 残留 0。保留 `.node`/`.js`/`.json`/`.wasm`，跳过符号链接本体。
- **踩坑并修正**：初版把 `Squirrel/ReactiveObjC/Mantle` 当"无 autoUpdater 引用即可删"，包内运行时验证直接 `dyld: Library not loaded: @rpath/Squirrel.framework/Squirrel`。`otool -L` 实证 Electron Framework 二进制在 dyld 层硬链接这三个框架，与业务代码无关。已恢复，并在脚本注释固化原因。三个框架共 <1M。
- 顺手修复：`finally` 原本只在失败时清 stage，导致成功打包也遗留临时目录；改为总是清理，并清掉历史 8 个残留。
- 产物：`BuddyMux-20261124-091015.app` 269M、dmg 136M（对比 065645 的 291M/150M）。验证：`codesign --verify --deep --strict` 通过；包内 Electron 运行时实测 zod 解析、server/gateway/core/adapter 四个编译产物 import 全通过；关键资源（icudtl.dat、resources.pak、入口、图标）齐全。**未验证**：GUI 实机点击与本环境 `open -W` 被 SIGTERM、`ps` 被禁，无法在沙箱内做窗口级验收；签名链有效不等于 Keychain 实机读写已复验。
- 遗留：091015 之前两个失败/中间包（090920 缺框架、065645 未裁剪）仍在 releases，未自动删除，待用户决定清理。

## 2026-11-24 · APP 包四项补齐：体积裁剪 / 图标 / 签名 / dmg，GUI 启动实机通过

- 用户指出四点缺失：体积未裁剪、UI 启动失败弹窗不管、未做 dmg、托盘图标没给 app 用。逐项修复。
- **启动失败根因**：用户截图「无法读取或保存本机网关凭据」= `loadLocalToken` → `SystemCredentialStore` → `@napi-rs/keyring`。包内实测 `KEYRING_FAIL Platform failure: Info.plist无效（plist或签名已被修改）`——我改了 Info.plist 却没重签，macOS Keychain 拒绝被篡改签名的应用。对照：原始未改的 Electron.app 下 keyring 读写 OK。修复：分层 ad-hoc 签名（framework Versions/A → 4 个 helpers → app bundle），重签后 `KEYRING_OK`。此前我误判为「入口没执行」，用户截图纠正。
- **体积**：tree-shaking 对 Node 后端无效，改用依赖闭包裁剪——从 4 个运行时依赖入口遍历 package.json dependencies（作用域包路径需回到 `node_modules/` 再拼 dep），只拷 73 个可达 store 条目；原样拷 pnpm 隐藏 hoist 目录并删悬空链接（手写重建会把链接指回源工程，已弃用）。`.app` 559M→**294M**，dmg **150M**。
- **图标**：托盘 Lucide network @2x PNG 经 sips 生成 5 档 iconset + iconutil 合成 `buddymux.icns`，CFBundleIconFile 接入。
- **dmg**：hdiutil `-format UDZO` 产出 `BuddyMux-<stamp>.dmg`。
- **GUI 实机验证通过**：`BuddyMux-20261124-065645.app` 启动后主进程监听 12331、网关 12332，login-url.txt 0600 生成；`/api/session?bootstrap=` 200 + 端口对应 cookie；`/api/state` schema PASS（gateway=running）；页面加载新 bundle `index-QGfK2LGM.js`。全量测试 268/268。旧失败包已清理，仅留最新 app+dmg。
- 边界：ad-hoc 签名未公证，首次打开需右键「打开」；未做 Developer ID 签名/公证、升级卸载。

## 2026-11-24 · APP 打包脚本落地（ADR-012，产出可运行 bundle，签名公证待定）

- 新增 `scripts/build-app.mjs` + `pnpm build:app`：零新依赖（不引入 electron-builder），复用 release-local 的依赖组装思路，产出 `releases/BuddyMux-<时间戳>.app`。流程：vite build + tsc release 编译 → 拷 Electron.app（**`verbatimSymlinks:true` 保留 framework 的 `Versions/Current→A` 链接**，否则 `icudtl.dat not found` 启动即崩）→ 放入 `Contents/Resources/app/`（发布入口 + 共享壳逻辑 + 编译产物 + web/dist + 托盘图标 + 包内 node_modules）→ 改 Info.plist（标识 `com.buddymux.app`、名称 BuddyMux、`LSUIElement=true`）→ 校验链接可迁移。
- 壳逻辑抽到 `apps/desktop/src/bootstrap.mjs`，入口分 `main.mjs`（开发，tsx+dev 端口）与 `main.prod.mjs`（发布，编译产物+prod 端口），两者共享全部窗口/托盘/生命周期实现，避免漂移。
- 实测：打包成功（首个包 `BuddyMux-20261124-064143.app`，约 559M）；包内编译产物用包内 Electron 运行时（`ELECTRON_RUN_AS_NODE`）无 tsx 成功 `import('./build/apps/server/src/index.js')` 拿到 `startManagement`；Info.plist 标识/名称正确、符号链接完好；全量测试 268/268。
- 未验证/边界：未签名 APP 在当前环境 `open`/直接二进制均未进入 app 入口（子框架 ad-hoc 签名 `unsealed contents`），故 GUI 端到端启动未通过——签名公证方案待定（ADR-012 已标注）；应用图标暂用 Electron 默认 icns；体积未优化（pnpm store 全量入包）；5 个失败尝试包已清理，仅留最新一个。

## 2026-11-24 · 端口整体规划落地 + 修复桌面 APP「无法读取本地配置」

- 端口方案（用户裁定，统一 5 位）：生产 `12321`/`12322`、桌面 dev `12331`/`12332`、demo `12341`/`12342`、test `12351`/`12352`；`123` 专属段，倒数第二位定用途、个位定角色（1=管理/2=网关）。本轮整体落地：CLI 默认 + option + service install（`apps/cli/src/index.ts`）、桌面 dev（`main.mjs`）、`pnpm dev` 与 release 隔离试跑提示、全部测试夹具端口，README 同步。test 段 `12351/12352` 本轮未分配真实监听（夹具用 prod 值保持语义），作为后续测试保留段记录。
- 桌面 APP「无法读取本地配置」根因：`apps/web/dist` 构建于 11-21 13:53（旧 schema），后端 state 已在 11-23 增加字段，旧 bundle 的 `parseAppState()` 判「响应格式不完整」→ `view=error`。现场证据：从运行实例（14321）抓 `/api/state`（26KB），用**当前源码** schema 逐字段校验全部通过（providers/routes/versions/gateway/workbuddy/lastError/targets=2 全绿）；`pnpm build` 后 dist 从 365.9KB→407.11KB，bundle 时间戳更新到 11-24 06:26。结论：**dist 陈旧，非后端响应问题**；重新构建即可。前端无硬编码端口/host/cookie（cookie 名按端口动态生成），API 全走同源相对路径。
- 验证（新 dist + 新端口）：桌面 APP 重启后监听 `12331`/`12332`，`index.html` 引用新 bundle `index-QGfK2LGM.js`（与 dist 一致，旧 `index-CbEfENfD.js` 已不再服务）；`/api/session?bootstrap=` 200 且 cookie 名按新端口 `buddymux_session_12331` 动态生成；`/api/state` 680B，用当前源码 schema 校验 PASS（gateway=running/port=12332）。证明「无法读取本地配置」由陈旧 dist 引起，重新 build 后消除。未做 GUI 自动化截图确认视觉。

## 2026-11-23 · 托盘状态从 4 秒轮询改为事件推送（用户质疑后采纳）

- 用户连续质疑「为什么还要 4 秒轮询？没有事件机制吗？为什么不能改？」。此前以「状态赋值分散、改核心风险大」为由不采纳事件驱动，复核后承认站不住脚：赋值点收口是机械改动且有全量测试护栏，属于把「不想动核心」包装成技术判断。
- 落地（事件驱动替代轮询）：`GatewayController` 新增 `onStateChange` 选项与 `setOnStateChange()` 动态注册；全部 8 处 `this.state = …` 收口到 `setState()`（state/version/error 变化才通知；构造注册与动态注册两个监听源各自 try/catch 隔离——初版合并隔离被新测试抓出「一个监听抛异常吞掉另一个通知」缺陷，已修）；`GatewayLike` 接口加可选 `setOnStateChange`（mock 无此能力时空操作）；`ManagementService.setGatewayStatusListener()` 透传注册。桌面壳订阅事件刷新托盘，删除 `setInterval`；`quitAll` 改为先注销监听再 `close()`，退出竞态从根上消除；`startGateway/stopGateway` 移除手动 `refreshTray`（事件覆盖，含管理页操作与崩溃自动恢复）。
- 测试：`controller-crash.test.ts` 新增 2 用例——事件序列 starting→running→stopping→stopped 且同值不重复推送；监听方抛异常被隔离且动态注册生效。全量 268/268；源码 typecheck 0 错误（既有 test 文件错误未触及）。ADR-011 托盘语义与已知边界同步改为事件推送。
- 未验证：GUI 实机点击托盘与退出链复验（事件机制有单测覆盖，退出竞态已从代码路径上消除）。

## 2026-11-23 · 托盘图标改用开源 Lucide network

- 用户反馈原托盘图标（纯黑圆角方块）辨识度差，要求改用开源图标。采用 Lucide `network`（ISC 许可，官方 viewBox 0 0 24 24 的 3 个 rect + 2 条 path；来源 `https://raw.githubusercontent.com/lucide-icons/lucide/main/icons/network.svg`）：顶部入口节点 + 两个下游节点 + 汇聚连线，语义贴合 BuddyMux 多上游路由台。
- `apps/desktop/scripts/make-tray-icons.mjs` 重写绘制层：保留原零依赖 PNG 编码，新增圆角矩形/线段有向距离与 4x 超采样抗锯齿，按 Lucide 几何重绘；`stroke-width` 取 2.2（Lucide 默认 2 略加粗适配菜单栏）；注释已按约定带中文名。
- 运行 `node scripts/make-tray-icons.mjs` 重新生成 `assets/trayTemplate.png`（16x16）与 `trayTemplate@2x.png`（32x32）；`file` 校验均为 8-bit RGBA、非隔行；读回图像确认 network 形状正确。`main.mjs` 的 `setTemplateImage(true)` 路径未改，菜单栏自动反色行为保持。
- 未验证：未在真实 macOS 菜单栏实机查看反色效果（无 GUI 自动化）；未改托盘菜单/状态逻辑；未执行 Git。

## 2026-11-23 · 修复退出卡死（Database is not open）+ 托盘轮询与登录链接安全审查

- 用户实机报错：托盘「退出 BuddyMux」弹 `Uncaught Exception: Error: Database is not open`（`Repository.definitions` → `ManagementService.state` → `readStatus` → `refreshTray` → 定时器），关不掉 APP。根因：`quitAll` 里 `runtime.close()` 关了 SQLite，但 4 秒轮询的 `setInterval` 未清除，继续读已关闭的库。
- 修复（`apps/desktop/src/main.mjs`）：保存 `statusTimer` 句柄，`quitAll` 第一步 `clearInterval`；`readStatus` 在 `quitting`/无 `runtime` 时直接返回 stopped 并 try/catch；`refreshTray` 防 tray 已销毁。
- 关于 4 秒轮询的审查结论：launchd 时代轮询 `launchctl print` 是无奈；APP 即服务后服务在同进程，`service.state()` 是进程内调用，轮询只用于托盘状态展示，问题从来不是轮询本身，而是退出时没停。旧 Agent 建议「改读 `/api/state`」方向对（别解析 launchctl 文本），但当前架构下应直接读 `runtime.service.state()`；「改事件驱动」需改服务层（状态赋值分散、只有 onCrash 回调），风险大于收益，暂不采纳；「Windows 托管（计划任务/NSSM）」前提已被 ADR-011 推翻（APP 自带 Node 自拉起，登录自启用 `setLoginItemSettings`），不作待办。
- 采纳旧 Agent 建议 1（安全基线）：`BrowserWindow` 显式 `webPreferences: { nodeIntegration:false, contextIsolation:true, sandbox:true }`；新增 `isLocalManagementUrl()`，只接受 `http://127.0.0.1:<managementPort>` 且带 `bootstrap` 参数的链接，落盘 `login-url.txt` 被篡改指向外部时拒绝加载，防止 APP 变成页面载体。
- 验证：语法检查通过；桌面单测 5/5、全量 266/266、typecheck 桌面相关 0 错误。退出链真机复验因 GUI 环境未获批准未重跑；代码层面竞态已消除（定时器先停 + 状态读取保护）。用户 release 实例（14421/14431）全程未动。

## 2026-11-23 · 架构改用「桌面 APP 即服务」，淘汰 launchd 分发路径（ADR-011）

- 用户裁定生命周期：关窗口只关窗口（托盘在、管理服务与网关都不停）；任何「停」只由用户显式操作（管理页网关启停、托盘启停网关、托盘退出）；托盘「退出 BuddyMux」= 停网关+停服务+退 APP。首次打开如何启动服务此前是空缺（壳只做 `kickstart` 已安装 plist，全新用户菜单灰、README 让用户跑 CLI）。
- 质疑 launchd 依据后重审：`planServiceInstall` 用 `process.execPath`（本机 Node），README 明说发布包用本机 Node——阶段一 launchd 从未解决「APP 自带运行时」。分发阶段要么让 plist 指向 `.app` 内路径（签名/公证/升级脆弱），要么再带一份 Node（与 Electron 内嵌 Node 重复、体积翻倍），均不合理。改为 APP 主进程用自带 Node 直接 `startManagement`。
- 实测：Electron 45.4.1 内嵌 Node **24.22.3**，`node:sqlite` `DatabaseSync` 可用（>=22.13 满足）；在有 `@buddymux/server` 链接的包目录下，Electron 运行时 + `NODE_OPTIONS=--import tsx` 成功 `import('@buddymux/server')` 拿到 `startManagement`。`node:sqlite` 兼容性不是阻塞项（用户纠正，收回此前过度谨慎），仍有 `better-sqlite3`/`sql.js` 退路。
- 决策落档 ADR-011：保留 ADR-009 的 `gateway_desired`/恢复点/网关崩溃限次（产品语义），取代其 launchd plist 安装/自启/崩溃重拉与 ADR-010 的 launchctl 薄代理边界；CLI `service` 命令保留给本机发布包用户。ROADMAP §3、README 同步。
- 本轮先改文档与代码实现；打包/签名/分发与升级卸载另行设计。
- 代码落地：`apps/desktop/src/main.mjs` 重写为主进程 `startManagement`（real，开发端口默认 14321/14331，与用户 release 生产实例隔离；CLI 生产默认端口未改动，由用户命令行指定）加载登录链接、关窗 hide、`quitAll` 幂等收尾；`service-control.mjs` 改为网关状态菜单（启动/停止网关 + 退出），删去全部 launchd 依赖；`service-control.d.mts` 补类型声明；测试改为 5 个网关状态用例。开发态用 `@buddymux/server` workspace 依赖 + `NODE_OPTIONS="--import tsx"`（用户 `pnpm install` 后链接已生成），发布态改编译产物包名。
- 验证：`node --check` 两文件通过；桌面单测 5/5；Electron 运行时（RUN_AS_NODE + tsx）隔离临时目录全链路实跑——服务启动（`url` 生成、`gateway.state=stopped`、`mode=real`）→ `startGateway`（running）→ `stopGateway('user')`（stopped）→ `close()` 清理，全部通过；全量测试 266/266。typecheck 桌面相关错误清零（加 `.d.mts` 解决隐式 any），剩余 6 个为既有错误（gateway/server/workbuddy-adapter 测试文件，本轮未触及）。未运行真实 GUI 点击（无 GUI 自动化）、未重打包、未 Git、未触碰真实 WorkBuddy/配置。
- 开发端口隔离：用户已在 release 命令行指定生产端口运行；桌面 APP 默认开发端口改为 `14321`/`14331`（可由 `BUDDYMUX_MANAGEMENT_PORT`/`BUDDYMUX_GATEWAY_PORT` 覆盖），CLI 生产默认端口未改动（曾误改已全部还原）。真实 GUI 实机验证（隔离数据目录 + 默认开发端口）：Electron 主进程+网关子进程分别监听 14321/14331，`login-url.txt` 0600 落盘，`/api/session?bootstrap=` 交换 200 并下发会话 Cookie，`/api/state` 返回 `mode=real`/`gateway.state=running`/隔离 workbuddy 路径；走 API 停网关→端口释放、启网关→恢复监听；SIGTERM 触发 `quitAll` 后两端口释放、登录文件清理、无残留。
- 设计审查：`服务未安装` 是旧 launchd 托盘概念，新实现已彻底清除（仅测试里一条断言防回归）；托盘菜单只有网关状态/打开管理台/启停网关/退出。审查中修复真 bug：`openManagement` 失败分支调用了不存在的 `loadPlaceholder`（定义为 `placeholderUrl`），已改为 `win.loadURL(placeholderUrl(...))`，并把旧的 launchd 思维占位文案改为启动失败诊断提示。

## 2026-11-23 · 桌面壳会话引导适配：令牌改为服务存活期内可重复交换

- 用户实测壳发现缺口：bootstrap 令牌一次性（security.ts `consumed`）+ session/CSRF 进程内存态 + cookie 无 Max-Age 三者叠加，壳重启后必然进不了管理台（cookie 丢失且链接已消费），须重启服务才能恢复——死锁。
- 适配（方案 1 内最小改造）：`exchange` 移除一次性消费，令牌在服务存活期内可重复交换；壳 `openManagement` 每次重放当前 login-url.txt 链接，幂等重建会话。自愈覆盖壳重启/服务重启/会话失效三场景。安全复核：链接文件 0600 + 壳同 uid，一次性防重放收益趋近零，放开无新增暴露面。
- 方案裁定（用户提出两方案，已定）：WebView 加载 `http://127.0.0.1:port`（方案 1）为正确延伸；`app://`+IPC bridge 否决——会话已 HttpOnly、推理 Bearer 本就不进前端（ADR-007），改造只扩大攻击面。写入 ADR-010「会话引导与壳生命周期适配」。
- 测试：app.test.ts「bootstrap 一次消费」改为「服务存活期内可重复交换」，断言重放 200+Set-Cookie。全量 265/265。未重打发布包、未 Git。
- 已知偏差（本轮未改）：托盘状态语义是「launchd 服务安装/运行」；前台 `./start` 也写 login-url.txt（壳此时打开管理台实际可用）但托盘仍显示未安装——状态探测语义待壳验收后统一（可加管理端口可达性探测）。

## 2026-11-23 · Electron 桌面壳实机启动验收（手动就位二进制）

- 背景：`pnpm rebuild electron` 在本机无输出、退出码 0，但 `dist/`、`path.txt`、下载缓存均未生成——pnpm 11 的构建脚本门禁静默跳过了 Electron 的 install 脚本。改由用户手动从镜像下载 zip（`https://npmmirror.com/mirrors/electron/45.4.1/electron-v45.4.1-darwin-arm64.zip`，121MB，SHA256 与包内 `checksums.json` 一致）并解压到 pnpm 真实目录 `node_modules/.pnpm/electron@45.4.1/node_modules/electron/`，写 `path.txt`、`dist/version`、移 `electron.d.ts`。项目根新增 `.npmrc`：`registry=https://registry.npmmirror.com/` + `electron_mirror=https://npmmirror.com/mirrors/electron/`（后者只作用于 postinstall 下载，不随 registry 生效）。
- 首启被 `SIGKILL`：根因是手动从 Downloads 解压的 `Electron.app` 带 `com.apple.quarantine` 隔离属性且签名失效（`code has no resources but signature indicates they must be present`）。修复：`xattr -cr Electron.app` + `codesign --force --deep --sign - Electron.app`，校验通过。
- 实测通过：`pnpm desktop` 进程树完整（主进程 + GPU/网络/渲染子进程），稳定存活 14s+ 无报错；托盘图标为合法 16/32 RGBA 模板 PNG；数据目录一次性登录链接在位（0600，含 bootstrap token）；向启动器发 SIGTERM 触发退出链后无残留 Electron 进程。launchd 服务未安装（托盘据此显示"服务未运行"，符合预期，需先 `service install` 或点"启动后台服务"；托盘仅做 launchctl 薄代理）。
- 未验证：关窗=隐藏、托盘菜单点击、一次性链接复用重载（无 GUI 自动化，仅进程级与静态资源验收）；真实管理台页面渲染未在桌面壳内截图确认。未执行 Git、未改业务源码、未触碰真实 WorkBuddy/CodeBuddy 配置。

## 2026-11-23 · Electron 桌面壳 spike（窗口+托盘，ADR-010）

- 选型落档：ADR-010（`docs/ARCHITECTURE.md`）。Electron 45.4.1（devDependencies，用户安装）；壳只做窗口（加载管理台登录链接）+托盘（状态/打开/启动/退出）+launchctl 薄代理，业务仍在管理服务，launchd 托管语义不变（方案 B：关窗=隐藏，退出=bootout+退出壳）。
- 新增 `apps/desktop/`：`src/main.mjs`（生命周期、单实例锁、隐藏 Dock、close→hide、before-quit→quitAll）、`src/service-control.mjs`（servicePaths/parseServiceStatus/buildMenuTemplate/trayTooltip 纯函数）、`scripts/make-tray-icons.mjs`（生成 trayTemplate(@2x).png 模板图标，已运行生成）、`test/service-control.test.ts` 4 用例。
- 配套：根 `pnpm desktop` 脚本；`pnpm-workspace.yaml` allowBuilds 增加 electron（postinstall 下载二进制需用户审查确认）；`release-local.mjs` store 拷贝过滤 `electron`/`@electron+*`，壳二进制不进服务发布包；`apps/desktop` 刻意不在 tsconfig.release/release 清单中（spike 不随服务包分发）。
- 验证边界：electron 未安装，壳未实机运行；已验证仅纯函数单测与全量回归。实机待用户 `pnpm install` 后 `pnpm desktop` 验收：托盘状态、关窗服务继续、退出语义、一次性链接复用。未 Git。
- AGENTS.md 源码导航、README 桌面壳章节同步。
- 后续实测补充：用户已执行 `pnpm install`（electron npm 包与 store 就位），但 dist 二进制未下载（postinstall 未跑，`path.txt` 缺失），壳仍未实机启动；需用户执行 `pnpm rebuild electron`（或重装并允许构建脚本）后 `pnpm desktop` 验收。静态验证已过：三个 .mjs `node --check` 通过；图标为合法 PNG（16/32 RGBA，file+sips 校验）。实测发现 release-local.mjs 两处修复：store 拷贝须同时排除 electron 家族包目录与 `.pnpm/node_modules` 隐藏 hoist 链接（只排包目录会留悬空链接导致 validateLinks 失败）；`finally` 清理 `rm` 加 catch，避免清理失败掩盖发布主错误（曾导致真实错误被 sandbox 删除策略报错顶掉）。发布包体积 283M 为 store 全量拷贝既有基线（154010 已 265M），非 electron 泄漏。

## 2026-11-23 · 显式启动始终加载最新保存配置

- 评审发现与用户重申的「保存即应用」存在残留冲突：网关停止期间保存 Provider/路由后，显式启动仍按旧恢复点恢复（recovery.test.ts 原「未确认的保存不生效」用例），停止期间的修改可能不生效。
- 修正：`startGateway` 一律用当前最新保存定义启动（`applyLatest('start')`），成功后更新 applied 与恢复点；显式启动是用户明确意图，不受恢复点约束。`restoreGateway`（服务重启/自启自动恢复）保持有恢复点按恢复点恢复、无恢复点用当前保存配置启动不变。崩溃限次恢复仍只用恢复点。
- 新用例「真实模式显式启动总是加载最新保存配置并更新恢复点」覆盖停止期间保存→显式启动路径（snapshot.version=2、routes=1、applied=2、恢复点=2）。定向 recovery+crash-recovery 14/14；全量 261/261 通过（含此前偶发的目录锁跨进程用例）。
- 文档同步：ROADMAP §2 重启语义表重写为「保存即应用一体 + 显式启动加载最新保存 + 自动恢复用恢复点」三分支；ARCHITECTURE ADR-008 显式启动行同步。未重打发布包、未 Git。

## 2026-11-23 · 修正「无恢复点须先应用」的语义倒退

- 背景：用户实测发布包，首次启动管理端后添加 Provider、点「启动网关」报 `GATEWAY_NOT_APPLIED`。经核查该行为是上轮 ADR-008 引入的错误设计：一个只在崩溃恢复有意义的内部快照，被错误抬高成启动网关的准入门槛，凭空造出产品中不存在的「应用」步骤，与「保存即应用、仅同步到工具为独立动作」和「`./start` 管理服务+网关一起起」的定义冲突，且形成死锁（网关没起→不自动 apply→无恢复点→拒绝启动）。
- 修正：`startGateway`/`restoreGateway` 在无恢复点（首次使用 / 旧库升级 / 恢复点损坏）时用当前保存配置直接启动，成功即建恢复点；删去 `GATEWAY_NOT_APPLIED` 及「请先应用」提示。有恢复点时仍按恢复点恢复——用户此前确认的「不拿未确认的保存冒充上次生效」边界原样保留。CLI 启动提示、ADR-008、README、ROADMAP、PROGRESS 对应表述同步更新。
- 测试：`recovery.test.ts` 无恢复点的两用例由「拒绝/保持停止」改为「用最新保存拉起网关」，损坏用例改为「拉起不致命」；demo 用例更名。recovery 9/9；全量 261 用例 260 通过，唯一失败为 `runtime.test.ts` 目录锁跨进程偶发（单跑 3/3 绿，与前几轮一致，未触碰 `data-lock.ts`）。
- 重新生成发布包 `releases/buddymux-20261123-151320-LMQCS6`；未执行 Git、未触碰真实实例。

## 2026-11-23 · launchd 托管、期望状态与网关崩溃限次恢复（ADR-009）

- 期望状态持久化：state 表新增 `gateway_desired`（running/stopped/未设置，含旧库 ALTER 迁移）。显式启动写 running、显式停止写 stopped；干净关停（`close()` 走 `stopGateway('shutdown')`）不改期望状态。服务重启/自启恢复先读它：stopped 不擅自拉起，未设置或 running 按恢复点恢复（路线图 §2 主动停止分支）。
- 网关崩溃限次自动恢复：`GatewayController` 仅在 running 状态意外退出时回调 `onCrash`（apply 失败路径先标 `stopping`，启动失败不在 running 态，均不误报）；`ManagementService.handleGatewayCrash` 按恢复点自动重启，最多 3 次、退避 1s/2s/4s，限次仅由显式启动/停止/应用重置；恢复失败进 configurationError，不静默换配置。`GatewayController` 增加 `spawn` 注入点供测试使用。
- launchd 托管命令（仅发布包编译产物，源码模式拒绝）：`apps/cli/src/service.ts` 提供 `planServiceInstall`/`buildLaunchdPlist`（纯函数）与 `installService`/`uninstallService`/`serviceStatus`/`kickstartService`/`quitService`。plist：`KeepAlive { SuccessfulExit: false }` + `ThrottleInterval 15` + `RunAtLoad` 随 `--autostart` + 日志落数据目录 `logs/`。`quit` 只 bootout，不删 plist 不改自启偏好。托管模式登录链接写数据目录 `login-url.txt`（0600，干净退出移除），`service status` 读取展示。CLI 新增 `service install/uninstall/status/start/quit`，`parsePort`/`CliInputError` 移至 service.ts 供复用。
- 测试：新增 `apps/server/test/crash-recovery.test.ts`（自动恢复、限次 3 次与显式启动重置、主动停止抑制、多实例期望状态、干净关停保留 running）5 用例；`apps/gateway/test/controller-crash.test.ts`（running 意外退出触发 onCrash、显式停止不触发）2 用例；`apps/cli/test/service-command.test.ts`（install 计划守卫、端口透传、plist 结构与 XML 转义）3 用例。`recovery.test.ts` 一处用例补充 `setGatewayDesired('running')` 以维持原意图。
- 验证：全量回归 261 用例 260 通过；唯一失败为 `data-lock.test.ts` 跨进程用例，两次全量均随机轮换红该类用例、单跑均绿，判定为并行 fork 时序偶发（与前轮一致，本轮未触碰 `data-lock.ts`）。未重打发布包、未执行 Git、未触碰真实实例；托管链路（launchctl bootstrap/kickstart/bootout）未实机验证，plist 内容与命令计划为单元测试覆盖。
- 已知边界：管理台 Web UI 暂无「退出 BuddyMux」入口（暂由 `service quit` 承担）；服务级重拉依赖 launchd 节流无自身计数；Windows 托管未实现。

## 2026-11-23 · 服务生命周期状态机与故障恢复快照

- 按 ADR-008（`docs/ARCHITECTURE.md`）落地恢复点语义：SQLite 单行表 `restore_point`，每次成功应用（显式应用、运行中保存的自动应用、显式启动）写入当次生效的完整定义与版本号；定义侧无秘密（凭据留系统凭据库），读取时经 `definitionsSchema` 校验，损坏按缺失处理。
- 启动恢复（`startManagement` 的 autoStartGateway）与真实模式显式启动均改用恢复点；无恢复点（从未应用、旧库只有版本号、恢复点损坏）时网关保持停止，不拿最新保存冒充上次生效，显式启动返回 `GATEWAY_NOT_APPLIED` 提示先应用。演示模式无恢复点降级为应用最新保存，保持开箱即用。恢复失败报告原因，不静默换配置。
- CLI 启动提示区分「网关已启动 / 未能自动启动（含 configurationError）/ 待应用」；`README` 未另行改动，语义见 ADR-008。
- 新增 `apps/server/test/recovery.test.ts` 9 个用例：恢复点往返、自动应用失败保留恢复点、无恢复点拒绝启动与启动恢复、损坏按缺失、恢复点版本优先于最新保存、恢复失败不改恢复点与 applied、demo 降级。`service.test.ts` 仅改一处断言（重试改用 applyGateway，语义对齐）。旧 `regressions`/`targets`/`cli`/`runtime` 依赖的 demo 启动行为由降级路径保持不变。
- 实测全量 28 个测试文件 **250/251 通过**；唯一失败为目录锁跨进程用例，两次全量分别轮换红两个锁用例而单跑均绿，判定为 28 进程并行下 fork+SQLite 锁时序竞争，与本次改动无关（本轮未触碰 `data-lock.ts`）。
- 发现并记录两个 node:sqlite 怪癖：① `json_valid` 在 INSERT 路径 CHECK 求值正常，但独立 UPDATE 语句重求 CHECK 报 `no such column: json`（函数查找失败）；② `assert.rejects` 包裹 `DatabaseSync.exec` 的同步抛错在本测试环境中不捕获、原始错误穿透，需用 try/catch 显式断言。恢复点产品代码只走 INSERT upsert，不受影响。
- 已知边界：运行中应用失败不做热回滚（子进程是否保留旧配置未证）；`GatewayController.apply` 失败将展示版本置空为既有行为。未更新发布包、未切换运行实例、未执行 Git 操作。

## 2026-11-22 · Provider 编辑框去掉误导性页脚说明

- 用户指出 Provider 编辑页脚“保存后自动更新运行中的网关，不会自动写入工具配置。”对 Provider 修改不成立：代码投影（`createEntries`）写入本地网关地址与网关 token，Provider 的端点/密钥/协议/UA/请求头不进工具配置；`service.ts` 对投影未变的修改延续同步水位，`service.test.ts` 印证 key/端点修改后文件字节不变。只有 Provider 改名（WorkBuddy 的 vendor）与启停（路由是否纳入投影）会改变工具配置，且已就近写在“启用状态”帮助文案中。
- 按用户判断直接删除 `ProviderDialog.vue` 页脚说明，不改路由编辑框文案（路由 alias/能力确实投影）。`dirty` 仍用于放弃/重载确认，保留。按钮容器 `bm-sheet-actions` 自带 `margin-left:auto`，无需替补说明。未改设计稿原型。仅静态回读，未运行测试/build/typecheck/Git，发布包未更新。

## 2026-11-22 · 工具身份命名与本机实机验证状态

- 用户确认工具下拉不放固定版本：身份只用产品名 `WorkBuddy` / `CodeBuddy 国内版`，WorkBuddy 不带国内版标签。版本只放次级兼容性说明，不伪装成支持范围。下拉原 `CodeBuddy 国内版 IDE · 4.12.4` 与服务端预设默认名 `CodeBuddy 国内版 IDE` 同步去掉 IDE 后缀和版本号。
- 用户随后口头确认：此前在本机 `/Applications/CodeBuddy CN.app` 找到的 **4.12.4** 已实机验证可用。界面/预设兼容性说明由“静态核对、尚未实机验证”改为“本机 … 已实机验证可用；不代表仅支持此版本”；UI、架构文档同步区分证据状态。本轮仅改文案与记录，未重新做实机操作，也未把该确认扩大为热加载/推理已验证。

## 2026-11-22 · 工具同步归属冲突的可操作提示

- 用户反馈移除 CodeBuddy CN 既有自定义模型后同步成功；本轮只改错误体验，不复查或改写真实客户端配置，不据此判断原条目归属标记为何变化。
- 保留 `CONFIG_CONFLICT` 与拒绝覆盖规则，补充严格白名单详情：冲突模型完整 ID、缺少/其他实例/格式异常三类原因、首次同 ID 或历史托管归属变化场景；不公开实际 owner、Key、URL、配置正文。当前校验范围内一次汇总并按 ID/原因去重，后端公开响应与前端接收均校验详情，无效详情回退普通错误。
- 工具条目下就近显示原因、当前阻塞状态和安全处理步骤。预览明确未改文件；首次冲突允许转模型分配保留原条目，历史归属变化不错误建议取消分配；继续管理/清理需先备份并确认后仅手动处理冲突项，保留配置可仅停止管理。不提供强制覆盖、自动认领或自动删除。
- 新增6个针对性测试源码：适配器汇总/原因/不泄密/不变更输入、历史清理只读、错误详情白名单、HTTP错误合同及no-store、前端类型化接收/无效详情回退、场景化解决指引。已回读改动、统计15个源码/测试/规范文件行数，并完成独立只读静态复核；发现清理指引不够具体后补明确手动处理步骤及断言。
- 未运行测试、build/typecheck、浏览器视觉/交互验收、Git、依赖安装、发布包生成/切换或部署；未重启运行服务，未读写真实 WorkBuddy/CodeBuddy 模型配置、运行数据库或凭据。新增测试尚未执行，源码修改不代表现用发布包已更新。界面与架构行为同步记入 `UI.md`、`ARCHITECTURE.md`。

## 2026-11-21 · 多工具首轮源码实现（WorkBuddy + CodeBuddy CN）

- 用户确认本机 `CodeBuddy CN.app` 并要求继续。仅检查固定标准入口，在 `/Applications/CodeBuddy CN.app` 读版本/产品及安装包静态代码，确认为 CN IDE **4.12.4**、`com.tencent.codebuddycn`；未扫描个人目录、未读真实模型配置。模型路径为 `.codebuddy/models.json`，不能由应用数据目录 `.codebuddycn` 推断；用户/项目覆盖及reasoning有静态消费证据，不能据此宣称热加载/推理实机通过。
- 增量扩展现有 contracts/core/workbuddy-adapter/server/web，不新增workspace包。目标、分配、回执独立SQLite持久化；旧WorkBuddy保留原路径、owner、全部启用规则及历史水位，幂等迁移且退出后不重建。旧库升级前0600备份；`replace()`重建不丢分配，删除路由才裁剪。导入导出仍仅definitions，不携带本机目标、回执或秘密。
- 工具工作区支持推荐位置、固定位置只读探测、手填、默认空自选/显式全部、名称/分配编辑、目标级增删改预览、确认写入、私密备份、仅停止管理、清理后退出。模型行新增分配入口；Provider停用后的待移除目标及数量来自历史回执，注明非实时检查，可直接预览。复用现有Key编辑、UA、能力来源、自动网关更新、主题、Reka与状态协调，不按HTML重写表单；纠正旧保存脚注。
- 预览令牌5分钟、单次、绑定revision/期望投影/物理路径/原文摘要；更新前及网关IPC等待后再次校验路径，拒绝末级软硬链接和重复文件；mac/windows对case/Unicode变体保守去重。新文件空投影禁止创建，不自动建父目录；已有托管项归零明确勾选。外部归属丢失（含CodeBuddy UI重建条目）即便停用/清理也拒绝覆盖，不伪装已移除。文件成功而回执失败单独告知；外部进程不守锁，最终摘要检查与rename间仍有残余竞态。
- 原 `/api/workbuddy/sync` 复用同一实现，HTTP现在必须带预览approvalId，内部无参服务调用仅保留旧合同且同样经过安全检查。所有目标状态写入接前后端队列；preview/detect不误作AppState。编辑支持expectedRevision；审查修复模型分配被后台轮询用新revision覆盖旧草稿的问题，现仅提交相对冻结快照的用户变更，保留部分成功回执。
- CodeBuddy字段独立：`vendor:user`、完整alias、完整本地Chat URL和本机token；不投影无消费证据的thinkingLevelMap/WorkBuddy能力包，不恢复onlyReasoning，不伪造CodeBuddy UA。`--user-data-dir`不足以隔离模型文件，因此未启动客户端验收。当前只实现逐目标闭环；批量预览/结果汇总、自动刷新/调用检测、Codex、多Key、后台恢复不在本次完成范围。
- TDD：新增服务用例先运行 **0/5**（缺targets/create/preview为预期失败），再实现；各层新增断言后逐轮回归。最终实际执行 `node scripts/test.mjs` 显式指定16个文件：core的targets/core/contracts，adapter的adapter/targets，server的targets/app/service/regressions/runtime，web的tool-model/model/mutation/state/api，cli的release-local；**158/158通过**。涵盖旧功能、迁移、重复路径、预览过期、owner丢失、目录在IPC等待中变化、独立目标故障、CSRF及冻结草稿分配。Node仍提示实验性SQLite，此为当前运行环境事实。
- 检查 Git diff/行数，无异常截断。未安装依赖、未运行build/typecheck、未启动管理页或做浏览器视觉/键盘验收、未生成/切换发布包、未提交/推送/部署、未改真实WorkBuddy/CodeBuddy配置及凭据。发布夹具通过不等于真实新包构建通过；CodeBuddy列表可见、工具调用及真实上游仍待隔离方案确认后验收。

## 2026-11-21 · 多工具首轮开发准备与现有功能基线

- 用户授权只读 Git 记录及代码。核对 HEAD `57f17cf`（main）、前两轮关键提交及当前实现；进入时工作区干净。增量准备清单写入 `docs/PLAN.md`，包含现有功能→源码→测试入口映射，重点继承真实 Key 回填/显隐、UA 策略、实例锁、端口隔离 Cookie、独立发布包、自动更新网关、投影等价与已撤回 onlyReasoning 的事实。
- 定位后续改造风险：`Repository.replace()` 整表重建可能破坏新增分配关系，前端 mutation 路径与状态解析要接新目标接口，发布脚本/编译包清单要随模块变化维护。v2 HTML 仅交互参考，不能替换缺失这些现有功能的正式表单。旧文案/ADR 的常规手动应用与当前自动更新不一致，实施时一并校正，不顺带实现后台恢复。
- 官方 CodeBuddy 国内 IDE 与国际 CLI 文档均确认用户级 `.codebuddy/models.json`、项目覆盖优先级及白名单语义；未据此宣布跨版本兼容。建议首轮用户级 Chat 接入，保持 WorkBuddy 原 owner/路径/行为，项目覆盖只做排查提示；待用户给出首轮 CodeBuddy 形态、发行版、具体版本/安装入口后开展隔离版本验收。
- 本轮仅改准备文档与记录；无业务代码/原型变更，无测试、build/typecheck、安装、发布或 Git 写操作；不扫描安装目录，不读写真实工具配置或凭据。旧测试记录不作为本轮通过证明。

## 2026-11-21 · 纠正 Provider API Key 密码框交互

- 撤回上一轮擅自增加的“替换/取消替换”及固定假掩码。已按用户截图改为真实 Key 回填、默认 password，输入框右侧眼睛图标切换显示/隐藏，显示与隐藏均可直接编辑，保存校验后更新。切换显示不改变值或 dirty；异步回填不覆盖其他字段的修改状态。
- 将状态接口改为受会话/同源/no-store 保护的 `GET /api/providers/:id/api-key`，仅编辑时返回真实 Key，不进入 state/保存回执/导出，不返回头值；密钥只暂存编辑内存，关闭、保存成功、卸载时清理。读取期间或失败时禁用 Key 输入和保存，失败允许重试。
- 未改 Key 不发送，显式清空提交空字符串并移除 Key，未提供 apiKey 保留原值；请求头仍独立保留。前后端对新提交 Key 校验长度上限 16384、禁止非空值含空白/控制字符，不猜厂商前缀、不主动试调上游。旧凭据包解析保持既有规则，不因此阻断历史数据读取。
- 实际运行 app.test.ts、service.test.ts、model.test.ts：**53/53 通过**，包含回填权限与 no-store、常规状态/导出不泄密、更新、清空、校验失败保留原值。此前 UA 导出缺口已由其他工作修复，不再阻塞本轮。未运行页面、build/typecheck，未重启真实服务或更新发布包。教训：用户要求密码框显隐与直接编辑，不能擅自改成凭据替换流程。

## 2026-11-21 · 修复开发启动与 Provider UA 透传

- 修复半成品导致的启动失败：管理服务已导入 `resolveUserAgent`，共享契约此前未导出。补齐客户端目录、白名单校验、SQLite 备份迁移、Provider 多选表单、运行快照和无凭据导入导出。局部更新也不再把省略的协议和启用状态重置为创建默认值。
- 空列表透传任何非空入站 UA，勾选后仅原样透传命中 UA；不匹配、缺失和模型发现使用 BuddyMux 自身 UA。移除固定的第三方 UA；历史自定义同名头留在凭据库但不再发送。九种识别前缀和证据范围见 [架构说明](ARCHITECTURE.md#provider-的-user-agent-透传)。
- 按 `pnpm dev` 脚本参数启动隔离演示（4331/4332）：管理页 HTTP 200、网关 `/health` 正常、Provider 表单经 Vite 成功加载，验证后关闭。聚焦测试 **131/131 通过**，包含契约、持久化迁移、隔离推理、发现、管理 API 和前端表单；目录锁集成夹具使用实际锁函数与临时旧格式数据库，避免回归时访问系统凭据。未执行 build/typecheck、未更新发布包，未用真实 WorkBuddy 或上游验证。

## 2026-11-21 · 本机发布包与双开防护复审

- 更正旧产物依赖仍解析到源码的问题：本机发布脚本使用独立暂存目录构建，复制现有 pnpm 依赖作为产物并将入口指回包内，跳过指向源码的 workspace hoist 别名；检查入口与可迁移链接后原子发布。失败清理本次暂存，不覆盖旧版，也不删除源码构建目录。
- 真实模式在打开 `state.db` 前获取同数据目录的 SQLite 侧车锁；正常关闭或进程退出释放锁。仅对双方都支持目录锁的实例有效。保留按管理端口隔离的 Cookie，回归测试模拟同一浏览器同时发送两份 Cookie；修正旧回执测试，使启动和自动应用分别等待确认。
- 发布脚本语法检查及发布迁移、目录锁的夹具测试 **3/3 通过**。发布夹具使用合成编译器和依赖，验证搬离源目录后加载依赖、出错不留下半成品；目录锁用临时目录验证跨进程互斥及异常退出后重新取得。运行服务端 app/runtime/regressions 测试时，现有 `resolveUserAgent` 契约缺口阻断导入，未验证管理进程集成和回执测试。不运行真实构建、不生成或切换新包、不访问真实配置与凭据。后台重启恢复最后成功应用仍属独立路线图事项。

## 2026-11-21 · Provider 编辑 API Key 掩码回显（已撤回，以上方纠正为准）

- Provider 编辑确认已存 API Key 后，在 password 输入框显示固定 16 位掩码；点击“替换”输入新 Key，“取消替换”清空草稿并恢复掩码。掩码不进入草稿/保存请求，不改密钥则保留旧值；不增加明文显示入口。
- 新增受现有会话/同源防护及 no-store 保护的 `GET /api/providers/:id/api-key-status`，仅返回 `{hasApiKey}`；从凭据库确认，避免把仅自定义请求头误判成 API Key。读取失败就近显示错误和重试，不获取或向浏览器发送真实 Key。未更改持久化格式、运行服务或真实凭据。
- 已增加接口回归用例。实际运行 app.test.ts 与 model.test.ts：前端纯表单 **21/21 通过**，接口 **6 项均在 setup 失败**（包括新增用例）；直接导入确认当前已有 `service.ts` 引用 `@buddymux/contracts` 未导出的 `resolveUserAgent`，未扩大范围修复这处其他工作中的契约缺口。接口与真实页面尚未验收；未运行 build/typecheck、未重启或更新发布包、未提交或部署。

## 2026-11-21 · 多工具 v2 低保真走查

- 新增 `docs/design/multi-tool-functional-draft-v2.html`，保留 v1、主题和业务代码。按当前 `service.ts` 设计为运行中保存定义自动更新网关、异常才重试；保存分配不写工具文件。按目标比较实际投影，分别记录文件写入、工具刷新和调用验证。后台恢复最后成功配置仍属路线图，不按显式启动行为推断。
- 已用 Node VM 与最小 DOM 模拟验证原型主路径和异常：自动更新及重试、分配联动、单目标变化、批量部分失败、手填保留、多候选、外部修改与冲突、停机写入、空分配保护、清理和退出管理。不是浏览器端到端或真实客户端联调，未运行项目构建、类型检查或正式测试，未读写真实工具配置。
- CodeBuddy 与国际版为模拟候选，不构成支持承诺。Codex 是后续技术预研：当前网关没有下游 Responses，需原生 Responses 及兼容验收；普通 `/v1/models` 不代替 Codex 模型目录。
- 按反馈在 v2 模型库补充停用 Provider 后的逐目标待移除计数与预览快捷入口。仅计入已写入的托管模型；快捷入口预览该目标全部待写入差异，不自动同步。Node VM 模拟核对了未受影响目标不展示、网关更新失败后重试、确认写入和重新启用；未改业务源码或真实配置。

## 2026-11-21 · 思考开关排查与撤回错误实现

- 只读核对真实 `models.json`：`ddd/gpt-6.1-sol`、`ddd/gpt-6.1-terra`、`ddd/gpt-6.2-astra` 均已声明支持思考和默认强度 high；`ddd/gpt-6.2-sol` 无已知能力。未记录凭据或安装 owner。
- 已安装客户端消费代码表明：`defaultEffort` 仅定义强度；可切换模型生成 off/on 两项，菜单去重优先 off；手动开关和强度另存按模型的客户端偏好。`onlyReasoning` 会隐藏关闭入口，不能替代“首次默认开、以后可关闭”。未读取真实客户端偏好，未实测刷新或真实请求。
- 曾误把用户的首次默认开启意图实现为每次投影 `onlyReasoning: true`。用户澄清最终使用以 WorkBuddy 为准，后续同步不得重置其开关/强度；已撤回该源码、测试及架构变更，恢复原有同步行为，首次默认开启方案未实现。
- 真实配置仅创建了完整备份，尚未写入任何模型字段；最终与本轮备份逐字节比对一致。撤回后重新运行 `node scripts/test.mjs packages/workbuddy-adapter/test/adapter.test.ts`，原有 **19/19 通过**。适配器 20/20 是撤回前的临时实现测试结果，不作为最终版本验收。未运行 build/typecheck、Git、部署或真实推理。

## 2026-11-21 · 设置截图反馈修正

- 主顶栏与右抽屉标题栏共享 64px 高度 token，修正桌面分隔线错位；窄屏主顶栏仍允许换行。
- 设置内的事实列表标签垂直居中；Bearer 行先后误用了固定星号和分组星号，按用户纠正改为前 4 位 + 连续星号 + 后 4 位，不插空格或分组（短值全部遮蔽）。打开设置时读取并仅把脱敏字符串保留在组件状态，卸载取消请求；复制仍获取完整值。模板、title、ARIA 不包含完整值。鉴权接口及工具栏原入口保持不变。
- “可接受的思考强度”标题行新增全选复选框，一次勾选或清除所有已知强度；部分选择时呈未全选状态，单项选择和来源标记保持原有行为。
- 外观保留在设置内，不新增顶栏常驻按钮或三态循环操作。仅源码和差异静态核对；未运行页面、测试、build/typecheck，视觉待用户验收。

## 2026-11-21 · 黛蓝外观三态

- 设置新增“外观”，复用 `UiSegmented` 提供浅色、深色、跟随系统。默认跟随系统，同源标签页同步浏览器偏好；存储不可写时仍切换当前页，并提示未保存。外观不进入业务配置、导入导出或版本链路。
- `theme.css` 共用语义 token，补齐深色背景、文字、状态、控件、焦点、遮罩与阴影；`index.html` 在样式加载前解析偏好，`appearance.ts` 在 Vue 挂载前接管并响应系统变化。Reka 浮层继承根节点主题，Tailwind 映射保持不变。
- 静态核对通过：主题变量、本地导入、首屏初始化顺序和备份完整性。深色 25 组关键文字与背景的静态色值对比度最低 6.23:1。未启动页面，未运行测试、build 或 typecheck；实际渲染、首屏及交互未验证。

## 2026-11-21 · 黛蓝主题与基础组件收尾

- 已将 InkGarden「黛蓝·远岫」落实到 `apps/web/src/theme.css`，Tailwind v4 `@theme inline` 映射语义颜色；主题、基础组件和业务组合分层。Button 统一 variant/size/icon/full/loading，新增 CopyButton 与 Segmented，保留 Reka UI 行为。
- 管理台、导航、路由表、版本状态、Provider/模型导入/能力/设置/确认浮层统一黛蓝灰背景和文字层级；移除编号英文眉标、深色抽屉标题、10/11px 小字与废弃 eyebrow 参数。表格配置/删除保持同尺寸文字按钮、复制统一辅助图标；摘要缩短但来源保留在完整提示与能力详情。
- 收尾补齐：状态/操作列预留宽度，宽屏配置右栏延后到 1536px；窄屏标题栏换行、短视口不强制 660px 页面高度、表单长字段可收缩、触控图标命中区及底部安全区。修正设置导入成功提示脚本中误用未定义 `state`，改用已有 `props.state`，不改变导入接口与保存/应用/同步语义。
- 本轮收尾前 21 份文件逐字节备份并保存摘要，位置 `.workbuddy/buddymux-ui-finish-20261121-072330`（会话工作区）。进入本轮时已有 17 个 Git 暂存文件；保留原 index，不执行 add/commit/reset 或部署；本轮修改继续留在工作区。
- 验证仅源码读回、样式/组件接线与差异静态核对。未启动页面、未运行测试/build/typecheck、未更改构建产物或真实 WorkBuddy 配置；旧截图与历史测试结果不作为本轮验收依据。视觉和运行交互待用户验收。

## 2026-11-20 · Responses 协议错误分流、请求诊断与默认启动

- 严格 mock 曾复现两类此前可发生的误判：`tool_choice` 保持 Chat 嵌套形状时上游返回同类 400；Responses 在 HTTP 200 中报告失败或空输出时原实现可伪装成空成功。现已把函数工具/选择、结构化输出、内容与文件块、显式推理强度按 Responses 形状发送，并把上游 HTTP 400、HTTP 200 + `failed`、空输出、SSE 中途失败和未完成流分成不同错误码；首个下游字节之后失败会断开连接，不追加 `[DONE]` 或混入 JSON。
- 新增可选 `BUDDYMUX_DIAGNOSTICS=1`：只记录请求 ID、协议/路径、上下游状态码、字段与消息类型计数、工具形状和结束原因，不记录正文、提示词、API Key 或 Bearer；响应头 `x-buddymux-request-id` 可用于对照。
- `pnpm start` 现在默认同时启动管理页与网关；`--no-gateway` 保留只开管理页。修正了旧输出文案，端口冲突时管理页继续可用；`Ctrl+C` 使用前台进程组 IPC 统一回收子进程的路径通过隔离测试，退出码 0 且不再出现“资源清理失败”。
- 实际运行 `node scripts/test.mjs`：**167/167 通过，失败 0、跳过 0**。未运行 build/typecheck；未连接真实上游、未读取/修改真实 WorkBuddy 配置或现有凭据、未执行 Git 或部署。此前关于“真实 WorkBuddy 报文已抓到”“唯一原因是旧进程”的说法不作为本轮结论；用户那次 400 的具体触发字段仍未取得实机证据，需使用新版启动后由真实对话复现。

## 2026-11-20 · Reka UI headless 重构与截图问题修复

- 用户反馈重构版仍有明显 UI/交互问题：重复 Toast、搜索框蓝色重边框、alias 复制按钮贴字、筛选器视觉冲突、版本轨拥挤。确认纯手写基础组件已不适合继续扩展；Tailwind 只负责视觉，不负责浮层焦点与键盘行为。
- 已安装 `reka-ui@2.11.0`，把 Dialog、Toast、DropdownMenu、Switch 的行为层迁到 headless primitives；视觉仍由 Tailwind 工具类与 `bm-*` 业务语义类控制。`UiSheet`、`UiToastHost`、`UiMenu`、`UiSwitch` 已改为 Reka 实现，Element Plus 仍为 0 引用。
- 修复重复 Toast：`copy(value, successMessage)` 只发一条通知；本机 Bearer 不再先发通用复制成功再发专用成功。Reka Toast 单条显示、自动关闭、手动关闭均已在浏览器验证。
- 修复视觉问题：搜索框改为 `focus-within` 单层细描边，移除双重 outline/蓝色填充；alias 复制按钮固定在单元格右侧；状态筛选激活态改为钴蓝；版本轨增加纵向节奏；能力模态改为紧凑复选标签。
- 真浏览器复验：主界面、Reka 菜单、Provider Dialog、能力抽屉、同步 Dialog 均正常；`el-*` 节点为 0，未捕获运行时异常。截图在 `docs/design/ui-reka-*.png`。同步回执点击后只有一条 Toast，WorkBuddy 轨更新为 v4 且明确“客户端刷新未确认”。
- 验证：`tsc --noEmit` 通过；Vite 生产构建通过（CSS 30.14 kB / JS 376.75 kB，Reka 带来约 110 kB 未压缩依赖增长）；全量测试 154/154 通过。未操作真实 WorkBuddy、真实上游、系统凭据、Git 或部署；隔离 demo 与浏览器进程已停止。
- 用户随后指出右轨“2 条 / 按钮变灰 / 按钮上的 03 / hover 透明”四处问题：已将文案改为“全部已启用路由”并注明不是新增数量；为应用/同步按钮增加可读的禁用原因（例如“网关未运行，请先启动”“已同步到当前保存版本”）；删除按钮上冗余的 02/03 数字。hover 透明根因是 CSS 变量 `--bm-accent-hover` 未定义，导致 `var()` 无效回退为透明；补齐该变量及 `--bm-danger-soft`、`--bm-success-soft`、`--bm-pending-soft`、`--bm-demo-soft`。浏览器实测 hover 背景从 `rgb(36,87,214)` 变为 `rgb(27,69,174)`，不再透明；最终 tsc/build 与 154/154 测试再次通过。
- 用户继续报告“保存模型配置后同步按钮反而显示‘请先关闭当前弹窗’”。根因是 `ProviderDialog.save()` 与 `RouteDrawer.save()` 只让子组件自身 `visible=false`，未清空父组件的 `providerOpen` / `editingRoute`，导致 `modalOpen` 永久为 true。已在 `providerSaved()` 与 `routeSaved()` 中清空对应父状态；并把 `applyDisabledReason` 里“网关未运行”提到“弹窗未关”之前，同时在右轨增加就近「启动网关」按钮。隔离浏览器实测：修改能力并保存后，抽屉关闭、同步按钮可用（disabled=false / title=同步到 WorkBuddy），应用按钮显示“网关未运行，请先启动”，启动网关按钮存在。截图 `docs/design/ui-state-after-save.png`。最终 tsc/build 与 154/154 测试通过。
- 用户指出表格复制按钮离文本太远、与设计稿 RouteAlias 的「复制」文字不一致、状态筛选方块样式难看。已按设计稿把两处复制按钮改成紧贴 alias / 上游 ID 的蓝色文字「复制」，移除图标；筛选器改为无外框的文字标签 + 激活下划线。路由行高度、alias/上游字号和能力标签字号同步放大。截图 `docs/design/ui-table-tightened.png`。最终 tsc/build 与 154/154 测试通过。
- 用户反馈 WorkBuddy 模型下拉显示 `gpt-6.1-sol:xingchi/gpt-6.1-sol`，期望只显示完整 alias。根因是投影条目的 `id` 为 alias，但 `name` 仍是路由保存名/上游 ID，客户端把二者拼接展示。已把 WorkBuddy 投影的 `name` 改为完整 alias，与 `id` 一致，并加测试断言。由于旧 `models.json` 已有条目，同时移除了“已同步即禁用”的限制，允许显式点击「重新同步…」重写自有条目；客户端仍需自行刷新模型列表。最终 tsc/build 与 154/154 测试通过。
- 用户追问 `/models` 原始返回：此前确实只按白名单解析、未打印或落盘。已用本机真实凭据只读抓取两个 Provider 原始响应并写到 `/tmp/buddymux-discovery-*.json`（0600）：Ollama `/v1/models` 只返回 id/object/created/owned_by；星驰 `/v1/models` 多返回 `type` 与 `display_name`，两者都没有能力字段。进一步探测发现 Ollama 原生 `POST /api/show` 返回 `capabilities`、`thinking.values/default` 与 `<arch>.context_length`，星驰 `GET /v1/models/gpt-6.1-sol` 仍只有身份信息。已新增 Ollama 专用详情发现：仅对 endpoint 指向 localhost:11434 的 Provider 逐模型读取 `/api/show`，把显式字段转成上游能力声明；星驰与其它通用服务维持未知，不猜测。真实返回解析结果：`bonsai-2:9b` → ctx 262144、text+image、tools、thinking、可关闭；`deepseek-r1:8b` → ctx 131072、text、tools、thinking。新增回归测试，最终全量 155/155 通过，服务端 tsc 通过。

## 2026-11-20 · CLI 旧库格式启动提示

- CLI 启动时把 `UNSUPPORTED_DATABASE_FORMAT` 从通用失败文案中拆出，明确提示备份并移走旧 `state.db`，旧定义不自动迁移；新增聚焦回归用例。
- 隔离验证：`node --import .../loader.mjs --test apps/cli/test/cli.test.ts` 7/7 通过，无 lint 错误；未读取或改动真实数据目录、系统凭据库与 WorkBuddy 配置。

## 2026-11-20 · UI 重构设计稿与无兼容包袱清理

- 新增 `docs/design/ui-redesign-preview.html`：自包含高保真 HTML 原型，可切换桌面主界面、模型导入、能力抽屉与移动端四个视图。设计方向为 Route Ledger：冷矿物灰、墨蓝、钴蓝；桌面 1440 为 Provider 索引 + 路由工作区 + 配置去向轨三栏，三态版本纵向呈现，且明确不表示自动流水线。
- 正式 UI 口径更新到 `docs/UI.md` 与 `.impeccable.md`：样式必须使用 Tailwind CSS 工具类并保留 `bm-*` 业务语义类；移除 Element Plus，改用原生语义元素与自建轻量无障碍组件。当前源码仍是中间态，尚未把设计稿完整落到 Vue 组件；已新增的 Tailwind 依赖需由用户安装后才能构建验证。
- 删除 `published` 概念：契约、路由表、服务保存/导入、Web 序列化与筛选、WorkBuddy 投影、演示种子和相关测试均只保留 `enabled`。旧数据库若仍含 `published` 列，会以 `UNSUPPORTED_DATABASE_FORMAT` 明确拒绝，不做字段迁移或兼容归一。
- 已实际运行 `node scripts/test.mjs`：**152/152 通过，失败 0、跳过 0**；仅有 Node SQLite 实验警告。未运行 build/typecheck/浏览器截图，Tailwind 依赖未安装；未操作真实 WorkBuddy、真实上游、Git 或部署，未触碰 Teld。
- 正式前端源码已按设计稿重写：`App.vue`、`ProviderNav.vue`、`StatusStrip.vue`、`RouteList.vue` 与 Provider / 模型导入 / 能力 / 设置四个浮层全部移除 Element Plus，改用原生 `dialog/form/select/checkbox` 和自建 `UiButton/UiSheet/UiSwitch/UiMenu/UiConfirmHost/UiToastHost`。`main.ts` 不再挂载 Element Plus，`styles.css` 改为 Tailwind + 原生 token；`feedback.ts` 提供统一 confirm/toast。
- 再次运行全量隔离测试仍为 **152/152 通过**。Web TypeScript 检查目前唯一失败是 `@tailwindcss/vite` 模块不存在（依赖由用户安装），因此未把 Vue 模板、Tailwind 主题生成或真实浏览器交互计为已验证。
- 用户安装依赖后复验：Web `tsc --noEmit` 退出 0；Vite 生产构建通过，产物 `index-*.css` 28.73 kB / `index-*.js` 266.24 kB，无告警；全量测试仍为 152/152。
- 隔离 demo 真浏览器检查：三栏布局与 1440×900 渲染正常；桌面错误显示的 Provider 触发按钮与路由状态文字换行已修正；弹窗检查确认 `添加 Provider`、能力抽屉、演示同步确认均可打开，页面无 Element Plus 节点，CDP 未捕获异常。截图在 `docs/design/ui-live-*.png`。
- 实际点击「同步配置文件」后，弹窗关闭、Toast 显示「演示同步完成：仅更新临时演示配置，未修改真实 WorkBuddy」，WorkBuddy 轨更新为 `v4 · 与已保存版本一致；客户端刷新未确认`。只操作隔离 demo 临时目录，未操作真实 WorkBuddy、真实上游、系统凭据、Git 或部署；浏览器与 demo 进程已停止。

## 2026-11-20 · 修复真实模式启动回归

- 用户报告 `pnpm start` 与 `pnpm start --production` 启动失败。只读检查真实数据目录 `/Users/mac/Library/Application Support/BuddyMux/state.db`：旧库含 `routes.published`，且 `providers` 缺少 `protocol`；此前新增的硬拒绝逻辑把它当成不可迁移格式，是本次回归根因。
- 已实现安全自动迁移：启动时若发现旧列/缺列，先复制同目录 0600 备份，再删除 `routes.published` 并补充 `providers.protocol TEXT NOT NULL DEFAULT 'chat'`。运行时模型仍只有 `enabled`，不恢复 published 概念。迁移后真实库结构已确认正确。
- 真实库现有两份备份：`state.db.backup-2026-11-20T10-47-15-731Z` 与 `state.db.backup-2026-11-20T10-48-05-567Z`，均保留在真实数据目录；未删除或覆盖原始定义。
- 已实际验证：`pnpm start --production` 与 `pnpm start` 都能启动并打印一次性登录入口；HTTP `/` 返回 200，未登录 `/api/state` 返回 401。两个验证进程均已停止。全量回归 **154/154 通过**，前端生产构建通过。仍只检查启动边界，未读写真实 WorkBuddy 配置、未调用真实上游、未操作 Git 或部署。

## 2026-11-20 · 收敛模型列表入口与诊断

- 工作区「从上游导入…」只打开弹窗；弹窗仅一个实际请求按钮，成功后变为「刷新模型列表」。手填与返回不请求上游，保留输入和列表；返回时保留上次列表错误。刷新取消保留上次结果和选项。
- 使用已保存 API 基础地址追加 `/models`。Ollama 兼容基础地址为 `http://localhost:11434/v1`；不会自动补路径、请求其他地址或跟随跳转。401、403、404、405、重定向、其他 HTTP 状态、超时/连接和无效 JSON 分开提示，不回显上游正文、跳转目的地或凭据。截图不能证明用户实例实际返回了什么状态。
- 全量隔离测试 145/145，失败 0、跳过 0；Node 与 Web `tsc --noEmit` 通过（未运行 `vue-tsc`）；Vite 生产构建通过，保留已有大包和动态拆包警告。生产资源与回环 HTTP 验证确认保存不请求上游、`/models` 返回脱敏 404 提示、更新为 `/v1` 后 `/v1/models` 成功读取，发现不推进配置版本。
- Vue 自定义渲染器以真实弹窗组件验证：旧版出现两个同名按钮，修复后唯一按钮发起请求；切换手填不发请求，刷新取消不清空结果，同端点再次刷新保留暂未返回的已选项。此验证替换了 Element Plus 的展示组件，不等同真浏览器验收；隔离 Chrome 受沙箱阻拦，未完成浏览器点击。首轮独立复审发现重定向误报及切换丢诊断，两项均在失败断言证实后修补。未请求用户 Ollama、重启其进程或修改真实 WorkBuddy；未安装依赖、触及 Teld、操作 Git 或部署。

## 2026-11-20 · 默认启动恢复日常使用

- 截图中的保存失败来自隔离演示的 `DEMO_ENDPOINT_ONLY`，不是本机 Provider 不可达。`pnpm start` 默认使用本机配置，`--production` 只选已构建的界面；`pnpm dev` 和 `start --demo` 仍隔离。保留 `--real` 兼容写法。已在 README 区分日常启动和演示。
- CLI 回归先复现 3 项失败，修复后 6/6。全量 135/135、失败 0、跳过 0，Node TypeScript 检查通过。隔离用例确认正常模式可保存本机端点，演示拒绝非演示端点，且保存不启动网关、不同步 WorkBuddy。独立代码复审无阻断项。本轮未重建前端、未重启用户实例，也未使用真实凭据或调用用户的上游。

## 2026-11-20 · 能力复审修补与最终隔离验证

- 修补：确知来源不能凭空把默认占位当作能力；`unknown` 不压过精确视觉目录；同值可「设为手工」，保留明确 `false`，只保存该字段。结构化 `limit` / `modalities` 需要有互相印证的元数据；明确字段仍逐项接受，混有坏字段不会丢掉可确认的邻项。
- 发现按 Provider ID 和本次实际端点绑定；同端点重取保留暂未返回的已选证据，且可移除选项。换端点后清旧证据；带过期端点的创建在服务端返回 `409 DISCOVERY_ENDPOINT_CHANGED`，不写入、不增版本。Web 接受归一化后的路由回执，不直接渲染部分能力对象。
- 最新完整源码：`node scripts/test.mjs` **131/131，失败 0、跳过 0**；Node 与 Web 的 `tsc --noEmit` 都退出 0（未运行 `vue-tsc`）；Vite 生产构建退出 0，仍提示大 chunk 和 Element Plus 动态拆包无效。独立定点复审未有未处理 Critical 或 Important；两处非阻塞提示问题暂留：恢复后旧 409 行内提示可能暂留，新页面接旧服务缺端点字段会显示端点变化。
- 本次生产回环实跑：HTML/JS、一次性会话、视觉目录及工具 `false`、过期端点 HTTP 409 不写入、同值工具 `false` 转手工、两个斜杠 alias 均改写成 `gpt-6.2-sol`、发布并同步临时文件、停止网关保留条目。双独立上游的分流另有网关自动化用例；演示的两条路由使用同一个本机 mock。
- 隔离 Chrome 的页面求值未返回，未取得修补后浏览器点击闭环、跨窗口实际操作或可访问性运行验收证据。查阅 WorkBuddy 官方「模型配置」：可在 UI 新增/删除自定义项，但未见完整隔离客户端及辅助进程的数据目录说明；本轮不改真实 WorkBuddy。已实测的是网关接收斜杠与临时文件写入，不是本机 WorkBuddy 的接受行为或热加载。未触及 Teld、真实上游、系统凭据、依赖安装、Git 或部署；Windows/Linux 未实测。

## 2026-11-20 · 能力识别增量验证

- 模型发现 11/11、SQLite 与保存服务 29/29、Web 表单与发现 17/17、适配器与当时的演示运行时 20/20，均有本轮实际运行证据。新路由保留逐字段来源，启用/发布只提交对应字段，投影保留明确否定并省略未知；无来源历史条目维持原投影。
- 全量：`node scripts/test.mjs`（BuddyMux 根）117/117，通过、无跳过。含回环 mock 发现 → 保存 → 手工覆盖 → 临时 WorkBuddy 文件投影。API 浏览器回归先失败 1 项，经修复原生 `fetch` 的调用接收者后 4/4。
- 类型检查：本地 `tsc --noEmit -p tsconfig.json` 与 `tsc --noEmit -p apps/web/tsconfig.json` 都退出 0。Node 使用 NodeNext，浏览器工作区使用 Bundler；没有运行 `vue-tsc`，不把此结果当成完整模板类型检查。
- 构建：本地 Vite 生产构建退出 0；保留大包和无效动态拆包警告。隔离生产 HTTP 冒烟通过：静态页面和 JS 可访问，会话建立、两个 alias 共存、发现和修改能力、临时同步正常。
- 真实浏览器首次渲染捕获了原生 `fetch` 的错误接收者；修复后浏览器自动化未完成，复跑遇到无头浏览器等待超时。真实 WorkBuddy 未读写，斜杠 alias 的接受行为和热加载尚未验收；也未调用真实上游或系统凭据库，未验证 Windows/Linux 实机。本轮未安装依赖、未提交或部署、不触碰 Teld。

## 2026-11-20 · 能力识别增量设计

- 本轮已授权增量：优先使用模型列表中逐字段的有效声明，缺失时采用有出处的本地精确模型目录，保留未知和手工覆写。接口、接线与验证项见 [增量实施计划](plans/2026-11-20-model-capability-discovery.md)。
- 现行门禁：安装由用户完成；build/typecheck 只允许 BuddyMux，Teld 完全不操作；真实 WorkBuddy 只限本轮授权测试项且不得改变原有内容。以下首版历史记录中的构建限制与执行结果不代表本轮状态。
- 设计文档阶段做了只读静态核对：8 份文档、12 条相对链接、14 个源码/测试入口存在；增量计划含 4 个任务和 24 个可跟踪步骤。未安装依赖、未运行项目测试/build/typecheck、未操作真实 WorkBuddy 与 Teld；实现与运行证据以此后的实际记录为准。

## 2026-11-20
- 已获首版范围授权，项目目录确认为空；Node 22.22.2、pnpm 11.0.4。
- 目标与验收在 GOAL.md，架构在 ARCHITECTURE.md，实现接口/任务在 PLAN.md，UI 由独立设计任务产出。
- 按用户要求不初始化 Git、不创建 worktree、不 build/typecheck/部署；单测使用 mock 与临时数据。
- 当前：文档及设计阶段；代码、测试和真实联调尚未完成。

## 审查记录
Task 1 实现中，尚未通过完整验证。

### Task 1：核心与配置投影（进行中）
- 文件：根 `package.json`、`pnpm-workspace.yaml`、`tsconfig.json`；7 个 workspace 的 package/tsconfig；`packages/contracts/src/index.ts`；`packages/core/src/{index,repository,credentials,routing,errors}.ts`；`packages/workbuddy-adapter/src/{index,sync}.ts`；3 个聚焦测试文件；`scripts/test.mjs`。
- RED：`node --experimental-strip-types --test packages/core/test/contracts.test.ts packages/core/test/core.test.ts packages/workbuddy-adapter/test/adapter.test.ts`（在项目目录执行；实际调用使用绝对路径）显示 3 个测试文件失败，准确原因是尚未创建的 contracts/core/adapter 模块，之后才写生产实现。
- 安装：`pnpm --dir /Users/mac/WorkBuddy/BuddyMux install --ignore-scripts` 下载了依赖但链接阶段失败；复现确认 `CODEBUDDY_BROKER_DENY`，阻止 pnpm store 项目登记 unlink/two-path symlink；允许的脱离沙箱升级请求仍被相同策略拒绝，未尝试换 store/手工链接等绕过。
- 历史 GREEN（业务表改造前的旧版本，只读诊断，非标准 pnpm/tsx，不覆盖最新代码）：使用 `node --experimental-strip-types --input-type=module -e 'import {registerHooks} from "node:module"; import {pathToFileURL} from "node:url"; const root="/Users/mac/WorkBuddy/BuddyMux/"; const map={"@buddymux/contracts":"packages/contracts/src/index.ts","@buddymux/core/errors":"packages/core/src/errors.ts","@buddymux/core":"packages/core/src/index.ts","zod":"node_modules/.pnpm/zod@4.6.7/node_modules/zod/index.js"}; registerHooks({resolve(s,c,n){return map[s]?{url:pathToFileURL(root+map[s]).href,shortCircuit:true}:n(s,c)}}); await import(pathToFileURL(root+"packages/core/test/contracts.test.ts")); await import(pathToFileURL(root+"packages/core/test/core.test.ts")); await import(pathToFileURL(root+"packages/workbuddy-adapter/test/adapter.test.ts"));'`，将 `@buddymux/contracts`/`@buddymux/core`/`@buddymux/core/errors` 解析至本目录对应 `src/*.ts`，`zod` 解析至已下载的 `node_modules/.pnpm/zod@4.6.7/node_modules/zod/index.js`。初轮 28/28；新增能力/禁用凭据/空白BOM/故障清理等测试先显示 34 总数、26通过/8失败，最小修复后 34/34；数据库私有目录用例先 13 总数、12通过/1失败，补父目录0700/文件0600后最终聚焦 35/35。退出码0，仅有 Node SQLite 实验警告。所有解析均只读、不创建或删除链接、不访问被拒 store 目录。
- 最新业务表改造（验证 BLOCKED）：按新要求将 Repository 改为可 SQL 查询的 `providers`、`routes` 和仅含版本/安装 ID 的 `state`，路由 capabilities/header_names 为 JSON 列，外键开启，id/code/alias 由 SQL 约束；replace 在单事务内先删 routes/providers 再插入、最后 saved++，公共接口不变。先补直接 `DatabaseSync SELECT` 用例后写实现，但因 team-lead 明确停止一切受阻依赖/替代测试，没有执行此轮 RED/GREEN；测试当前共 37 个待标准环境验证。旧临时开发数据库带 definitions 列时明确拒绝并关闭连接（`UNSUPPORTED_DATABASE_FORMAT`），不静默丢定义、不自动迁移；本轮没有操作用户数据库。
- 安装拒绝后的停止边界：已通知 team-lead 所有拒绝命令/路径及升级失败情况，此后不再运行 install、换 store、手工链接、npm 替代、复制依赖或 Node hooks 替代测试。Task 1 保持未完成，安装与运行验证 BLOCKED。
- 标准入口仍未验证：`pnpm exec tsx` 诊断因缺 esbuild 平台链接失败；不据此宣称依赖安装或标准测试脚本成功。`--ignore-scripts` 保证未运行安装钩子或本地编译；原生预编译模块能否真实加载仍未验证。
- 已实现行为：完整 alias 精确路由、保守能力验证、SQLite 事务/独立三态版本/安装 ID、凭据隔离/懒加载系统 Entry（Linux 固定 Secret Service）、owner 配置投影、原样备份/侧车锁/摘要检查/0600 临时文件/同目录 rename。
- 边界：测试仅临时文件与内存凭据，未操作真实上游、WorkBuddy 或系统凭据；未运行 build/typecheck/rebuild/Git 写操作。文件摘要最后检查与 rename 之间仍可能被不遵守侧车锁的外部编辑竞态覆盖。投影字段兼容性和真实凭据库均未实机验证。
- 独立只读审查：core-reviewer 已复读最新业务表 `repository.ts` 与对应新测试（Task 8），静态规格主路径符合、代码质量可接受，Critical=0/Important=0。确认业务表/FK/唯一与JSON约束/顺序还原/事务替换/旧格式明确拒绝及关闭连接保持公共接口和凭据边界。Minor：新SQL测试未分别触发 code/alias 唯一和孤儿 route 拒绝（已有主键冲突与FK声明检查），不阻断静态交接；ADR 的 `api` 字段文档表述仍需对齐。审查者未执行命令或测试，最新37用例未运行；35/35仅旧版历史、不覆盖最新业务表源码。标准安装/入口阻塞另列 Task 9，不能据静态审查宣布安装或Task 1完成。

### Task 3：管理服务与 CLI（源码已实现，最终补丁验证暂停）
- 变更仅 `apps/server/src/{service,security,app,mock,index}.ts`、`apps/server/test/{service,app,discovery,runtime,regressions,static,development}.test.ts` 和 `apps/cli/src/index.ts`、`apps/cli/test/cli.test.ts`；未修改依赖、其他源码或真实配置。
- 业务：Provider/路由 CRUD、稳定 code、精确 alias、删除级联；密钥留空保留、headers 缺省保留/空对象清除；头值与 key 整包存 CredentialStore，新引用写入后保存 DB，失败补偿，成功后清旧引用失败只警告；公开 state/export 不含引用、key、头值或本机 token。所有变更与 start/apply/stop/sync/import 共用串行队列，进队后读取定义，回执只标记实际快照版本；同步只用定义与本机 token，不读取上游凭据。
- API：PLAN 既定路径；精确 Host、Origin、Fetch Metadata；一次性 query bootstrap 交换随机 32-byte HttpOnly/SameSite=Strict 会话及独立 CSRF，写请求必须会话+CSRF；无 Origin 本地客户端仍须两者且拒绝跨站元数据。全站 no-store/no-referrer，Fastify/Vite 不记录 access/body/上游错误；Vite 升级请求另做相同边界检查。发现只返回模型 id，10 秒超时、禁止 redirect、可取消。安全导入不覆盖、拒绝 ID/code/alias 碰撞和 credentialRef；demo 编辑/导入/发现/启动只允许本次 mock endpoint。
- CLI：默认隔离 demo，mkdtemp SQLite+内存凭据+随机回环 mock（models、Chat JSON/SSE/tools），种子 A/B 两条同名 gpt-6.2-sol alias，保守能力且未发布，网关默认停止；仅 --real 才初始化系统凭据库，固定 installationId 引用保存稳定本机 token。真实数据目录按 OS 解析，WorkBuddy 路径只显示、显式同步才写；demo 拒绝覆盖真实路径。start 前台、doctor 只报告、不读取配置/凭据；端口校验、--production 缺 dist 固定中文指导、SIGINT/SIGTERM 清理已实现。
- RED：纯已有 Node/tsx loader 执行首轮 14 项均按预期断言失败（缺 ManagementService/createManagementApp/createRuntime/CLI）。后续回归曾捕获 route 非对象 patch 误报保存、CLI 吞掉具体指导、Vite 默认 no-cache 覆盖 no-store、Vite upgrade 绕过 Fastify Host 检查，分别先失败再最小修复。
- 历史 GREEN：`node --import /Users/mac/WorkBuddy/BuddyMux/node_modules/.pnpm/tsx@4.23.15/node_modules/tsx/dist/loader.mjs --test /Users/mac/WorkBuddy/BuddyMux/apps/server/test/service.test.ts /Users/mac/WorkBuddy/BuddyMux/apps/server/test/app.test.ts /Users/mac/WorkBuddy/BuddyMux/apps/server/test/discovery.test.ts /Users/mac/WorkBuddy/BuddyMux/apps/server/test/runtime.test.ts /Users/mac/WorkBuddy/BuddyMux/apps/server/test/regressions.test.ts /Users/mac/WorkBuddy/BuddyMux/apps/server/test/static.test.ts /Users/mac/WorkBuddy/BuddyMux/apps/server/test/development.test.ts /Users/mac/WorkBuddy/BuddyMux/apps/cli/test/cli.test.ts` 曾 22/22 PASS，退出码 0，仅 SQLite 实验警告。随后 upgrade Host 补丁后仅 app/development 4/4 PASS。均只本机临时 mock，不安装/复制/链接依赖，不代表标准 pnpm 入口或最终源码全部验证。
- 标准命令阻塞：最初 `pnpm --dir /Users/mac/WorkBuddy/BuddyMux exec tsx --test apps/server/test/service.test.ts` 意外触发 pnpm install，Broker 拒绝 symlinkAllModules 与 esbuild unlink；未重试安装、换 store、手工 symlink 或复制依赖。直接使用当时已有 loader 的上述历史测试不代表依赖安装成功。
- 最终只读审查修复（未新增运行）：core-reviewer 指出完整新 key+显式 headers 重填不应依赖丢失旧包，以及 Vite onClose 排在 HTTP server.close 后会等待浏览器 HMR。已先新增旧凭据丢失恢复用例与保持 HMR socket 关闭用例，再最小改为完整重填直接新包、缺省字段才读旧包，Vite cleanup 改 preClose；按最新暂停指令没有运行这两项 RED/GREEN，最新测试共 23 项待验证，任务保持进行中。
- 限制/待验证：标准 pnpm start/doctor 与安装修复、最终 23 项、生产构建/typecheck（本轮禁止）、真实系统凭据库、真实 WorkBuddy 热加载与别名、真实上游和 Windows/Linux 实机。首版无 If-Match 业务预条件，串行队列不等于防止两浏览器旧草稿覆盖；UI 仅能保护已观察到的更新。真实同步目标父目录须已存在，缺失安全报错，不擅自创建或改权限。
- 最终独立静态审查（Task 10，core-reviewer）：规格主路径符合、代码质量可接受，Critical=0/Important=0；已复读完整凭据重填恢复、route 非对象拒绝、Vite preClose/upgrade/安全头与 CLI 固定中文错误的源码及对应测试。Minor：upgrade 未独立断言恶意 Origin/Fetch Metadata，共享 checkBoundary 已静态核对。不运行任何命令，不将静态结论计作最新 23 项运行验证。

### Task 4：Web 管理台（源码已实现，静态审查交接中）
- 文件仅 `apps/web/`：Vite/index/main、`src/{App,api,model,styles}`、ProviderNav/RouteList/ProviderDialog/DiscoverDialog/RouteDrawer/StatusStrip/SettingsDrawer，以及五个聚焦行为测试文件；添加 build 脚本但未执行。Vue 3 + Element Plus，浅色暖灰蓝双栏、三态版本带、小屏平面路由记录。
- 真实接口：一次性 query bootstrap 交换 cookie 会话，成功或失败均清理 URL；CSRF 仅存内存、所有写请求携带请求头。初次 loading/error/真实空配置分离；完整 state 结构校验，Provider 出现 credentialRef 拒绝进入界面。Provider/route CRUD、主动发现/取消/搜索多选、手填合法 modelCode 映射、部分成功仅重试未成功、能力声明、启用的单一路由开关、网关控制、只读同步路径、同步确认、无秘密导出/增量导入均使用真实 API 回执，不静态假成功。
- RED→GREEN：8 项状态/序列化先以明确未实现异常失败，3 项会话/API 先失败，后续已有模型去重、已观察更新冲突、非法状态响应各先失败再实现。历史最近一次命令 `node --import /Users/mac/WorkBuddy/BuddyMux/node_modules/tsx/dist/loader.mjs --test /Users/mac/WorkBuddy/BuddyMux/apps/web/test/api.test.ts /Users/mac/WorkBuddy/BuddyMux/apps/web/test/model.test.ts /Users/mac/WorkBuddy/BuddyMux/apps/web/test/discovery.test.ts /Users/mac/WorkBuddy/BuddyMux/apps/web/test/conflict.test.ts /Users/mac/WorkBuddy/BuddyMux/apps/web/test/state.test.ts`：14/14 PASS、退出码 0；仅纯函数/注入 fetch 的安全边界测试，不访问真实上游或 WorkBuddy。之后组件级文案/焦点/回执刷新静态调整未运行 Vue 验证。
- 环境事件：首次按建议 `pnpm --dir … exec tsx --test …` 意外触发 pnpm 11 自动安装并以 ERR_PNPM_IGNORED_BUILDS（esbuild）失败；已告知 team-lead，未 approve-builds、换 store、手工链接、复制依赖或重试 install。上述已有 loader 测试不代表标准 pnpm 入口或安装成功。
- 安全/交互：秘密不回填/浏览器持久化，关闭清理本次输入；自定义头明确整体替换。版本只比较相等，不推断逐路由文件状态；禁用仍可发布。表单 dirty 关闭确认、局部错误保留输入、保存防重、模态焦点返回；轮询可取消，刷新失败保留最后事实。Provider/route 草稿与已观察最新定义不同会阻止覆盖、保留输入并提供确认后重读。
- 独立只读审查 Task 12/13 收到 4 项 P2：发现跨模式关闭会丢隐藏草稿、demo 最后 Provider 删除后无恢复端点、首次发现失败仍称未请求、旧 GET 可覆盖新写回执。源码已针对修订：联合两种模式所有未保存项、缓存本会话已确认 mock 地址且无地址时明确 CLI 重启、attempted/cancelled 区分、ApiClient 统一全部 CRUD/网关/同步/导入写请求 start/commit/finish 生命周期及客户端串行队列，App 在写期间拒绝刷新并在开始/接受回执时取消旧 GET，最后写完统一刷新。修订新增 `test/mutation.test.ts` 3 项测试，先写后实现；收到团队暂停运行信息后未执行这些新增测试的 RED/GREEN。最终 api/App 源码相对历史 14/14 已变化，不将旧 GREEN 当最终验证；最终共 17 项待允许后运行。ui-planner Task 14 最终定点只读复核确认：本轮未发现仍需阻塞源码收尾的重大静态问题，上述三项 P2 的触发路径均有针对性覆盖，跨模式 dirty、pendingMappings 与 baseline/latest 保护仍保留；审查全程未运行任何测试/构建/服务/截图，不据此宣称运行修复。
- 待验证：未 build/typecheck/Vite 启动/浏览器自动化/截图；Vue 模板运行、360/768/1024/1440 和 200% 缩放、键盘/读屏、对比度、触控目标、真实上游/系统凭据库/真实 WorkBuddy 均未实测。无 If-Match 原子业务预条件，UI 保护仅涵盖已观察更新，不能消除写入瞬间外部更新竞态；客户端串行不能替代服务端条件更新。静态审查不计作运行验收。

