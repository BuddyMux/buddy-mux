# BuddyMux V3 — Information Architecture & UX Specification

> 设计基线：Quiet Intelligence。  
> 目标：让复杂的上游模型关系可理解、可操作、可追溯；不是把所有技术能力堆进仪表盘。

## 1. UX 核心模型

用户需要理解并完成一条链路：

**来源（Where from） → 凭证（Who can access） → 模型（What is available） → 路由（How it is selected） → 客户端（Who consumes it） → 活动（What happened）**

Gateway 是运行承载层，在导航中作为系统服务单独呈现，不应与 Source 混为一谈。

## 2. 一级导航

```text
BuddyMux
├── Overview        概览
├── Sources         来源
├── Models          模型目录
├── Routing         路由
├── Clients         客户端
├── Activity        活动
├── Gateway         Gateway
└── Settings        设置
```

### 导航原则

- 一级导航控制在 8 项，保持可扫描。
- `Sources` 负责上游端点与凭证；`Models` 负责统一目录；`Routing` 负责请求决策；三者不可合并成一个“Provider 设置”页面。
- `Clients` 是面向用户的概念；内部可以有 Adapter、Installation、Config Target 等技术实体。
- Extensions 不进入首发一级导航，未实现能力不以空壳页面制造产品承诺。
- `Gateway` 同时是运行状态页和服务配置页，但运行事件进入 Activity。

## 3. 页面地图

```mermaid
flowchart TD
    O[Overview]
    O --> S[Sources]
    S --> SD[Source Detail]
    SD --> CR[Credentials]
    SD --> PM[Discovered Models]
    O --> M[Model Catalog]
    M --> MD[Model Detail]
    MD --> RA[Access & Routes]
    O --> R[Routing]
    R --> RP[Route Policy Detail]
    O --> C[Clients]
    C --> CI[Client Installation]
    CI --> CT[Config Target]
    CT --> DF[Diff Preview]
    DF --> RC[Sync Receipt]
    O --> A[Activity]
    A --> AD[Request Detail]
    O --> G[Gateway]
    O --> ST[Settings]
```

## 4. 页面规格

### 4.1 Overview — 概览

**页面要回答**：系统现在是否可用？有哪些待处理问题？模型是否能被客户端实际使用？

主布局：

1. 顶部标题、全局搜索/命令入口、Gateway 状态操作。
2. 系统拓扑摘要：Sources → Gateway → Clients；只展示连接/配置摘要，不用装饰性大图代替信息。
3. KPI：Sources 健康数、可用 Unified Models、Ready Routes、已同步客户端目标。
4. Needs Attention：凭证失败、无访问凭证的模型、未就绪路由、客户端配置冲突、Gateway 未运行。
5. 最近活动：发现、路由变更、配置写入、请求失败。

状态必须用文字 + 图标 + 颜色表达。不要只用绿点。

### 4.2 Sources — 来源列表

每张 Source 卡/行展示：名称、类型/协议、Base URL（可折叠/脱敏）、Credential 数、可发现模型数、连接状态、最近检查时间。

操作：添加来源、测试连接、进入详情、启用/暂停。删除前检查是否被 Route Policy 引用。

Source 创建流程采用渐进式表单：

1. 来源类型/驱动。
2. 连接信息（名称、Base URL、协议；必要时组织/版本信息）。
3. 添加首个 Credential 或选择 No Auth。
4. 测试连接。
5. 发现模型（可跳过，但显示后续待完成状态）。

### 4.3 Source Detail — 来源详情

二级 Tab：Overview / Credentials / Models / Settings。

**Credentials 列表**是核心：每行有可选名称、掩码尾缀、状态、发现模型数、最近测试时间、最近发现时间、启停状态。每个凭证可独立 Test / Discover。

添加 Credential：
- 名称可选；留空时用 Key 的短指纹/尾缀生成显示名，不暴露完整 Key。
- Secret 输入完成后立即交由安全存储；普通页面状态只保留 `credentialId` 和掩码。
- 显示“测试连接”和“发现模型”是不同操作。
- 禁用/删除时先检查 Route Candidate 引用，显示受影响路由与替代方案。

发现模型采用任务面板：进度、已发现数量、失败原因、取消按钮、结果预览。重复发现应幂等，不应重复插入同一 Provider Model。

### 4.4 Models — 统一模型目录

列表列：显示名称/对外 ID、厂商/能力标签（仅有元数据时）、上游实例数、可用 Credential 数、路由就绪状态、最近验证时间。

筛选：来源、协议、能力、是否有可用访问凭证、是否有 Route Policy。

详情侧栏/详情页：
- Unified Model identity / aliases。
- 关联 Provider Model 列表（Source + upstream model ID）。
- Credential Access 矩阵：发现、验证、失败、未知、禁用。
- 已引用 Route Policy 和客户端映射。
- 模型合并/拆分需要明确确认；系统只能建议，不应凭相似字符串静默合并。

### 4.5 Routing — 路由

首发采用易懂的策略编辑器，不做任意节点拖拽画布。

路由条目显示：下游 Model ID → Unified Model → Primary Provider Model / Credential → 可选备用候选 → Readiness。

编辑流程：
1. 选择对外模型 ID。
2. 选择 Unified Model。
3. 选择上游 Provider Model。
4. 只展示具备对应 Credential Access 关系的凭证。
5. 设置候选优先级；第一版默认一个 Primary，不自动启用复杂策略。
6. 系统检查协议、凭证、模型状态和禁用项。
7. 保存并记录版本/审计事件。

每个候选项明确显示“为什么可选/不可选”。候选列表不能用一个 Provider 的其他 Key 自动补全访问权限。

### 4.6 Clients — 客户端

