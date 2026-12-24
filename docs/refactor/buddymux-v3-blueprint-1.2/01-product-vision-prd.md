# BuddyMux V3 — Product Vision & PRD

> 文档性质：全新目标产品定义（Greenfield Product Spec）  
> 状态：Frozen — V3 Blueprint Baseline 1.2.2（产品负责人于 2026-12-24 确认冻结）  
> 原则：本文件不以任何现有代码、历史页面、数据库结构或旧架构为设计约束。

## 1. 产品定义

**BuddyMux 是一个运行在用户本机的 AI Control Plane（本地 AI 控制平面）**。它把分散的模型来源、访问凭证、模型目录、路由策略和 AI 客户端连接组织成一个可观测、可控、可恢复的系统。

产品不以“Provider 管理器”作为最终定位，也不只是一个 API 反向代理。它提供两个协同但边界明确的能力面：

- **Control Plane（管理控制平面）**：配置来源、凭证、模型、路由和客户端；预览并安全地投影客户端配置；观察系统状态。
- **Data Plane（请求数据平面）**：接收本机 AI 客户端请求，鉴权、解析模型、选择可访问该模型的凭证、执行协议适配并转发上游请求。

产品承诺：**用户能知道模型从哪里来、谁有权访问、请求将走哪条路径、客户端配置将被怎样修改，以及失败后如何恢复。**

## 2. 目标用户与核心任务

### 2.1 目标用户

- 同时使用多个 AI 编程/创作客户端的个人开发者与技术用户。
- 拥有多个模型服务商、多个账户或多把 API Key，需要统一管理的人。
- 希望在不同客户端复用同一套本地模型入口，而不在每个客户端重复维护上游密钥的人。
- 需要清楚了解模型可用性、路由来源和配置变更结果的进阶用户。

### 2.2 核心任务（Jobs to be Done）

1. **接入来源**：添加 API Provider、无鉴权端点、本地模型服务或兼容的订阅桥接来源。
2. **管理凭证**：在一个来源下维护多个独立 Credential；每个凭证可独立测试、发现模型和启停。
3. **建立模型目录**：把上游模型实例整理成统一、可搜索的模型目录，同时保留原始上游 ID 和凭证访问关系。
4. **配置路由**：明确设置某个对外模型 ID 对应的上游模型和候选凭证。
5. **连接客户端**：识别客户端安装与配置目标，预览变更，确认后备份和写入配置。
6. **运行与诊断**：启动 Gateway，查看请求轨迹、失败原因和配置同步回执。
7. **安全恢复**：在错误配置或写入失败时恢复备份，且不泄露上游密钥。

## 3. 产品原则

### 3.1 可解释优先

每一个模型必须能追溯到至少一个上游模型实例；每一个可用实例必须能追溯到发现或验证它的凭证；每条路由必须明确候选项及选择条件。

### 3.2 能力状态不混淆

以下状态必须分开表达，不能用一个绿色“健康”概括：

- 来源连接健康（Endpoint / Provider Health）
- Credential 鉴权健康（Credential Health）
- 某个上游模型对某凭证的访问验证状态（Model Access Health）
- Gateway 运行状态（Gateway Health）
- 某条路由的可执行状态（Route Readiness）
- 客户端配置写入与实际客户端运行验证状态（Sync / Runtime Validation）

### 3.3 安全变更优先

客户端配置默认只检测、不写入。任何写入必须经过差异预览、用户确认、备份、原子替换和结果回执。检测到多个可能目标时，不得静默猜测或同时写入。

### 3.4 先正确，再智能

第一阶段优先做明确的模型映射和凭证选择。自动负载均衡、智能评分、自动重试和复杂策略必须在基础能力、观测和安全语义成熟后引入。

### 3.5 本地优先与隐私最小化

核心配置在本机保存；上游密钥不进入普通 UI 状态、日志、分析事件或导出文件；默认不记录完整 Prompt / Response。

## 4. 产品边界

### 4.1 V3 核心范围

- 桌面管理 UI。
- Provider Source 与独立 Credential 管理。
- 每个 Credential 独立的连接测试和模型发现。
- ProviderModel / Unified Model Catalog / Credential Access 关系。
- 可解释的模型路由与确定性候选顺序。
- 本地 Gateway：本机回环监听、独立本地 API Key、协议适配、模型解析和请求转发。
- 客户端 Adapter、安装/配置目标检测、Diff、备份、原子写入、回执和恢复。
- 请求活动与系统诊断。

### 4.2 暂不作为首发承诺

- 自动发现所有 AI 客户端及所有版本。
- 对所有厂商协议和所有模型特性提供 100% 兼容。
- 自动识别所有项目级配置覆盖。
- 自动对流式请求进行透明故障切换。
- 复杂成本优化、智能调度、跨设备云同步。
- MCP / Skills / Prompt 市场等扩展生态。

这些能力可以进入后续路线图，但必须以具体 Adapter、协议能力矩阵和测试证据来声明支持程度。

## 5. 关键产品对象与术语

