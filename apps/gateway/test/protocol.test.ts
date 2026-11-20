import test from 'node:test';
import assert from 'node:assert/strict';
import { convertRequest, convertResponse, responsesStreamToChat, upstreamPath } from '../src/protocol.ts';

test('chat 协议请求路径与 body 只改写 model', () => {
  assert.equal(upstreamPath('chat'), '/chat/completions');
  assert.equal(upstreamPath('responses'), '/responses');
  const body = { model: 'alias/x', messages: [{ role: 'user', content: 'hi' }], temperature: 0.5, vendor: 1 };
  assert.deepEqual(convertRequest('chat', body, 'real/model'), { ...body, model: 'real/model' });
  assert.deepEqual(convertResponse('chat', { any: 1 }, 'alias/x'), { any: 1 });
});

test('Chat 请求转 Responses：system 入 instructions，工具与返回展平，token 字段改名', () => {
  const result = convertRequest('responses', {
    model: 'alias/x',
    messages: [
      { role: 'system', content: '规则一' },
      { role: 'developer', content: '规则二' },
      { role: 'user', content: '查天气' },
      { role: 'assistant', content: '', tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'weather', arguments: '{"city":"北京"}' } }] },
      { role: 'tool', tool_call_id: 'call_1', content: '晴' },
    ],
    tools: [{ type: 'function', function: { name: 'weather', description: '天气', parameters: { type: 'object' } } }],
    max_tokens: 100, temperature: 0.3, stream: true, vendor_extra: 'drop',
  }, 'real/model');
  assert.equal(result.model, 'real/model');
  assert.equal(result.instructions, '规则一\n规则二');
  assert.deepEqual(result.tools, [{ type: 'function', name: 'weather', description: '天气', parameters: { type: 'object' }, strict: false }]);
  assert.equal(result.max_output_tokens, 100);
  assert.equal(result.temperature, 0.3);
  assert.equal(result.stream, true);
  assert.equal('vendor_extra' in result, false);
  const input = result.input as Json[];
  assert.equal(input.length, 3);
  assert.deepEqual(input[0], { role: 'user', content: '查天气' });
  assert.equal((input[1] as any).type, 'function_call');
  assert.equal((input[1] as any).call_id, 'call_1');
  assert.equal((input[2] as any).type, 'function_call_output');
  assert.equal((input[2] as any).call_id, 'call_1');
});

test('Chat 多模态 content 数组映射为 Responses input_text/input_image，reasoning 转 effort', () => {
  const result = convertRequest('responses', {
    model: 'alias/x',
    messages: [{ role: 'user', content: [
      { type: 'text', text: '看图' },
      { type: 'image_url', image_url: { url: 'data:image/png;base64,AA==', detail: 'high' } },
    ] }],
    reasoning: { effort: 'xhigh' },
    thinking: { type: 'enabled', budget_tokens: 20000 },
    stream: true,
  }, 'real/model');
  const input = result.input as Json[];
  const content = input[0]!.content as Json[];
  assert.deepEqual(content[0], { type: 'input_text', text: '看图' });
  assert.deepEqual(content[1], { type: 'input_image', image_url: 'data:image/png;base64,AA==', detail: 'high' });
  assert.equal((result.reasoning as Json).effort, 'xhigh');
});

test('纯字符串 content 与无 effort 的 thinking 保持兼容', () => {
  const result = convertRequest('responses', {
    model: 'alias/x',
    messages: [{ role: 'user', content: '你好' }],
    thinking: { type: 'disabled' },
  }, 'real/model');
  const input = result.input as Json[];
  assert.equal(input[0]!.content, '你好');
  assert.equal('reasoning' in result, false);
});

test('多轮工具对话转换指令数组、工具结果、指定函数、结构化输出及显式推理参数', () => {
  const schema = { type: 'object', properties: { ok: { type: 'boolean' } } };
  const result = convertRequest('responses', {
    messages: [
      { role: 'system', content: [{ type: 'text', text: '系统规则' }] },
      { role: 'user', content: '查天气' },
      { role: 'assistant', content: [{ type: 'text', text: '我查一下' }], tool_calls: [{ id: 'call_a', type: 'function', function: { name: 'weather', arguments: '{}' } }] },
      { role: 'tool', tool_call_id: 'call_a', content: [{ type: 'text', text: '晴' }] },
    ],
    tools: [{ type: 'function', function: { name: 'weather', parameters: schema } }],
    tool_choice: { type: 'function', function: { name: 'weather' } },
    response_format: { type: 'json_schema', json_schema: { name: 'forecast', schema, strict: false } },
    reasoning_effort: 'none', parallel_tool_calls: false, store: false,
  }, 'real/model');
  assert.equal(result.instructions, '系统规则');
  assert.deepEqual(result.input, [
    { role: 'user', content: '查天气' },
    { role: 'assistant', content: '我查一下' },
    { type: 'function_call', call_id: 'call_a', name: 'weather', arguments: '{}' },
    { type: 'function_call_output', call_id: 'call_a', output: '晴' },
  ]);
  assert.deepEqual(result.tools, [{ type: 'function', name: 'weather', description: '', parameters: schema, strict: false }]);
  assert.deepEqual(result.tool_choice, { type: 'function', name: 'weather' });
  assert.deepEqual(result.text, { format: { type: 'json_schema', name: 'forecast', schema, strict: false } });
  assert.deepEqual(result.reasoning, { effort: 'none' });
  assert.equal(result.parallel_tool_calls, false);
  assert.equal(result.store, false);
});