展示客户端产品类别、Adapter 支持状态、安装检测状态、版本/Edition（若能可靠读取）、Config Target 数、最近同步状态。

详情：
- Installation 与 Config Target 分开显示。
- 每个目标显示路径、文件存在状态、最后修改时间、检测置信度、是否用户确认。
- 支持模型映射、排除模型、恢复默认/回滚。
- 支持状态需区分：Adapter 已实现、路径模式已支持、文件写入已验证、客户端刷新已验证、实际请求已验证。

**不得把配置格式可写等同于客户端运行兼容。**

### 4.7 Configuration Diff — 配置差异预览

预览区域分为：目标文件与备份策略、变更摘要、逐字段 Diff、冲突/风险提示、确认操作。

- 默认只读预览。
- 如果目标文件在预览后发生变化，确认时必须重新校验并要求重新预览。
- 不确定目标路径或存在多个匹配目标时，要求用户明确选择。
- 显示将写入的 Gateway URL 和本地 Gateway Key 的掩码值；不展示上游 Key。
- 用户取消不会产生文件修改。

### 4.8 Activity — 活动与请求诊断

过滤条件：时间、客户端、下游模型、上游 Source、Credential、结果、Trace ID。

请求详情展示：请求到达、鉴权、模型解析、路由决策、凭证选择、上游响应、流式结束等阶段的时间线；HTTP 状态和错误类别；耗时、Token/Usage（仅上游可验证时）。

默认不保存完整 Prompt / Response。允许用户显式打开短期诊断模式，并清楚显示保存范围与过期时间。

### 4.9 Gateway — 服务页

分区：运行状态、监听地址、端口、认证、本地客户端接入信息、协议能力、运行日志摘要。

- 默认仅 loopback。
- 监听地址变更需解释风险。
- Local Gateway Key 与 Upstream Credential 分开命名、展示和存储。
- Start/Stop 操作显示当前任务状态和错误恢复说明。

### 4.10 Settings — 设置

分组：General、Appearance、Security、Storage & Backup、Diagnostics、About。

不要把业务配置塞进设置页：Provider、模型和路由始终有自己的领域页面。

## 5. 关键交互模式

### Smart Add

一个入口，提供 API Provider / No-auth Endpoint / Local Model Server / Subscription Bridge（仅列出已实现驱动）。每个类型进入对应专用表单。未实现的类型标为 Planned，不可点击配置。

### Command Palette

快捷键 `Cmd/Ctrl + K`。支持导航、搜索 Source/Model/Client、执行常见动作。危险动作不通过命令面板直接确认写入，必须打开确认界面。

### Async Operation Surface

所有网络测试、模型发现、客户端检测和恢复均作为异步操作：operation ID、状态、进度、取消、结果和失败原因。页面切换后任务仍可从 Activity/任务入口查看。

### Empty / Loading / Error

每个核心页面定义四类状态：初始空态、加载、部分失败、完全失败。空态给出下一步操作，不显示虚假数据。

## 6. 视觉系统：Quiet Intelligence

### 色彩与主题

深色主题：Obsidian / Graphite / Slate；浅色主题：Warm Ivory / Stone / Cloud。品牌强调色用克制的 Signal Blue；Success / Warning / Danger 仅用于语义。

建议语义 Token：

| Token | Light | Dark |
|---|---|---|
| `bg-canvas` | `#F5F4F0` | `#171B22` |
| `bg-surface` | `#FFFFFF` | `#222A35` |
| `bg-elevated` | `#FBFAF7` | `#293342` |
| `text-primary` | `#20252D` | `#E9E7E1` |
| `text-secondary` | `#626B78` | `#AAB3BF` |
| `border-subtle` | `#E3E1DA` | `#354151` |
| `accent` | `#356EAE` | `#6B9DD6` |
| `success` | `#237E67` | `#55B99A` |
| `warning` | `#9A6A22` | `#D5A65B` |
| `danger` | `#B64F55` | `#E17B80` |

颜色可在实现时进行对比度验证微调；状态不允许只靠颜色表达。

### 字体与布局

- 拉丁界面优先使用系统无衬线或本地可用的现代 UI 字体；中文使用系统中文字体回退。
- 数字、模型 ID、路径和代码使用等宽字体。
- 8pt spacing grid；桌面侧栏建议 224–240px；主内容最大宽度按页面密度控制。
- 卡片圆角 10–12px；弹窗 14px；避免过度玻璃拟态、大面积渐变和装饰性发光。
- 支持窄窗口；表格在窄屏转换为卡片/横向滚动，不压缩关键路径。

### 交互与可访问性

- 交互反馈约 120–220ms；遵循 `prefers-reduced-motion`。
- 所有控件有键盘焦点态和可访问名称。
- 正文和非文本 UI 对比度按 WCAG AA 基础目标检查。
- 危险操作必须描述影响对象，按钮使用明确动词，例如“备份并写入配置”，不用“确定”。

## 7. 用户测试任务

在代码定型前至少进行 5 个任务走查（可由内部模拟用户完成）：

1. 添加第二把 API Key，并证明它独立发现了模型。
2. 找到一个由两把 Key 共同访问的模型。
3. 为该模型设置 Primary，并识别不可用的 Key 为什么不可选。
4. 预览某客户端配置差异，指出写入哪些文件和如何恢复。
5. 通过 Trace ID 诊断一次模型请求失败。

观察是否出现概念混淆：Source vs Credential、Provider Model vs Unified Model、配置写入 vs 客户端运行验证。

## 8. UX 交付验收

- 每个页面有明确的主要任务和主操作。
- 每个异步操作有 pending/success/failure/cancelled 状态。
- 所有危险变更可预览、可解释、可恢复。
- 不展示未实现工具或未经验证的兼容承诺。
- 状态、名称、错误和时间在全产品中一致。