| 术语 | 定义 |
|---|---|
| Source | 用户配置的一条上游接入定义，包含端点、协议/驱动与多个凭证 |
| Provider Driver | 对特定 API 方言或兼容协议进行探测、请求和响应适配的实现 |
| Credential | 一个可独立鉴权的访问身份；可有 Secret，也可为 No Auth |
| Provider Model | 某 Source 暴露的原始上游模型实例，保留上游 model ID |
| Unified Model | 面向用户与下游客户端的逻辑模型条目，可映射一个或多个 Provider Model |
| Credential Access | 某 Credential 是否发现、验证或允许访问某 Provider Model 的关系记录 |
| Route Policy | 某个下游模型 ID 如何解析到上游 Provider Model / Credential 候选项 |
| Client Adapter | 理解某类客户端配置格式、字段约束和写入规则的适配器 |
| Config Target | 一份具体配置文件/配置位置；一个客户端安装可能有多个目标 |
| Sync Receipt | 一次配置变更的结果凭证，记录实际操作、备份及验证结果 |

**命名约束**：界面主要使用“来源、凭证、模型、路由、客户端、活动、Gateway”；技术文档使用 Source / Credential / Provider Model / Unified Model 等精确定义。避免把 Source、Provider、Credential 都统称为“供应商”。

## 6. 核心用户旅程与验收结果

### Journey A：首次接入一个 API 来源

1. 用户创建 Source，选择驱动/协议并填写 Base URL。
2. 添加 Credential（名称可选；无鉴权来源选 No Auth）。
3. 点击“测试连接”，得到独立测试结果。
4. 点击“发现模型”，为该 Credential 建立发现批次。
5. 系统保存 Provider Model 和 Credential Access 关系。
6. 用户确认哪些模型加入统一目录，或接受有依据的去重建议。

验收：两个凭证的发现结果不会互相覆盖；密钥只显示掩码；失败状态明确指向 Source、Credential 或模型访问验证层。

### Journey B：把模型提供给客户端

1. 用户在模型目录选定 Unified Model。
2. 创建或编辑 Route Policy，先确定唯一的对外 `public_model_id`，再绑定 Unified Model、Provider Model 与 Credential。
3. 系统执行路由就绪检查，确认候选凭证与路由模型身份一致，并指出访问证据、凭证版本或协议能力问题。
   - `verified` 候选可正常发布。
   - `discovered / untested` 或手工录入的候选默认不就绪；用户可显式选择“允许首次真实请求验证”，阅读可能产生费用的提示后，才可将其设为 Primary。
   - 保存、打开页面、刷新目录均不得自动调用模型。
4. 用户为某客户端选择对外模型 ID。
5. 系统生成配置 Diff。
6. 用户确认后，系统备份并原子写入。
7. 生成 Sync Receipt；客户端实际运行情况显示为“待客户端验证”，不能伪称已验证。

验收：配置文件中的本地 Gateway Key 与上游 Credential 完全分离；没有通过发布门槛的 Route 时不可把模型投影为“可用”。首次真实请求可以承担用户已明确授权的验证，但必须记录 `unverified_first_call`，不能伪称预验证成功。

### Journey C：一次请求的诊断

1. 客户端向本地 Gateway 请求某模型。
2. Gateway 鉴权并解析下游模型 ID。
3. Resolver 找到 Route Policy，Selector 只选择具备该模型访问关系的 Credential。
4. Protocol Adapter 转换请求并转发。
5. Activity 记录 Trace、选择结果、延迟和错误类别，不记录 Secret。

验收：用户能回答“请求来了没有、路由解析到什么、选了哪个凭证、失败在哪一层”，默认不需要查看完整提示词。

## 7. 功能需求与优先级

### P0 — 正确性底座

- Source CRUD、协议/驱动选择、连接测试。
- 多 Credential CRUD、独立测试、独立模型发现。
- Provider Model、Unified Model、Credential Access 的关系管理。
- 明确的静态 Route Policy 与 readiness 校验。
- Gateway 本机运行、鉴权、单模型路由和协议适配的端到端垂直切片。
- 至少一个客户端 Adapter 的检测、预览、备份、写入、回执、恢复。
- 本机 SQLite 凭据存储、数据库/备份敏感性告知、脱敏日志与 SQLite 迁移机制。

### P1 — 可管理和可诊断

- 多来源模型目录、显式归一化/别名管理。
- 多客户端 Adapter 与多 Config Target。
- 请求 Activity、错误分类、导出诊断包（脱敏）。
- Credential 和 Model Access 的健康检查。
- 确定性的备用 Credential（仅在可证明安全的请求阶段启用）。

### P2 — 智能化

- Routing Groups、轮询/优先级/健康策略。
- 成本、配额和用量统计（仅当上游返回可验证数据）。
- Provider 预设导入、模型能力元数据管理。
- 更多订阅桥接、客户端和协议适配。

### P3 — 扩展生态

- MCP / Skills / Prompts 管理。
- 远程 Gateway、跨设备配置同步。
- 插件扩展机制与可选自动化。

