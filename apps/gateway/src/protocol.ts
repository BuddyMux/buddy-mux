import type { ProviderProtocol } from '@buddymux/contracts';

type Json = Record<string, unknown>;
function object(value: unknown): value is Json { return typeof value === 'object' && value !== null && !Array.isArray(value); }
function text(value: unknown): string { return typeof value === 'string' ? value : ''; }

/** 上游请求路径：Responses 协议用 /responses，其余沿用 /chat/completions。 */
export function upstreamPath(protocol: ProviderProtocol): string {
  return protocol === 'responses' ? '/responses' : '/chat/completions';
}

/**
 * 把下游 Chat Completions 请求转成上游格式，并把 model 改写为真实上游 ID。
 * chat 协议只改写 model，其余字段原样透传（保持既有行为）。
 */
export function convertRequest(protocol: ProviderProtocol, body: Json, upstreamModelId: string): Json {
  if (protocol !== 'responses') return { ...body, model: upstreamModelId };
  const messages = Array.isArray(body.messages) ? body.messages.filter(object) : [];
  const instructions: string[] = [];
  const input: unknown[] = [];
  for (const message of messages) {
    const role = text(message.role);
    if (role === 'system' || role === 'developer') { instructions.push(text(message.content)); continue; }
    if (role === 'tool') {
      input.push({ type: 'function_call_output', call_id: text(message.tool_call_id), output: text(message.content) });
      continue;
    }
    if (role === 'assistant' && Array.isArray(message.tool_calls)) {
      for (const call of message.tool_calls.filter(object)) {
        const fn = object(call.function) ? call.function : {};
        input.push({ type: 'function_call', call_id: text(call.id), name: text(fn.name), arguments: text(fn.arguments) });
      }
      if (text(message.content)) input.push({ role: 'assistant', content: text(message.content) });
      continue;
    }
    input.push({ role, content: message.content });
  }
  const tools = Array.isArray(body.tools) ? body.tools.filter(object).map(item => {
    const fn = object(item.function) ? item.function : {};
    return { type: 'function', name: text(fn.name), description: text(fn.description), parameters: fn.parameters ?? {}, ...(typeof fn.strict === 'boolean' ? { strict: fn.strict } : {}) };
  }) : undefined;
  const result: Json = { model: upstreamModelId };
  if (instructions.length) result.instructions = instructions.join('\n');
  result.input = input;
  if (tools) result.tools = tools;
  if (body.tool_choice !== undefined) result.tool_choice = body.tool_choice;
  if (typeof body.temperature === 'number') result.temperature = body.temperature;
  if (typeof body.top_p === 'number') result.top_p = body.top_p;
  if (body.stream === true) result.stream = true;
  if (typeof body.max_tokens === 'number') result.max_output_tokens = body.max_tokens;
  if (typeof body.max_completion_tokens === 'number') result.max_output_tokens = body.max_completion_tokens;
  if (object(body.response_format)) result.text = { format: body.response_format };
  if (object(body.metadata)) result.metadata = body.metadata;
  return result;
}

/** Responses 非流式响应转 Chat 响应。chat 协议原样返回。 */
export function convertResponse(protocol: ProviderProtocol, payload: unknown, alias: string): unknown {
  if (protocol !== 'responses' || !object(payload)) return payload;
  const output = Array.isArray(payload.output) ? payload.output.filter(object) : [];
  let content = '';
  const toolCalls: Json[] = [];
  let hasMessage = false;
  for (const item of output) {
    if (item.type === 'message' && Array.isArray(item.content)) {
      hasMessage = true;
      for (const part of item.content.filter(object)) if (part.type === 'output_text' && typeof part.text === 'string') content += part.text;
    } else if (item.type === 'function_call') {
      hasMessage = true;
      toolCalls.push({ id: text(item.call_id), type: 'function', function: { name: text(item.name), arguments: text(item.arguments) } });
    }
  }
  const usage = object(payload.usage) ? payload.usage : {};
  const message: Json = { role: 'assistant', content: hasMessage && content ? content : null };
  if (!hasMessage) message.content = '';
  if (toolCalls.length) message.tool_calls = toolCalls;
  return {
    id: text(payload.id) || `chatcmpl-buddymux`,
    object: 'chat.completion',
    created: typeof payload.created_at === 'number' ? payload.created_at : Math.floor(Date.now() / 1000),
    model: alias,
    choices: [{ index: 0, message, finish_reason: toolCalls.length ? 'tool_calls' : 'stop' }],
    usage: {
      prompt_tokens: typeof usage.input_tokens === 'number' ? usage.input_tokens : 0,
      completion_tokens: typeof usage.output_tokens === 'number' ? usage.output_tokens : 0,
      total_tokens: typeof usage.total_tokens === 'number' ? usage.total_tokens : 0,
    },
  };
}

