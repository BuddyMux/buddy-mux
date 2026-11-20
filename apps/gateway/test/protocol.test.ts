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
  assert.deepEqual(result.tools, [{ type: 'function', name: 'weather', description: '天气', parameters: { type: 'object' } }]);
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
  const raw = `data: {"type":"response.output_text.delta","delta":"中"}\r\ndata: {"type":"response.output_text.delta","delta":"文"}\r\n`;
  const encoded = new TextEncoder().encode(raw);
  const stream = new ReadableStream<Uint8Array>({
    start(c) { c.enqueue(encoded.subarray(0, 20)); c.enqueue(encoded.subarray(20)); c.close(); },
  });
  const out: string[] = [];
  for await (const chunk of stream.pipeThrough(responsesStreamToChat('alias/x'))) out.push(new TextDecoder().decode(chunk));
  const text = out.join('');
  assert.ok(text.includes('"content":"中"'));
  assert.ok(text.includes('"content":"文"'));
  assert.ok(text.endsWith('data: [DONE]\n\n'));
});