## 8. 非功能需求（初始目标）

- **安全**：默认仅监听 loopback；不向前端返回明文 Secret；日志和导出内容默认脱敏。
- **可靠**：配置文件写入可恢复；数据库迁移可回滚或有备份；后台请求任务可取消/超时。
- **可观测**：所有核心操作有 Operation ID；Gateway 请求有 Trace ID；重要写入有 Receipt。
- **可维护**：领域逻辑不依赖 Vue、Tauri API 或 SQLite 具体实现；Provider/Client Adapter 可独立测试。
- **可访问性**：键盘可达、清晰焦点态、非颜色单独传达状态、支持减少动态效果。
- **性能**：UI 不因上游探测阻塞；长任务异步显示状态；大模型目录提供分页/虚拟列表策略。

性能数值目标应在实现基线和目标硬件测试后确定，不在设计阶段虚构基准。

## 9. 成功指标

- 新增 Source 到模型目录可用的完成率与失败分布。
- 每 Credential 模型发现成功率、耗时及重复发现一致性。
- Route readiness 通过率与 Gateway 端到端成功率。
- 客户端配置同步成功率、恢复成功率、用户取消率。
- 用户诊断失败请求所需时间。
- 明文 Secret 泄露为零；未授权配置写入为零。

## 10. 产品验收门槛

V3 不以“页面都做出来”作为完成标准。首个可交付版本至少要通过：

1. 双 Credential 独立发现、合并目录、访问关系准确。
2. Gateway 通过本地 API Key 接收请求并按路由选择正确 Credential。
3. 一个客户端配置目标实现 Diff → Confirm → Backup → Atomic Write → Receipt → Restore。
4. 故障状态有明确归属与可操作的恢复建议。
5. 自动化测试证明 Secret 不进入日志、错误消息、导出包和普通 IPC 返回值。



## 11. Review Revision 1.1 — 首次接入与运行规则

本节是评审后的规范性补充，与前文冲突时以本节为准。

### 11.1 从空库到首次真实调用

V3 必须支持以下入口，不能要求用户先拥有系统预置的模型：

- 从完整模型发现结果创建 Unified Model 并绑定 Provider Model。
- 将 Provider Model 绑定到已有 Unified Model。
- 手工录入上游 `model_id`，创建来源为 `manual`、访问证据为 `untested` 的 Provider Model。

首次请求策略：

- `verified`：满足其他路由约束后可发布。
- `discovered / untested`：只有用户明确选择该候选并确认可能产生上游费用，Route Candidate 才可启用 `allow_unverified_once`。
- `manual / untested`：同样必须显式确认；不能仅因手工录入就推断模型存在或账户有权访问。
- 首次真实请求是正常用户请求，不是后台探测。成功后记录调用验证证据；明确鉴权/模型拒绝则阻止该凭证继续作为新请求候选；限流、超时等暂态失败只记录暂态错误，不推断永久无权。
- 独立的“测试模型”操作也必须由用户主动触发，清楚提示可能计费，并限定 Source、Credential 和 Model。

### 11.2 路由身份规则

`public_model_id` 是客户端实际请求的外部身份：全局唯一、区分大小写、完整字符串匹配。显示名称可修改，不改变该身份。每条 Route Policy 必须绑定一个 Unified Model；每个 Candidate 的 Provider Model 必须通过有效 Model Binding 归属于同一个 Unified Model。首期不做按客户端覆盖同一 `public_model_id` 的独立路由；客户端投影可使用 Adapter 明确支持的别名，但不能改变 Gateway 的全局身份。

### 11.3 V3 Preview 与正式替代版本

首个可运行预览版在 macOS Apple Silicon 上同时纳入 WorkBuddy 与 CodeBuddy 兼容验证；分别锁定并记录各自的 Edition / Build / Config Target。下游本地入口和上游 Driver 均支持 OpenAI Chat Completions；范围包括单一 Source、两把 Credential、Primary-only 路由及各客户端目标的真实请求。只有实际通过的客户端构建和能力才可声明支持，不以两者配置格式相近推定相互兼容。协议范围按 ADR-006 / ADR-011 执行。

预览版必须覆盖非流式、SSE 流式、工具调用增量、取消、上游错误、连接中断、用量字段处理及真实客户端推理。透明 Fallback 不属于预览版。

预览版不等于正式替代版本。正式替代版本须单独批准平台、客户端 Edition/版本、协议矩阵、用户数据迁移、签名安装、更新与回滚清单；未通过的旧有能力不得自动宣称兼容，也不得悄悄删除用户依赖的能力。

### 11.4 不可信客户端身份

多个客户端共享同一个 Local Gateway Key 时，Gateway 无法仅凭该 Key 证明请求来自哪个客户端。Activity 中客户端归因允许为 `unknown`。只有使用独立客户端凭证或其他经过验证的识别机制时，才可标记为已识别客户端；不得仅凭 User-Agent 或可伪造请求头作确定归因。