type Json = Record<string, unknown>;

test('Responses 非流式响应转 Chat：文本与工具调用聚合，usage 改名，model 用 alias', () => {
  const result = convertResponse('responses', {
    id: 'resp_1', object: 'response', created_at: 1700000000, status: 'completed', model: 'real/model',
    output: [
      { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '你好' }, { type: 'output_text', text: '世界' }] },
      { type: 'function_call', call_id: 'call_9', name: 'weather', arguments: '{}' },
    ],
    usage: { input_tokens: 12, output_tokens: 5, total_tokens: 17 },
  }, 'alias/x') as Json;
  assert.equal(result.object, 'chat.completion');
  assert.equal(result.model, 'alias/x');
  assert.equal(result.id, 'resp_1');
  const choice = (result.choices as Json[])[0]!;
  assert.deepEqual(choice.finish_reason, 'tool_calls');
  const message = choice.message as Json;
  assert.equal(message.content, '你好世界');
  assert.deepEqual(message.tool_calls, [{ id: 'call_9', type: 'function', function: { name: 'weather', arguments: '{}' } }]);
  assert.deepEqual(result.usage, { prompt_tokens: 12, completion_tokens: 5, total_tokens: 17 });
});

test('Responses 流式 SSE 转 Chat chunk：文本增量与工具增量，末尾 DONE', async () => {
  const events = [
    { type: 'response.created', response: { id: 'resp_stream', created_at: 1700000001 } },
    { type: 'response.output_text.delta', delta: '你' },
    { type: 'response.output_text.delta', delta: '好' },
    { type: 'response.completed', response: { status: 'completed' } },
  ];
  const bytes = events.map(e => `data: ${JSON.stringify(e)}\n\n`).join('');
  const stream = new ReadableStream<Uint8Array>({
    start(c) { c.enqueue(new TextEncoder().encode(bytes)); c.close(); },
  });
  const out: string[] = [];
  for await (const chunk of stream.pipeThrough(responsesStreamToChat('alias/x'))) out.push(new TextDecoder().decode(chunk));
  const text = out.join('');
  const frames = text.split('\n\n').filter(Boolean).filter(line => !line.includes('[DONE]')).map(line => JSON.parse(line.replace(/^data: /, '')));
  assert.deepEqual(frames.map(f => f.model), ['alias/x', 'alias/x', 'alias/x', 'alias/x']);
  assert.equal(frames[0].choices[0].delta.role, 'assistant');
  assert.equal(frames[1].choices[0].delta.content, '你');
  assert.equal(frames[2].choices[0].delta.content, '好');
  assert.equal(frames[3].choices[0].finish_reason, 'stop');
  assert.ok(text.endsWith('data: [DONE]\n\n'));
});

test('流式转换跨 chunk 缓冲半行，不丢事件', async () => {
  const raw = `data: {"type":"response.output_text.delta","delta":"中"}\r\n\r\nevent: response.output_text.delta\r\ndata: {\r\ndata: "delta":"文"}\r\n\r\ndata: {"type":"response.completed"}\r\n\r\n`;
  const encoded = new TextEncoder().encode(raw);
  const split = Buffer.byteLength(raw.slice(0, raw.indexOf('中'))) + 1;
  const stream = new ReadableStream<Uint8Array>({
    start(c) { c.enqueue(encoded.subarray(0, split)); c.enqueue(encoded.subarray(split)); c.close(); },
  });
  const out: string[] = [];
  for await (const chunk of stream.pipeThrough(responsesStreamToChat('alias/x'))) out.push(new TextDecoder().decode(chunk));
  const text = out.join('');
  assert.ok(text.includes('"content":"中"'));
  assert.ok(text.includes('"content":"文"'));
  assert.ok(text.endsWith('data: [DONE]\n\n'));
});
