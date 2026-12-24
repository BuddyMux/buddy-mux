# ADR-006 — 首发 Gateway 协议与流式语义

- 状态：**Accepted（技术预览协议基线）**
- 决策日期：2026-12-23
- 影响文档：01、03、05、06、08

## 背景

首发必须选择可完整验收的窄协议范围。只证明一次非流式 HTTP 请求成功，无法证明真实 AI 客户端可用；工具调用增量、SSE 结束、取消和错误映射都是基本能力。

## 决策

技术预览的下游 Gateway 入口固定为 OpenAI Chat Completions：

- `GET /v1/models`：返回当前可用的公开 `public_model_id` 列表及稳定展示元数据；不得泄露上游 Secret 或未经投影的内部身份。
- `POST /v1/chat/completions`
- 本机 Bearer 鉴权。
- 下游 `model` 字段必须精确匹配 `public_model_id`。
- 首发上游 Driver 采用 OpenAI Chat Completions 兼容协议；Base URL 与路径拼接由 Driver 明确定义，不假设所有厂商相同。
- 不宣称首发支持 Responses API、Anthropic Messages、Embeddings、Images、Audio 或其他接口；未支持的端点返回明确错误。

### 必须支持的语义

- 非流式 Chat Completion。
- SSE streaming：正确转发 `data:` chunk、增量 content、finish reason、最终 `[DONE]`；不得把流式请求缓冲成完整响应后才返回。
- Tool calling：完整保留 `tool_calls` 的增量索引、ID、函数名与参数 JSON 增量；不能把多个工具调用拼成一个。
- Usage：只转发上游明确提供的数据；不自行猜测或补造 Token 数。
- Cancellation：下游连接断开/取消时向上游取消信号传播，关闭本地任务和响应流。
- Error：在响应头/正文尚未提交时映射为稳定错误结构；一旦 SSE 已开始，不能伪装成新的 JSON 错误响应，应按流协议结束并记录 Trace 结果。
- Response model：向客户端返回 public model ID，维持下游稳定身份；上游原始 ID 仅用于内部路由和诊断。

### 重试与 Fallback

首期 Primary-only。任何请求一旦开始向下游提交响应字节，就不得自动换 Key 或重试。对有副作用或费用不确定的请求，即使尚未输出下游字节，也不得默认自动重放。自动 Fallback 后置，需另行 ADR 定义请求可重放条件、幂等键和流开始边界。

### 能力声明

只声明经过真实客户端与上游 Driver 契约测试的参数/能力。未知字段采用以下策略：若边界与上游兼容路径允许安全、无损透传，则保留原字段；若无法确认其影响但能安全保留，则透传并向用户/诊断显示兼容性警告；只有当 Gateway 必须丢弃、改写或误解会影响请求含义的字段，或字段违反安全限制时，才在发送前以 `PROTOCOL_CAPABILITY_UNSUPPORTED` 拒绝。不得静默丢弃有意义的字段。

## 后果与权衡

- 首发协议覆盖范围有限，但可以建立可信、可复现的兼容基线。
- 后续协议通过独立 Driver / Protocol Adapter 增加，不把协议差异散落到路由和 UI。

## 验收

- `GET /v1/models` 返回对外模型目录；非流式请求成功，并正确映射模型 ID 与用量。
- SSE 分块、finish reason、`[DONE]` 正确。
- 多个 Tool Call 的增量片段不串线、不丢失。
- 客户端取消能停止本地转发任务；记录取消而不是上游成功。
- 上游在流开始前失败时映射稳定错误；流开始后失败按流错误语义结束。
- 未知字段按安全透传/警告/必要拒绝规则处理。WorkBuddy 与 CodeBuddy 是 ADR-011 定义的 Preview 必测客户端；DeskDive 等其他 OpenAI-compatible 客户端可作为额外互通测试对象，但不构成 Preview 发布门槛，除非后续产品决定明确扩大范围。未支持端点明确拒绝，首期不自动 Fallback。
