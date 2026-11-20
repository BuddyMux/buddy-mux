import type { ProviderProtocol } from '@buddymux/contracts';
import { AppError } from '@buddymux/core/errors';

type Json = Record<string, unknown>;
function object(value: unknown): value is Json { return typeof value === 'object' && value !== null && !Array.isArray(value); }
function text(value: unknown): string { return typeof value === 'string' ? value : ''; }
function textParts(value: unknown): string {
  return Array.isArray(value) ? value.filter(object).filter(part => ['text', 'input_text', 'output_text'].includes(text(part.type))).map(part => text(part.text)).join('') : text(value);
}

/** Chat 文本、图片、文件块转成 Responses 输入块；字符串无需变换。 */
function toInputContent(content: unknown): unknown {
  if (!Array.isArray(content)) return content;
  return content.map(part => {
    if (!object(part)) return part;
    if (part.type === 'text') return { type: 'input_text', text: text(part.text) };
    if (part.type === 'image_url' && object(part.image_url)) {
      return { type: 'input_image', image_url: text(part.image_url.url), detail: text(part.image_url.detail) || 'auto' };
    }
    if (part.type === 'file' && object(part.file)) {
      const { file_id, filename, file_data } = part.file;
      return { type: 'input_file', file_id, filename, file_data };
    }
    return part;
  });
}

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
    if (role === 'system' || role === 'developer') { const instruction = textParts(message.content); if (instruction) instructions.push(instruction); continue; }
    if (role === 'tool') {
      const content = toInputContent(message.content);
      const output = Array.isArray(content) && !content.every(part => object(part) && part.type === 'input_text') ? content : textParts(message.content);
      input.push({ type: 'function_call_output', call_id: text(message.tool_call_id), output });
      continue;
    }
    if (role === 'assistant') {
      const content = textParts(message.content);
      if (content) input.push({ role: 'assistant', content });
      if (Array.isArray(message.tool_calls)) for (const call of message.tool_calls.filter(object)) {
        const fn = object(call.function) ? call.function : {};
        input.push({ type: 'function_call', call_id: text(call.id), name: text(fn.name), arguments: text(fn.arguments) });
      }
      continue;
    }
    input.push({ role, content: toInputContent(message.content) });
  }
  const tools = Array.isArray(body.tools) ? body.tools.filter(object).map(item => {
    if (item.type !== 'function' || !object(item.function)) return item;
    const fn = item.function;
    return { type: 'function', name: text(fn.name), description: text(fn.description), parameters: fn.parameters ?? { type: 'object', properties: {} }, strict: fn.strict === true };
  }) : undefined;
  const result: Json = { model: upstreamModelId };
  if (instructions.length) result.instructions = instructions.join('\n');
  result.input = input;
  if (tools?.length) result.tools = tools;
  if (body.tool_choice !== undefined) {
    const choice = body.tool_choice;
    result.tool_choice = object(choice) && choice.type === 'function' && object(choice.function)
      ? { type: 'function', name: choice.function.name } : choice;
  }
  if (typeof body.parallel_tool_calls === 'boolean') result.parallel_tool_calls = body.parallel_tool_calls;
  if (typeof body.store === 'boolean') result.store = body.store;
  if (typeof body.temperature === 'number') result.temperature = body.temperature;
  if (typeof body.top_p === 'number') result.top_p = body.top_p;
  if (body.stream === true) result.stream = true;
  if (typeof body.max_tokens === 'number') result.max_output_tokens = body.max_tokens;
  if (typeof body.max_completion_tokens === 'number') result.max_output_tokens = body.max_completion_tokens;
  if (object(body.response_format)) {
    const format = body.response_format;
    if (format.type === 'json_schema' && object(format.json_schema)) {
      const { name, schema, description, strict } = format.json_schema;
      result.text = { format: { type: 'json_schema', name, schema, ...(typeof description === 'string' ? { description } : {}), strict: strict === true } };
    } else if (format.type === 'text' || format.type === 'json_object') result.text = { format: { type: format.type } };
  }
  if (object(body.metadata)) result.metadata = body.metadata;
  const reasoningEffort = typeof body.reasoning_effort === 'string' ? body.reasoning_effort : object(body.reasoning) ? text(body.reasoning.effort) : '';
  if (['none', 'minimal', 'low', 'medium', 'high', 'xhigh'].includes(reasoningEffort)) result.reasoning = { effort: reasoningEffort };
  return result;
}

