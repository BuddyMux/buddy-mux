import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { test, type TestContext } from 'node:test';
import type { RuntimeSnapshot } from '@buddymux/contracts';

const implementation = await import('../src/app.ts');

function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

function snapshot(endpoint: string): RuntimeSnapshot {
  const capabilities = { contextWindow: null, maxOutputTokens: null, inputModalities: ['text'], outputModalities: ['text'], tools: false, reasoning: false, reasoningEfforts: [], canDisableReasoning: false };
  return {
    version: 1, token: 'gateway-secret',
    providers: ['one', 'two'].map(code => ({ id: code, code, name: code, endpoint: `${endpoint}/${code}/v1///`, protocol: 'chat' as const, enabled: true, credentialRef: `ref-${code}`, headerNames: ['x-provider'], hasCredentials: true, credentials: { apiKey: `key-${code}`, headers: { 'x-provider': code } } })),
    routes: ['one', 'two'].map(code => ({ id: code, providerId: code, modelCode: 'chat', upstreamModelId: 'family/shared', name: code, alias: `${code}/chat`, enabled: true, capabilities })),
  };
}

async function upstream(t: TestContext, handler: (request: IncomingMessage, response: ServerResponse) => void) {
  const server = createServer(handler);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); });
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

async function gateway(t: TestContext, value: RuntimeSnapshot, options = {}) {
  assert.equal(typeof implementation?.createGatewayApp, 'function', '需要实现 createGatewayApp');
  const result = implementation!.createGatewayApp({ snapshot: value, ...options });
  const url = await result.app.listen({ host: '127.0.0.1', port: 0 });
  t.after(() => result.stop(25));
  return { ...result, url };
}

