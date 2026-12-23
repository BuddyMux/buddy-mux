我认真想了一下，我觉得这次应该换一个思路。

**如果让我从零开始设计 BuddyMux，我不会再把它设计成一个「Provider 管理工具」，而是把它设计成一个「个人 AI 基础设施控制台」（Personal AI Control Plane）。**

这两个定位有很大区别。

前者的核心是：添加 Provider、添加模型、配置工具。

后者的核心是：**我有哪些 AI 能力？这些能力从哪里来？哪些工具可以使用？如何路由、切换、容灾，以及如何知道整个系统运行得好不好？**

我认为后者才有机会让 BuddyMux 从一个方便的小工具，成长为真正有产品辨识度的桌面软件。

而且，我不建议简单照搬 Magpie 或 CC Switch。应该借鉴它们已经验证的产品能力，但创造自己的视觉语言和交互体系。

# **一、先做产品定位，而不是先画界面**

我研究了你提到的几个项目，以及 BuddyMux 当前的仓库和你上传的兼容性分析。

**Magpie**

借鉴：统一模型目录、账号池、路由组、Fallback、Gateway、Agent 管理。

[GitHub 项目](https://github.com/yetone/magpie/blob/main/README.md?plain=1\&utm_source=chatgpt.com) · [集成机制](https://github.com/yetone/magpie/blob/main/docs/integrating.md?utm_source=chatgpt.com)

[AI | Linux Notes (Arch / Manjaro KDE)](https://images.openai.com/static-rsc-4/QYIt9RPgeRnWhESLYvm53ZMUnqFWp7JHf1HziP1nmWtSTptgz7L5gIroLBejShPwTVv5hWV09jdlVuJkub_ShfWD_yltMk6t2b-n5hAjJcyW0TtY6-3UR1ZjhuJMSagWSDJ_vAfdW3ijAFf7f1x0jPnWxNyIi3mBrjBuv0F_sQ4?purpose=inline)

**CC Switch**

借鉴：多工具配置、Provider 预设、快速切换、MCP、Skills、托盘快捷操作。

[GitHub 项目](https://github.com/GaoKUpp/ccs-switch?utm_source=chatgpt.com) · [界面设计说明](https://github.com/farion1231/cc-switch/blob/main/docs/user-manual/en/1-getting-started/1.3-interface.md?utm_source=chatgpt.com)

[专家中心 | 腾讯云代码助手 CodeBuddy – AI 代码编辑器](https://images.openai.com/static-rsc-4/mD5sbS-a-u8vt7pnSUNXLCqOpYDORJhUxg9FZTnfZeu7nfMVtqrhbPQeGzWCOqFiEVLEf4DZkrMVyK9Ou9pG_lAHrT5M0dPwfLy__Ib9y34qBePKdN2U7GxdXx1eNL3cx6cBe8bYhG-lKdu1AYDdTLLSTQc2vTemeMfQpWJKobk?purpose=inline)

**WorkBuddy Bridge**

借鉴：把 WorkBuddy 自身订阅能力作为模型来源，扩展模型供应方式。

[GitHub 项目](https://github.com/hanhan1223/workbuddy-bridge?utm_source=chatgpt.com)

我从这些产品中总结出三个值得吸收的设计思想：

| 产品               | 值得借鉴                 | 不建议照搬                     |
| ---------------- | -------------------- | ------------------------- |
| Magpie           | Gateway、模型池、路由组、账号容灾 | 过早引入复杂的智能路由               |
| CC Switch        | 工具管理、配置同步、快捷切换       | 把整个首页变成应用切换列表             |
| WorkBuddy Bridge | 订阅账号作为上游能力           | 将 Bridge 的概念直接当成 Provider |

还有一个非常重要的启发：

Magpie 已经把 Provider、Agent、Routing Group 区分成不同概念，并让 Agent 直接消费统一 Gateway 的模型。这个架构值得 BuddyMux 借鉴。

[image](https://www.google.com/s2/favicons?domain=https://github.com\&sz=32)

GitHub+2



## **BuddyMux 的产品定位**

# **BuddyMux**

PERSONAL AI CONTROL PLANE

# **One gateway. Every model. Every tool.**

统一管理 AI 模型来源、账号凭据、模型路由和开发工具接入，让本机 AI 能力真正成为一个整体。

# **01**

**Sources**

模型从哪里来

# **02**

**Models**

有哪些能力

# **03**

**Agents**

谁可以使用

这三个概念应该成为整个产品的核心。

# **二、我会采用什么设计风格？**

我认为 BuddyMux 不应该做成传统后台管理系统，也不应该做成满屏卡片的 AI SaaS。

我会考虑三个设计方向。

首选 · Direction A

# **Quiet Intelligence**

*安静、精密、专业、有品质感。*

[VespeR.run - Control Plane For Claude and Codex](https://images.openai.com/static-rsc-4/Ht9IpW2l1BMZtYUVqVijhamETs_yG8SK-5qLDYmQ7X6qwyuDIWi2_4Hl4HFwYFAwXhi5JNSof0NFVcZVZrJROYJb6NeOTr57bBwtaQ5qhQD80NjprGN5wKHIQUUqiGI2a75ZERpEnh4gy7H24njEQST7tW3kmYi-DyP3Z1HPT4A?purpose=inline)

[vesper.run](https://vesper.run/?utm_source=chatgpt.com)

**设计特征**

- 深石墨色与暖灰色构成主视觉。
- 少量电光蓝作为交互强调色。
- 细线分割、低对比层次、克制的圆角。
- 数据可视化融入页面，而不是独立堆砌卡片。
- 通过精细排版和空间关系体现品质。

适合：专业开发者工具、AI Gateway、系统管理产品。

Direction B

# **Modern Swiss Lab**

*瑞士国际主义排版 + 技术实验室。*

[FIELD.IO : IBM: Quantum BlueJay Dashboard](https://images.openai.com/static-rsc-4/oO5X2WdB1MYiI8ri83nT6s0iZmbmEy3fMEGlrlx6Xz2j8jg6x3Bm0F-JOVysfUR9yccWr-u0ThXJ22azA9-BCI2X0UZ10Amm9-HMkuscjPzbh1gwyRDS47dxUhUf-hChGjAb8v3Cw0UyoHzMRZESG6HvNFUcL7t7U4opGB8tvKM?purpose=inline)

[field.io](https://field.io/explorations/ibm-bluejay-dashboard?utm_source=chatgpt.com)

**设计特征**

- 象牙白、黑色、钴蓝。
- 大字号标题和非常清晰的网格。
- 细节极其规整，图表和状态信息有秩序。
- 通过不对称布局、留白和文字比例形成视觉记忆点。

适合：强调信息架构、工具属性和专业度的产品。

Direction C

# **Ambient Computing**

*未来感、柔和、空间感。*

[Windows 11 Needs: Dual Pane Explorer, Desktop Widgets, and a Real PDF Editor | Windows Forum](https://images.openai.com/static-rsc-4/xRUwDtk0koJo6aketj7DEY7LX8mDAtOBLSedVOT53HAdQKQdEABpdVlIRcANSvS7fuOpaAdlgCMEcGe72Cuso58uED_vQDO2aJMAUdMoMFqq4bCQDsx9weFCVST0b3eDldZFsO8Mx_B5L0cThH-_7rxr9IiBBzvPDOEfAoEjii8?purpose=inline)

[windowsforum.com](https://windowsforum.com/threads/windows-11-needs-dual-pane-explorer-desktop-widgets-and-a-real-pdf-editor.387392/?utm_source=chatgpt.com)

**设计特征**

- 深色背景、轻量玻璃层和柔和光效。
- 模型节点、数据流、Gateway 状态的空间化展示。
- 状态切换、连接成功和请求流动有细腻动效。

适合：强调 AI 基础设施、智能路由和实时运行状态。

注意：容易过度装饰，必须限制玻璃效果和发光元素。

**我的最终选择是 A 为主、B 为辅、C 只用于局部。**

也就是：

- 整体使用 Quiet Intelligence。
- 信息排版使用 Swiss 的严谨网格。
- Gateway 运行状态、模型路由可视化借鉴 Ambient Computing。

我希望最终看起来像一个成熟的开发者产品，而不是一个套了深色主题的普通管理后台。

# **三、重新设计产品信息架构**

这是我认为最重要的部分。

我会彻底重新整理左侧导航。

## **新版导航结构**

**BuddyMux**

Gateway Online

**OVERVIEW**

&#x20;**总览 Dashboard**

**AI INFRASTRUCTURE**

&#x20;模型来源 Sources

&#x20;模型目录 Models

&#x20;路由策略 Routing

**INTEGRATIONS**

&#x20;工具接入 Agents

&#x20;扩展能力 Extensions

**OBSERVABILITY**

&#x20;请求记录 Activity

&#x20;使用统计 Usage

**SYSTEM**

&#x20;Gateway

&#x20;设置 Settings

概念导航稿 · 展示推荐的信息层级，不代表当前已实现的功能。

这套导航背后是一个很清楚的心智模型：

| 模块         | 用户想解决的问题        |
| ---------- | --------------- |
| Dashboard  | 我的 AI 系统运行得怎么样？ |
| Sources    | 我有哪些上游供应商和账号？   |
| Models     | 我有哪些可以使用的模型？    |
| Routing    | 请求应该交给谁处理？      |
| Agents     | 哪些工具可以使用这些模型？   |
| Extensions | 还能统一管理哪些开发工具能力？ |
| Activity   | 最近发生了什么？        |
| Usage      | 消耗了多少资源？        |
| Gateway    | 本地服务是否正常？       |

我特别建议不要把 Provider 和 API Key 当成两个平级导航。

API Key 是 Provider 下的凭据管理对象，不应该占据一级导航。

# **四、重新设计八个核心界面**

## **01 · Dashboard：让用户一眼看懂整个系统**

这是我最希望做出设计感的地方。

传统管理后台会把 Provider 数量、模型数量、请求数分别放在几张 KPI 卡片里。

我更希望采用一个具有视觉中心的 Gateway Overview。

[daisyUI and Tailwind CSS MCP server](https://images.openai.com/static-rsc-4/2KO8ie9ihfeg6oTyuI4mszSprcVnfbGTA34--icIu0vW0pg_GpAPQEDiG4RfMhXZ8UpEdiolKzjJr6MN_CRDvJWAAF_dV23lcVsYlYS_mLzyCP3K2CgZIvFEddLOq1pviWo-y0ZaWjWBZxX4BoOTO6yjGooOgs6qP0GBDMeXd_0?purpose=inline)

[daisyui.com](https://daisyui.com/blueprint/?utm_source=chatgpt.com)

页面结构：

**顶部：系统状态**

- Gateway Online / Offline
- 运行时间
- 本地监听地址
- 当前版本

**中部：AI 基础设施拓扑**

**Providers**

3 sources · 5 credentials

**BuddyMux Gateway**

Online · 127.0.0.1

Unified model routing

**WorkBuddy**

Ready

**CodeBuddy**

Ready

**Other**

Future

概念拓扑图：模型来源 → 统一 Gateway → 下游工具。

**底部：实时动态**

- 最近请求
- 最近添加的模型
- 失效的 Key
- 尚未同步的工具配置
- 最近一次配置变更

这里的重点不是让页面看起来复杂，而是让用户看到整个 AI 系统的健康状态。

## **02 · Sources：重新设计 Provider 管理**

我会把 Provider 改称为 Sources，中文叫「模型来源」。

因为未来来源不一定只有传统 API：

- OpenAI Compatible API
- Anthropic Compatible API
- 国内模型平台
- Magpie Gateway
- Ollama / LM Studio
- WorkBuddy 订阅桥接
- 其他本地或远程 Gateway

[Vaibhav Sisinty (@VaibhavSisinty) on X](https://images.openai.com/static-rsc-4/PxjX6vngzCDmMVdmKA3s0lz_3GlkOl-CUHYFDc6cPgrDlgRb6fiVr7j_8FLMxGaUs9HYGBdFBYT8VsmKTxPitTSjch2AzhisYIbISEoh3CI3FxQDvBFx-b5A3c2z7KQeIG8N-4ovMyWHjlPQgOS2iZq7FghUn8LhKS1Jneq68p8?purpose=inline)

[x.com](https://x.com/VaibhavSisinty/status/2071243586293952602?utm_source=chatgpt.com)

每个 Source 不再只是一个表单卡片，而是一张有信息密度的资源卡：

```
Alpha Cloud                         ● Healthy

OpenAI Compatible
api.alpha.example.com

  3 Credentials    18 Models    2 Agents

  Primary: Production
  Fallback: Backup

  [Models] [Credentials] [Settings]
```

进入详情后分为三个 Tab：

- Overview：连接状态、模型数量、健康状态。
- Credentials：多个 Key、各自模型发现结果。
- Models：此来源提供的模型。

**多 Key 的处理我会做得比 v2 更深入。**

每个 Key 有独立模型发现状态：

```
Production
  18 discovered models
  Last sync 2 min ago

Backup
  12 discovered models
  Last sync 5 min ago

Testing
  4 discovered models
  Last sync yesterday
```

模型目录不能简单按 Provider 合并，因为不同 Key 能访问的模型可能不同。

模型需要保存这样的关系：

`Source → Credential → Upstream Model`

这样未来做凭据切换、备用 Key、权限差异和模型健康状态才有基础。

## **03 · Models：建立真正的统一模型目录**

我认为这是 BuddyMux 的核心资产。

不要再把模型看成 Provider 表单里的附属数据。

模型应该成为独立的一级资源。

[LLM Gateway Frontend — built with AI on Blink](https://images.openai.com/static-rsc-4/cFS7B7J-nzp3JppLgzj36SXMgRTuSTAeC6uWGzE0yPVhqsuH6PNLanp5ICvqV3XtqVL8V4fh8F0ZiUPaDXNVb8fpG7CsSkeMIJGvWj6LRHma8LJIedU_TZznIF2N-LAS-reJtfzoDpbgVeVPywTNog9osuJhBa6Z3nLB87W8Tfk?purpose=inline)

[blink.new](https://blink.new/p/llm-gateway-frontend-0xbng2du?utm_source=chatgpt.com)

建议提供两种视图：

- List：适合大量模型管理。
- Grid：适合快速浏览模型能力。

模型条目：

```
Claude Sonnet 4.x

Anthropic · Alpha Cloud

Context        200K
Input          Text / Image
Reasoning      Supported

Available via:
  Production
  Backup

Assigned to:
  WorkBuddy
  CodeBuddy

[Configure] [Assign]
```

还应该加入几个未来非常有价值的能力：

1. 同名模型聚合，但保留多个来源。
2. 模型能力矩阵：文本、图片、工具调用、推理等。
3. 上游模型 ID 与对外 alias 独立。
4. 模型可用性和最近测试结果。
5. 模型价格和上下文信息来源标记，未知就明确显示未知。

这里不应该因为某个 API 返回了模型 ID，就自动宣称它支持全部能力。

## **04 · Routing：这是 BuddyMux 最值得进化的地方**

我认为这是可以真正向 Magpie 学习的功能。

但第一阶段不必马上实现非常复杂的智能路由。

可以分成三个等级：

Phase 1

**Direct Routing**

指定模型绑定指定 Provider / Credential。

Phase 2

**Fallback Routing**

主凭据失败时使用备用凭据；必要时切换备用模型。

Phase 3

**Smart Routing**

根据延迟、可用额度、成本、模型能力和用户规则选择路由。

界面可以采用可视化节点连接，但不要强制用户通过画布配置所有规则。

高级用户可以使用节点视图，普通用户使用简单的列表规则。

比如：

```
Coding Group
  ├─ Claude Sonnet / Alpha / Production
  ├─ Claude Sonnet / Alpha / Backup
  └─ DeepSeek V4 / DeepSeek / Default

Strategy: Ordered Fallback
```

需要注意：多个 Key 能访问同一模型，与多个模型组成一个路由组，是两种不同的关系。UI 应该明确区分。

## **05 · Agents：工具接入应该成为一个完整工作区**

我会把原来的「工具接入」升级为 Agents。

这里的 Agent 不只是一个客户端名称，而是一个实际使用模型的下游应用。

[Sulla Desktop — The AI Assistant That Handles Your Busywork](https://images.openai.com/static-rsc-4/7KsFWRgOBI9NKAlo3dsn4PVCHJaj0-626wkngpBlRFFa09vEhCQHljP45vETn_hwy3RDMPv-iltq5-RQqPUnVo9Ua3sZ1IFSvJ716QHA8APSdJEcBypQLQfLvKShjJKc_5qLnxRQDgbqEESabVpm36T4GmFejW-MOMNk5R00W54?purpose=inline)

[sulladesktop.com](https://sulladesktop.com/?utm_source=chatgpt.com)

建议界面：

- WorkBuddy
- CodeBuddy
- WorkBuddy AI（待验证）
- 未来的 Claude Code、Codex、OpenCode 等。

每个 Agent 进入详情后展示：

1. 检测到的配置位置。
2. 配置格式和版本验证状态。
3. 当前使用的模型。
4. 可用模型列表。
5. 排除规则。
6. 同步历史。
7. 配置文件备份和恢复。

这里有一个我认为非常重要的细节：

**客户端发现、配置写入、客户端实际运行验证必须分开显示。**

你上传的兼容性分析指出，WorkBuddy 国内版和国际版需要分别处理配置路径，而 CodeBuddy 国内版和国际版共享用户级路径，但不能因此宣称两个版本都经过完整验证。

tool-config-compat-analysis.md



所以 UI 应该显示：

| 工具           | 配置路径                        | 验证状态            |
| ------------ | --------------------------- | --------------- |
| WorkBuddy    | `.workbuddy/models.json`    | 已验证范围按实际记录      |
| WorkBuddy AI | `.workbuddy-ai/models.json` | 待适配             |
| CodeBuddy    | `.codebuddy/models.json`    | 国内版已验证，国际版待独立验收 |

不要做两个 CodeBuddy 入口指向同一个文件。

WorkBuddy 则应该允许用户选择不同安装版本对应的配置目标。这个细节对产品可信度非常重要。

## **06 · Activity：让系统运行过程可观察**

我很希望 BuddyMux 将来有一个真正好用的请求记录页面。

[LiteLLM + LangFuse: Observability for AI Agents | Cash Williams](https://images.openai.com/static-rsc-4/ggnsW8c1De_spe9__F58JVEq-i2Z957QFWCtzeibK4DO-XuI7Tf90rQIqvr_lwRXff3f5MoKxv566LM2FeAJuNVEg13Ad8apu7kkUwc8iaoBys5zKDgpPmT1W_E_-H_ih7z85xzRhW9fDv3DKcZzhO6iQspPS3wgCehUaaL7JQM?purpose=inline)

[cashwilliams.com](https://cashwilliams.com/litellm-langfuse-observability/?utm_source=chatgpt.com)

每次请求可以记录：

| 信息         | 内容                    |
| ---------- | --------------------- |
| Request ID | 请求追踪 ID               |
| Agent      | WorkBuddy / CodeBuddy |
| Model      | 请求模型                  |
| Source     | 实际上游                  |
| Credential | 使用的凭据名称               |
| Latency    | 响应耗时                  |
| Tokens     | 输入 / 输出 Token         |
| Status     | 成功 / 失败               |

点击一条记录，打开 Request Inspector：

```
Request #req_8F21

Agent       CodeBuddy
Requested   alpha/claude-sonnet
Resolved    Alpha / Production
Latency     1.24s
Status      200 OK

Routing trace
  ✓ Model resolved
  ✓ Credential selected
  ✓ Upstream connected
  ✓ Response streamed
```

但必须尊重隐私：

- 默认不保存完整 Prompt 和响应正文。
- API Key 永不进入普通日志。
- 用户主动打开详细调试时才记录必要内容，并明确告知。
- 统计数据要区分实际记录和估算数据。

## **07 · Extensions：未来可以扩展的能力中心**

我认为这个功能不一定第一版就实现，但应该预留产品位置。

可以借鉴 CC Switch 的 MCP、Skills 管理思路。

[image](https://www.google.com/s2/favicons?domain=https://github.com\&sz=32)

GitHub+1



未来可以逐步加入：

- MCP Server 管理。
- Skills 管理。
- Prompt 模板。
- Agent 配置同步。
- 配置备份和恢复。
- 模型能力测试。

不过要控制产品边界：BuddyMux 的核心始终是模型基础设施，不能为了追赶 CC Switch，把所有 AI 工具功能都塞进来。

## **08 · Gateway：一个真正专业的本机服务控制台**

[Olenro — One App for Every AI Coding CLI](https://images.openai.com/static-rsc-4/sKlULhHDiVgsfBHGo6mRq-OAHwsosTR1PwTGx2iseWv38u4mTA1A_Pk8G72Dy9MaxtQFflxzsjLhcoO7fDgM0Or823cCZlPEvjxX24HBD4Z148k6nXgYUzB7IKQRnE-mYaBpXe9kQfFIYuoUxFzO9E80G-FBdb6nyI-5K4CB3nU?purpose=inline)

[olenro.com](https://olenro.com/?utm_source=chatgpt.com)

建议包含：

- 服务启动 / 停止。
- 监听地址和端口。
- OpenAI Compatible API 地址。
- 本机 API Key 管理。
- 远程访问开关。
- 健康检查。
- 日志级别。
- 服务诊断。

本机 `BuddyMux-API-Key` 和上游 Provider API Keys 必须始终是两个独立的凭据体系。

本机 Gateway Key 负责客户端访问；上游凭据负责访问模型服务。

# **五、真正让人眼前一亮的交互设计**

我不想只让它漂亮。

我希望用户在操作的时候能感受到这个软件是精心设计的。

这里我会重点设计六个交互。

**01 · Command Palette**

强烈推荐

全局快捷命令，类似 Spotlight / Raycast。

Search anything...

⌘ K

ACTIONS

Add a provider

⌘ N

Refresh all models

Restart Gateway

Open Agents

不管用户在哪个页面，都能快速执行常用操作。

**02 · Smart Add**

添加 Provider 时，不再是填表单的枯燥过程。

## **Connect a model source**

选择一种连接方式

**API Provider**

使用 API Key

**Local Gateway**

连接其他网关

**Local Model**

Ollama / LM Studio

**Subscription Bridge**

订阅账号桥接

连接类型决定后续表单，不要求所有来源都填写 URL 和 Key。

**03 · Credential Discovery**

模型发现不是一个普通的加载动画，而是一个可观察的过程。

**Scanning credentials**

2 / 3

Production

18 models

Backup

12 models

Testing

Fetching...

用户可以看见每个 Key 的进度、成功数量和失败原因；可以中途停止，不会丢失已经获取的结果。

**04 · Visual Routing**

拖动节点，配置主用与备用路由。

Coding Route

Active

PRIMARY · Claude Sonnet

Alpha / Production

FALLBACK · Claude Sonnet

Alpha / Backup

FALLBACK · DeepSeek

DeepSeek / Default

这是高级模式。普通用户仍然可以使用简单的下拉选择和排序。

**05 · Configuration Diff**

真正写入文件之前，像 Git Diff 一样展示变化。

CODEBUDDY / models.json

\+

"alpha/claude-sonnet": { ... }

\~

"defaultModel": "alpha/claude-sonnet"

−

旧配置项（仅在明确选择移除时展示）

不只是展示模型数量，而是清楚告诉用户文件具体会发生什么变化。未确认的操作不写入。

**06 · System Tray Quick Control**

快速查看状态，不需要每次打开完整窗口。

BuddyMux

Online

Gateway

127.0.0.1:24118

Active models

24

Requests today

186

Open Dashboard　 Restart Gateway　 Quit

这些交互应该服务于真正的操作，而不是为了炫技。特别是 Command Palette、Diff 和模型发现过程，我认为值得优先实现。

# **六、我会建立一套全新的 Design System**

不是只挑几个好看的颜色，而是形成可持续扩展的设计规范。

## **视觉基础**

**Color palette · Quiet Intelligence**

Obsidian

\#171B22

Graphite

\#222A35

Slate

\#303B49

Ivory

\#E9E7E1

Signal Blue

\#467CC2

Success

\#42A88A

Warning

\#D5A65B

Error

\#D46C70

**Typography**

- 页面标题：28–32 px
- 区块标题：16–20 px
- 正文：13–14 px
- 辅助信息：11–12 px
- 数字、端口、模型 ID：等宽字体

推荐字体：Inter / Geist Sans + Geist Mono；中文使用系统中文字体回退。

**Spacing & Shape**

| Token    | 数值             |
| -------- | -------------- |
| 基础间距     | 4 px           |
| 常规间距     | 8 / 12 / 16 px |
| 内容区域间距   | 24 / 32 px     |
| 卡片圆角     | 10 px          |
| 弹窗圆角     | 14 px          |
| 侧边栏宽度    | 224 px         |
| 页面最大内容宽度 | 1440 px        |

**Motion**

- Hover：120–160ms
- 面板切换：180–220ms
- 弹窗：200–240ms
- 拓扑节点状态：轻微过渡，不做持续闪烁。
- 尊重系统减少动态效果设置。

我会特别强调：不要把整个桌面软件做成纯黑底。

深色模式可以作为默认设计方向，但也要提供完整浅色主题。高品质来自层次、留白、字体和细节，而不是暗色和发光。

# **七、功能上，我还会加入哪些值得借鉴的东西？**

这里我会稍微放开思路。

不意味着全部做，但应该把有价值的能力放进产品路线图。

| 功能             | 优先级 | 我的判断              |
| -------------- | --- | ----------------- |
| Provider 预设市场  | P1  | 常见服务商一键创建         |
| 多 Key 模型权限发现   | P0  | BuddyMux 的核心能力    |
| 模型健康检测         | P1  | 不止测试 Key，还要测试具体模型 |
| 自动 Fallback    | P1  | 提升实际可用性           |
| 模型路由组          | P2  | 参考 Magpie         |
| 模型价格与用量        | P2  | 有真实数据再展示          |
| 配置导入导出         | P1  | 降低迁移成本            |
| 自动备份与回滚        | P0  | 配置同步必须可靠          |
| MCP 管理         | P3  | 可以借鉴 CC Switch    |
| Skills 管理      | P3  | 暂时不属于核心           |
| WorkBuddy 订阅桥接 | P2  | 可以研究 Bridge 的实现   |
| 系统托盘快捷操作       | P1  | 非常适合桌面产品          |
| 请求诊断           | P2  | 对排查问题很有价值         |

其中有两个我想单独强调。

**第一，支持订阅型模型来源。**

可以研究 [WorkBuddy Bridge](https://github.com/hanhan1223/workbuddy-bridge?utm_source=chatgpt.com) 的技术路线。

WorkBuddy 本身已经是一个潜在的模型来源。未来可以研究将其账号能力转换为 BuddyMux 的上游来源，而不只是把 BuddyMux 模型写入 WorkBuddy 的配置文件。

这样 BuddyMux 就同时具备上下游两个方向的能力。

**第二，模型健康检测必须独立于 Key 健康检测。**

一个 Key 能成功调用 `/models`，不代表它能调用所有返回的模型。

我会设计：

- Credential Health：凭据是否有效。
- Model Health：具体模型是否可以调用。
- Endpoint Health：上游服务是否可达。
- Routing Health：整个路由链是否可用。

这是非常重要的产品差异化。

# **八、产品最终应该长什么样？**

我把我理想中的 BuddyMux 总结成一张产品结构图：

# **BuddyMux**

PERSONAL AI CONTROL PLANE

**Sources**

Providers / Keys

**Models**

Catalog / Capabilities

**Routing**

Rules / Fallback

**Unified Gateway**

Local AI Infrastructure

Authentication · API Adaptation · Routing · Observability

**WorkBuddy**

**CodeBuddy**

**More Agents**

**Activity · Usage · Diagnostics**

可观察、可追踪、可恢复

# **九、真正落地，我会分三个阶段**

不要一开始就做成一个庞大的产品。

**Phase 1 · Foundation**

最优先

# **把核心体验做到极致**

- 新 Dashboard
- Sources / Credentials
- 多 Key 独立模型发现
- 统一 Models Catalog
- Agents 工具接入
- Gateway 管理
- Diff、备份、回滚

**Phase 2 · Intelligence**

第二阶段

# **让系统真正智能起来**

- Routing Groups
- Credential Fallback
- Model Health
- 请求记录
- 用量统计
- Provider 预设
- 托盘快捷控制

**Phase 3 · Ecosystem**

长期规划

# **建立本地 AI 生态**

- 更多 Coding Agents
- WorkBuddy 订阅桥接
- MCP / Skills
- 远程 Gateway
- 配置同步
- 智能路由与成本优化

# **十、我的最终建议：先做一版全新的视觉原型**

我认为现在还不应该直接进入代码重构。

我们已经有 v2，它解决了功能完整性问题。但现在应该做的是一次真正的设计探索，暂时不考虑旧版页面怎么迁移。

我会用前面提到的专业设计方法组合起来：

| 专业方法                     | 解决的问题      |
| ------------------------ | ---------- |
| Design Inspiration       | 确定独特的视觉方向  |
| Information Architecture | 重新组织产品结构   |
| High-fidelity Mockups    | 设计高保真界面    |
| Design System            | 建立统一设计规范   |
| Component Design         | 设计精致的组件和状态 |
| Prototyping              | 实现完整可交互流程  |
| Accessibility Audit      | 检查可访问性     |
| Design Handoff           | 输出可实施的开发规范 |

这不是某一个技能最好，而是这套组合能覆盖从产品架构到视觉、交互、实现交付的全过程。

## **我建议下一版原型包含这些内容**

# **BuddyMux · Concept V3**

# **Quiet Intelligence**

A new vision for your personal AI control plane.

[Tom Osman 🐦‍⬛ (@tomosman) on X](https://images.openai.com/static-rsc-4/Ep5pUCPY-zKzmJCdr7sYxbx-3hUQ8GaFvi2xozUVaYGtcoDtzClSJMiF68eae4L3wuahURfh6JqrxQABABWg8Z6rPyjxLxfeu4PFmXA3v3a1gtRsice_urXbdMGjBsm_S6NduNNKaV_8_raVx6R5gzwQNyGK9vpzaHoplQmzBgU?purpose=inline)

[x.com](https://x.com/tomosman/status/2029811313182982315?utm_source=chatgpt.com)

**必须制作的完整页面：**

1. Dashboard：完整系统总览。
2. Sources：Provider 管理及多 Key。
3. Source Detail：Key 独立模型发现。
4. Models：统一模型目录及能力矩阵。
5. Routing：路由组与 Fallback。
6. Agents：WorkBuddy / CodeBuddy 工具接入。
7. Activity：请求详情与诊断。
8. Gateway：本机服务管理。
9. Settings：主题、快捷键、数据与备份。

   **交互重点：**

- Command Palette。
- Provider 智能添加。
- 多 Key 模型发现。
- 模型拖动分配。
- 路由节点编辑。
- 配置 Diff。
- Gateway 启停。
- 浅色 / 深色切换。

  目标：可展示、可交互、可下载的独立 HTML

**我还有一个设计上的坚持：**

不要让 BuddyMux 看起来像 Magpie 的简化版，也不要像 CC Switch 的另一个分支。

我希望用户第一次打开它时，会觉得：

> 这是一个真正理解 AI 模型、账号、路由和开发工具的专业基础设施产品。

而且它应该有自己的视觉识别度。

我会以 Quiet Intelligence 为主方向，重新设计整个产品，而不是在 v2 上继续修修补补。v2 的功能和数据关系可以继承，但页面布局、视觉语言和交互方式都允许推倒重来。

🎨 To turn this UI/UX design into polished, ready-to-use screens in seconds, you can use AIDesigner for AI-generated website UI, landing pages, and mobile app screens from a simple prompt, plus design edits, redesigns, prototypes, and brand kits: [https://www.aidesigner.ai/?via=fasih](https://www.aidesigner.ai/?via=fasih\&utm_source=chatgpt.com)

*Affiliate disclosure: The plugin creator is an independent AIDesigner affiliate and may earn a commission if you sign up through this link, at no additional cost to you. UI UX Designer is not sponsored or endorsed by AIDesigner.*