function responseOutput(payload: unknown) {
  let content = '', refusal = '';
  const toolCalls: Array<{ id: string; type: 'function'; function: { name: string; arguments: string } }> = [];
  for (const item of object(payload) && Array.isArray(payload.output) ? payload.output.filter(object) : []) {
    if (item.type === 'message' && Array.isArray(item.content)) {
      for (const part of item.content.filter(object)) {
        if (part.type === 'output_text') content += text(part.text);
        if (part.type === 'refusal') refusal += text(part.refusal);
      }
    } else if (item.type === 'function_call' && text(item.call_id) && text(item.name)) {
      toolCalls.push({ id: text(item.call_id), type: 'function', function: { name: text(item.name), arguments: text(item.arguments) } });
    }
  }
  return { content, refusal, toolCalls };
}

function responseFinishReason(payload: unknown, hasTools: boolean, incomplete = false) {
  if (object(payload)) {
    if (payload.status === 'failed' || payload.status === 'cancelled' || payload.error) {
      throw new AppError('UPSTREAM_GENERATION_FAILED', '上游接受了请求，但生成失败', 502);
    }
    if (incomplete || payload.status === 'incomplete') {
      const reason = object(payload.incomplete_details) ? payload.incomplete_details.reason : undefined;
      if (reason === 'max_output_tokens') return 'length';
      if (reason === 'content_filter') return 'content_filter';
      throw new AppError('UPSTREAM_GENERATION_FAILED', '上游未完成生成', 502);
    }
  } else if (incomplete) throw new AppError('UPSTREAM_GENERATION_FAILED', '上游未完成生成', 502);
  return hasTools ? 'tool_calls' : 'stop';
}

const emptyOutput = () => new AppError('UPSTREAM_EMPTY_OUTPUT', '上游没有返回可显示的正文或工具调用', 502);

/** Responses 非流式响应转 Chat 响应。chat 协议原样返回。 */
export function convertResponse(protocol: ProviderProtocol, payload: unknown, alias: string): unknown {
  if (protocol !== 'responses') return payload;
  if (!object(payload)) throw new AppError('UPSTREAM_PROTOCOL_ERROR', '上游响应格式无效', 502);
  const { content, refusal, toolCalls } = responseOutput(payload);
  const finishReason = responseFinishReason(payload, toolCalls.length > 0);
  if (!Array.isArray(payload.output)) throw new AppError('UPSTREAM_PROTOCOL_ERROR', '上游响应缺少 Responses output', 502);
  if (!content && !refusal && !toolCalls.length && finishReason === 'stop') throw emptyOutput();
  const usage = object(payload.usage) ? payload.usage : {};
  const message: Json = { role: 'assistant', content: content || null };
  if (refusal) message.refusal = refusal;
  if (toolCalls.length) message.tool_calls = toolCalls;
  return {
    id: text(payload.id) || `chatcmpl-buddymux`,
    object: 'chat.completion',
    created: typeof payload.created_at === 'number' ? payload.created_at : Math.floor(Date.now() / 1000),
    model: alias,
    choices: [{ index: 0, message, finish_reason: finishReason }],
    usage: {
      prompt_tokens: typeof usage.input_tokens === 'number' ? usage.input_tokens : 0,
      completion_tokens: typeof usage.output_tokens === 'number' ? usage.output_tokens : 0,
      total_tokens: typeof usage.total_tokens === 'number' ? usage.total_tokens : 0,
    },
  };
}

interface ToolState { index: number; id: string; sentArguments: boolean }