interface ToolState { index: number; id: string; name: string }

/**
 * 把 Responses 流式 SSE 转成 Chat Completions 流式 SSE。
 * 逐行解析，跨 chunk 缓冲半行；忽略 Responses 生命周期事件，只映射文本与工具调用增量。
 */
export function responsesStreamToChat(alias: string): TransformStream<Uint8Array, Uint8Array> {
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  let buffer = '';
  let finished = false;
  let sentRole = false;
  const tools = new Map<string, ToolState>();
  let toolCount = 0;
  let responseId = 'chatcmpl-buddymux';
  let created = Math.floor(Date.now() / 1000);

  const frame = (delta: Json, finishReason: string | null = null) =>
    `data: ${JSON.stringify({ id: responseId, object: 'chat.completion.chunk', created, model: alias, choices: [{ index: 0, delta, finish_reason: finishReason }] })}\n\n`;

  function convertEvent(raw: string): string[] {
    if (!raw || raw === '[DONE]') return [];
    let event: Json;
    try { event = JSON.parse(raw) as Json; } catch { return []; }
    const type = text(event.type);
    if (type === 'response.created' && object(event.response)) {
      if (text(event.response.id)) responseId = text(event.response.id);
      if (typeof event.response.created_at === 'number') created = event.response.created_at;
    }
    if (type === 'response.output_item.added' && object(event.item) && event.item.type === 'function_call') {
      const item = event.item;
      const itemId = text(item.id);
      const state: ToolState = { index: toolCount++, id: text(item.call_id), name: text(item.name) };
      if (itemId) tools.set(itemId, state);
      if (!sentRole) { sentRole = true; return [frame({ role: 'assistant', content: '' }), frame({ tool_calls: [{ index: state.index, id: state.id, type: 'function', function: { name: state.name, arguments: '' } }] })]; }
      return [frame({ tool_calls: [{ index: state.index, id: state.id, type: 'function', function: { name: state.name, arguments: '' } }] })];
    }
    if (type === 'response.output_text.delta' && typeof event.delta === 'string') {
      if (!sentRole) { sentRole = true; return [frame({ role: 'assistant', content: '' }), frame({ content: event.delta })]; }
      return [frame({ content: event.delta })];
    }
    if (type === 'response.function_call_arguments.delta' && typeof event.delta === 'string') {
      const itemId = text(event.item_id);
      const state = tools.get(itemId);
      if (!state) return [];
      return [frame({ tool_calls: [{ index: state.index, function: { arguments: event.delta } }] })];
    }
    if (type === 'response.completed' && !finished) {
      finished = true;
      const reason = toolCount ? 'tool_calls' : 'stop';
      if (!sentRole) return [frame({}, reason), 'data: [DONE]\n\n'];
      return [frame({}, reason), 'data: [DONE]\n\n'];
    }
    if (type === 'error' && !finished) {
      finished = true;
      return [frame({}, 'stop'), 'data: [DONE]\n\n'];
    }
    return [];
  }

  return new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      buffer += decoder.decode(chunk, { stream: true });
      let index: number;
      while ((index = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, index).replace(/\r$/, '');
        buffer = buffer.slice(index + 1);
        if (!line.startsWith('data:')) continue;
        for (const output of convertEvent(line.slice(5).trim())) controller.enqueue(encoder.encode(output));
      }
    },
    flush(controller) {
      const tail = buffer.replace(/\r$/, '');
      if (tail.startsWith('data:')) for (const output of convertEvent(tail.slice(5).trim())) controller.enqueue(encoder.encode(output));
      if (buffer) { /* 半行无换行：无完整事件，忽略 */ }
      if (!finished) {
        finished = true;
        controller.enqueue(encoder.encode(frame({}, toolCount ? 'tool_calls' : 'stop')));
        controller.enqueue(encoder.encode('data: [DONE]\n\n'));
      }
    },
  });
}