function chat(url: string, body: Record<string, unknown>, headers: Record<string, string> = {}, signal?: AbortSignal) {
  return fetch(`${url}/v1/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer gateway-secret', ...headers }, body: JSON.stringify(body), signal });
}

async function jsonBody(request: IncomingMessage) {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(Buffer.from(chunk));
  return JSON.parse(Buffer.concat(chunks).toString());
}

test('完整 alias 区分相同上游模型，仅改写 model 并隔离请求和响应头', { timeout: 5000 }, async t => {
  const captured: Array<{ path?: string; body: unknown; headers: IncomingMessage['headers'] }> = [];
  const endpoint = await upstream(t, (request, response) => { void (async () => {
    captured.push({ path: request.url, body: await jsonBody(request), headers: request.headers });
    response.writeHead(200, { 'content-type': 'application/json', 'set-cookie': 'upstream-secret=yes', 'x-secret': 'never-copy' });
    response.end('{"choices":[{"message":{"tool_calls":[{"id":"call-1"}]}}],"vendor":true}');
  })(); });
  const { url } = await gateway(t, snapshot(endpoint));
  const extra = { messages: [{ role: 'user', content: [{ type: 'image_url', image_url: { url: 'data:image/png;base64,AA==' } }] }], tools: [{ type: 'function', function: { name: 'weather' } }], tool_choice: 'auto', stream_options: { include_usage: true }, thinking: { type: 'enabled', budget_tokens: 123 }, vendor_extra: { nested: true } };
  for (const alias of ['one/chat', 'two/chat']) {
    const response = await chat(url, { model: alias, ...extra }, { cookie: 'client-secret=yes', 'x-provider': 'client-value' });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { choices: [{ message: { tool_calls: [{ id: 'call-1' }] } }], vendor: true });
    assert.equal(response.headers.get('set-cookie'), null);
    assert.equal(response.headers.get('x-secret'), null);
  }
  assert.deepEqual(captured.map(value => value.path), ['/one/v1/chat/completions', '/two/v1/chat/completions']);
  assert.deepEqual(captured.map(value => value.body), [{ model: 'family/shared', ...extra }, { model: 'family/shared', ...extra }]);
  assert.deepEqual(captured.map(value => value.headers.authorization), ['Bearer key-one', 'Bearer key-two']);
  assert.deepEqual(captured.map(value => value.headers['x-provider']), ['one', 'two']);
  assert.ok(captured.every(value => value.headers.cookie === undefined));
});

test('Bearer、精确 Host 与同源边界同时保护推理和模型列表，健康接口不泄密', { timeout: 5000 }, async t => {
  const endpoint = await upstream(t, (_request, response) => response.end());
  const value = snapshot(endpoint);
  const { url, app } = await gateway(t, value);
  for (const path of ['/v1/models', '/v1/chat/completions']) {
    const response = await fetch(`${url}${path}`, { method: path.endsWith('completions') ? 'POST' : 'GET', headers: { 'content-type': 'application/json' }, ...(path.endsWith('completions') ? { body: '{"model":"one/chat"}' } : {}) });
    assert.equal(response.status, 401);
  }
  for (const headers of [{ host: 'evil.example' }, { host: '127.0.0.1:1' }, { host: 'localhost' }, { origin: 'https://evil.example' }, { 'sec-fetch-site': 'cross-site' }]) {
    const response = await app.inject({ method: 'POST', url: '/v1/chat/completions', headers: { host: new URL(url).host, authorization: 'Bearer gateway-secret', ...headers }, payload: { model: 'one/chat' } });
    assert.equal(response.statusCode, 403, JSON.stringify(headers));
  }
  const models = await fetch(`${url}/v1/models`, { headers: { authorization: 'Bearer gateway-secret', origin: url } });
  assert.equal(models.status, 200);
  assert.deepEqual((await models.json() as { data: Array<{ id: string }> }).data.map(model => model.id), ['one/chat', 'two/chat']);
  const health = await fetch(`${url}/health`);
  assert.equal(health.status, 200);
  const text = await health.text();
  for (const secret of ['gateway-secret', 'key-one', 'one/chat', endpoint]) assert.ok(!text.includes(secret));
});

test('未知或禁用路由拒绝，模型列表排除禁用 Provider', { timeout: 5000 }, async t => {
  let calls = 0;
  const endpoint = await upstream(t, (_request, response) => { calls++; response.end(); });
  const value = snapshot(endpoint);
  value.routes[0]!.enabled = false;
  value.providers[1]!.enabled = false;
  const { url } = await gateway(t, value);
  for (const [model, status] of [['one/chat', 503], ['two/chat', 503], ['chat', 404], ['one/chat/extra', 404]] as const) {
    const response = await chat(url, { model });
    assert.equal(response.status, status);
    await response.text();
  }
  const models = await fetch(`${url}/v1/models`, { headers: { authorization: 'Bearer gateway-secret' } });
  assert.deepEqual((await models.json() as { data: unknown[] }).data, []);
  assert.equal(calls, 0);
});

test('SSE 字节含多字节内容及 DONE 原样到达，不转发额外上游头', { timeout: 5000 }, async t => {
  const firstRead = deferred();
  const finish = deferred();
  const bytes = Buffer.from(': keepalive\r\ndata: {"delta":"中文","vendor":1}\r\n\r\ndata: [DONE]\n\n');
  const endpoint = await upstream(t, (_request, response) => {
    response.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache', 'set-cookie': 'secret=yes' });
    response.write(bytes.subarray(0, 35));
    void finish.promise.then(() => response.end(bytes.subarray(35)));
  });
  const { url } = await gateway(t, snapshot(endpoint));
  const response = await chat(url, { model: 'one/chat', stream: true });
  assert.match(response.headers.get('content-type')!, /^text\/event-stream/);
  assert.equal(response.headers.get('set-cookie'), null);
  const reader = response.body!.getReader();
  const chunks: Uint8Array[] = [];
  const first = await reader.read();
  assert.equal(first.done, false);
  chunks.push(first.value!);
  firstRead.resolve();
  await firstRead.promise;
  finish.resolve();
  for (;;) { const chunk = await reader.read(); if (chunk.done) break; chunks.push(chunk.value); }
  assert.deepEqual(Buffer.concat(chunks), bytes);
});

test('下游取消会关闭上游流，不等待完整 SSE', { timeout: 5000 }, async t => {
  const closed = deferred();
  const endpoint = await upstream(t, (_request, response) => {
    response.on('close', () => closed.resolve());
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    response.write('data: {"partial":true}\n\n');
  });
  const { url } = await gateway(t, snapshot(endpoint));
  const abort = new AbortController();
  const response = await chat(url, { model: 'one/chat', stream: true }, {}, abort.signal);
  const reader = response.body!.getReader();
  assert.equal((await reader.read()).done, false);
  abort.abort();
  await closed.promise;
});

test('上游失败和跳转仅返回脱敏错误，禁止自动重试或跟随跳转', { timeout: 5000 }, async t => {
  let calls = 0;
  const endpoint = await upstream(t, (request, response) => {
    calls++;
    if (request.url!.startsWith('/one/')) { response.writeHead(429, { 'content-type': 'application/json' }); response.end('{"secret":"key-one gateway-secret prompt private"}'); }
    else { response.writeHead(307, { location: '/leak', 'set-cookie': 'secret=yes' }); response.end('secret redirect'); }
  });
  const { url } = await gateway(t, snapshot(endpoint));
  for (const [model, expected] of [['one/chat', 429], ['two/chat', 502]] as const) {
    const response = await chat(url, { model });
    assert.equal(response.status, expected);
    const body = await response.json() as { error: { code: string; message: string } };
    assert.equal(typeof body.error.code, 'string');
    assert.equal(typeof body.error.message, 'string');
    assert.ok(!JSON.stringify(body).match(/key-one|gateway-secret|prompt private|secret redirect/));
  }
  assert.equal(calls, 2);
});

test('响应头超时会 abort 上游并返回稳定 504', { timeout: 5000 }, async t => {
  const closed = deferred();
  const endpoint = await upstream(t, (_request, response) => { response.on('close', () => closed.resolve()); });
  const { url } = await gateway(t, snapshot(endpoint), { headersTimeoutMs: 30, requestTimeoutMs: 1000 });
  const response = await chat(url, { model: 'one/chat' });
  assert.equal(response.status, 504);
  assert.equal((await response.json() as { error: { code: string } }).error.code, 'UPSTREAM_TIMEOUT');
  await closed.promise;
});

test('apply 原子换快照，已经开始的请求仍使用旧版本凭据与路由', { timeout: 5000 }, async t => {
  const entered = deferred();
  const finish = deferred();
  const endpoint = await upstream(t, (request, response) => { void (async () => {
    const body = await jsonBody(request);
    if (body.model === 'family/shared') { entered.resolve(); await finish.promise; }
    response.setHeader('content-type', 'application/json');
    response.end(JSON.stringify({ model: body.model, auth: request.headers.authorization }));
  })(); });
  const original = snapshot(endpoint);
  const { url, apply } = await gateway(t, original);
  const old = chat(url, { model: 'one/chat' });
  await entered.promise;
  const next = structuredClone(original);
  next.version = 2; next.token = 'new-token'; next.routes[0]!.upstreamModelId = 'next-model'; next.providers[0]!.credentials.apiKey = 'next-key';
  await apply(next);
  const stale = await chat(url, { model: 'one/chat' });
  assert.equal(stale.status, 401); await stale.text();
  const latest = await chat(url, { model: 'one/chat' }, { authorization: 'Bearer new-token' });
  assert.deepEqual(await latest.json(), { model: 'next-model', auth: 'Bearer next-key' });
  finish.resolve();
  assert.deepEqual(await (await old).json(), { model: 'family/shared', auth: 'Bearer key-one' });
});

test('stop 允许在途流排空并拒绝新请求', { timeout: 5000 }, async t => {
  const finish = deferred();
  const endpoint = await upstream(t, (_request, response) => {
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    response.write('data: first\n\n');
    void finish.promise.then(() => response.end('data: [DONE]\n\n'));
  });
  const { url, app, stop } = await gateway(t, snapshot(endpoint));
  const response = await chat(url, { model: 'one/chat', stream: true });
  const stopping = stop(1000);
  const rejected = await app.inject({ method: 'GET', url: '/health', headers: { host: new URL(url).host } });
  assert.equal(rejected.statusCode, 503);
  finish.resolve();
  assert.equal(await response.text(), 'data: first\n\ndata: [DONE]\n\n');
  await stopping;
});

test('stop 截止时间会 abort 永不结束的上游，并结束下游连接', { timeout: 5000 }, async t => {
  const closed = deferred();
  const endpoint = await upstream(t, (_request, response) => {
    response.on('close', () => closed.resolve());
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    response.write('data: first\n\n');
  });
  const { url, stop } = await gateway(t, snapshot(endpoint));
  const response = await chat(url, { model: 'one/chat', stream: true });
  const body = response.text().then(() => false, () => true);
  await stop(30);
  await closed.promise;
  assert.equal(await body, true);
});

test('responses 协议：下游 Chat 请求转成 Responses 上游，非流式响应转回 Chat', { timeout: 5000 }, async t => {
  const captured: Json[] = [];
  let upstreamPath = '';
  const endpoint = await upstream(t, (request, response) => { void (async () => {
    upstreamPath = request.url ?? '';
    captured.push(await jsonBody(request) as Json);
    response.setHeader('content-type', 'application/json');
    response.end(JSON.stringify({
      id: 'resp_1', object: 'response', created_at: 1700000000, status: 'completed', model: 'family/shared',
      output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '来自 Responses 上游' }] }],
      usage: { input_tokens: 3, output_tokens: 2, total_tokens: 5 },
    }));
  })(); });
  const value = snapshot(endpoint);
  (value.providers[0] as any).protocol = 'responses';
  const { url } = await gateway(t, value);
  const response = await chat(url, { model: 'one/chat', messages: [{ role: 'system', content: '规则' }, { role: 'user', content: '你好' }], max_tokens: 50 });
  assert.equal(response.status, 200);
  const body = await response.json() as Json;
  assert.equal(body.model, 'one/chat');
  const choice = (body.choices as Json[])[0] as Json;
  assert.equal((choice.message as Json).content, '来自 Responses 上游');
  assert.deepEqual(body.usage, { prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 });
  assert.equal(upstreamPath, '/one/v1/responses');
  assert.equal((captured[0] as Json).model, 'family/shared');
  assert.equal((captured[0] as Json).instructions, '规则');
  assert.equal((captured[0] as Json).max_output_tokens, 50);
  assert.equal('messages' in captured[0]!, false);
});

test('responses 协议流式：上游 Responses SSE 转成 Chat chunk 流', { timeout: 5000 }, async t => {
  let upstreamPath = '';
  const endpoint = await upstream(t, (request, response) => {
    upstreamPath = request.url ?? '';
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    response.write(`data: ${JSON.stringify({ type: 'response.output_text.delta', delta: '你' })}\n\n`);
    response.write(`data: ${JSON.stringify({ type: 'response.output_text.delta', delta: '好' })}\n\n`);
    response.write(`data: ${JSON.stringify({ type: 'response.completed', response: { status: 'completed' } })}\n\n`);
    response.end();
  });
  const value = snapshot(endpoint);
  (value.providers[0] as any).protocol = 'responses';
  const { url } = await gateway(t, value);
  const response = await chat(url, { model: 'one/chat', stream: true, messages: [{ role: 'user', content: 'hi' }] });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type')!, /^text\/event-stream/);
  const text = await response.text();
  assert.ok(text.includes('"content":"你"'));
  assert.ok(text.includes('"content":"好"'));
  assert.ok(text.endsWith('data: [DONE]\n\n'));
  assert.equal(upstreamPath, '/one/v1/responses');
});

type Json = Record<string, unknown>;