/** 把 Responses SSE 转成 Chat chunk；只有确认上游完成后才发 [DONE]。 */
export function responsesStreamToChat(alias: string, terminal?: (reason: string) => void): TransformStream<Uint8Array, Uint8Array> {
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  let buffer = '';
  let eventName = '';
  let data: string[] = [];
  let dataLength = 0;
  let finished = false;
  let sentRole = false;
  let sentContent = false;
  let sentRefusal = false;
  const tools = new Map<string, ToolState>();
  let toolCount = 0;
  let responseId = 'chatcmpl-buddymux';
  let created = Math.floor(Date.now() / 1000);

  const frame = (delta: Json, finishReason: string | null = null) =>
    `data: ${JSON.stringify({ id: responseId, object: 'chat.completion.chunk', created, model: alias, choices: [{ index: 0, delta, finish_reason: finishReason }] })}\n\n`;

  function withRole(frames: string[]) {
    if (sentRole) return frames;
    sentRole = true;
    return [frame({ role: 'assistant', content: '' }), ...frames];
  }

  function addTool(id: string, name: string, args = '') {
    const state: ToolState = { index: toolCount++, id, sentArguments: !!args };
    return { state, output: frame({ tool_calls: [{ index: state.index, id, type: 'function', function: { name, arguments: args } }] }) };
  }

  function convertEvent(raw: string, name: string): string[] {
    if (!raw || raw === '[DONE]' || finished) return [];
    let parsed: unknown;
    try { parsed = JSON.parse(raw); }
    catch { throw new AppError('UPSTREAM_PROTOCOL_ERROR', '上游 SSE 事件不是有效 JSON', 502); }
    if (!object(parsed)) throw new AppError('UPSTREAM_PROTOCOL_ERROR', '上游 SSE 事件格式无效', 502);
    const event = parsed;
    const type = text(event.type) || name;
    if (!sentRole && object(event.response)) {
      if (text(event.response.id)) responseId = text(event.response.id);
      if (typeof event.response.created_at === 'number') created = event.response.created_at;
    }
    if (type === 'error' || type === 'response.failed' || type === 'response.cancelled') {
      throw new AppError('UPSTREAM_GENERATION_FAILED', '上游接受了请求，但生成失败', 502);
    }
    if (type === 'response.output_item.added' && object(event.item) && event.item.type === 'function_call') {
      const item = event.item;
      const itemId = text(item.id), callId = text(item.call_id), fnName = text(item.name);
      if (!itemId || !callId || !fnName || tools.has(itemId)) return [];
      const added = addTool(callId, fnName, text(item.arguments));
      tools.set(itemId, added.state);
      return withRole([added.output]);
    }
    if ((type === 'response.output_text.delta' || type === 'response.refusal.delta') && typeof event.delta === 'string' && event.delta) {
      if (type === 'response.refusal.delta') { sentRefusal = true; return withRole([frame({ refusal: event.delta })]); }
      sentContent = true;
      return withRole([frame({ content: event.delta })]);
    }
    if (type === 'response.function_call_arguments.delta' && typeof event.delta === 'string' && event.delta) {
      const state = tools.get(text(event.item_id));
      if (!state) return [];
      state.sentArguments = true;
      return [frame({ tool_calls: [{ index: state.index, function: { arguments: event.delta } }] })];
    }
    if (type !== 'response.completed' && type !== 'response.incomplete') return [];
    const final = responseOutput(event.response);
    const reason = responseFinishReason(event.response, toolCount > 0 || final.toolCalls.length > 0, type === 'response.incomplete');
    const frames: string[] = [];
    if (!sentContent && final.content) { sentContent = true; frames.push(frame({ content: final.content })); }
    if (!sentRefusal && final.refusal) { sentRefusal = true; frames.push(frame({ refusal: final.refusal })); }
    for (const call of final.toolCalls) {
      const state = [...tools.values()].find(tool => tool.id === call.id);
      if (!state) frames.push(addTool(call.id, call.function.name, call.function.arguments).output);
      else if (!state.sentArguments && call.function.arguments) frames.push(frame({ tool_calls: [{ index: state.index, function: { arguments: call.function.arguments } }] }));
    }
    if (!sentContent && !sentRefusal && !toolCount && reason === 'stop') throw emptyOutput();
    finished = true;
    terminal?.(reason);
    return withRole([...frames, frame({}, reason), 'data: [DONE]\n\n']);
  }

  const maxEventLength = 8 * 1024 * 1024;
  const eventTooLarge = () => new AppError('UPSTREAM_PROTOCOL_ERROR', '上游 SSE 事件过大', 502);
  return new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      if (finished) return;
      buffer += decoder.decode(chunk, { stream: true });
      let start = 0;
      for (let end = buffer.indexOf('\n'); end !== -1; end = buffer.indexOf('\n', start)) {
        if (end - start > maxEventLength) throw eventTooLarge();
        const line = buffer.slice(start, end).replace(/\r$/, '');
        start = end + 1;
        if (!line) {
          const raw = data.join('\n');
          const name = eventName;
          eventName = '';
          data = [];
          dataLength = 0;
          for (const output of convertEvent(raw, name)) controller.enqueue(encoder.encode(output));
          if (finished) { buffer = ''; return; }
        } else if (line.startsWith('data:')) {
          dataLength += line.length;
          if (dataLength > maxEventLength) throw eventTooLarge();
          data.push(line.slice(5).replace(/^ /, ''));
        } else if (line.startsWith('event:')) eventName = line.slice(6).trim();
      }
      buffer = buffer.slice(start);
      if (buffer.length > maxEventLength) throw eventTooLarge();
    },
    flush() {
      if (!finished) throw new AppError('UPSTREAM_STREAM_INCOMPLETE', '上游 SSE 在生成完成前结束', 502);
    },
  });
}
