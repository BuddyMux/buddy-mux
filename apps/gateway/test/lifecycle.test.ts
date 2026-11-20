import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { RuntimeSnapshot } from '@buddymux/contracts';
import { createGatewayApp } from '../src/app.ts';

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}

function snapshot(endpoint: string): RuntimeSnapshot {
  return {
    version: 7, token: 'private-token',
    providers: [{ id: 'p', code: 'provider', name: 'Provider', endpoint, protocol: 'chat', enabled: true, credentialRef: null, headerNames: [], hasCredentials: false, credentials: { apiKey: '', headers: {} } }],
    routes: [{ id: 'r', providerId: 'p', modelCode: 'chat', upstreamModelId: 'chat', name: 'Chat', alias: 'provider/chat', enabled: true, capabilities: { contextWindow: null, maxOutputTokens: null, inputModalities: ['text'], outputModalities: ['text'], tools: false, reasoning: false, reasoningEfforts: [], canDisableReasoning: false } }],
  };
}

test('SSE 上游中途断开使下游报中断，不在已有字节后追加 JSON', { timeout: 5000 }, async t => {
  const finish = deferred();
  const server = createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    response.write('data: original\n\n');
    void finish.promise.then(() => response.destroy(new Error('private-key-secret')));
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(async () => { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); });
  const gateway = createGatewayApp({ snapshot: snapshot(`http://127.0.0.1:${(server.address() as AddressInfo).port}`) });
  const url = await gateway.app.listen({ host: '127.0.0.1', port: 0 });
  t.after(() => gateway.stop(25));
  const response = await fetch(`${url}/v1/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer private-token' }, body: '{"model":"provider/chat","stream":true}' });
  const reader = response.body!.getReader();
  const first = await reader.read();
  assert.equal(Buffer.from(first.value!).toString(), 'data: original\n\n');
  finish.resolve();
  await assert.rejects(reader.read());
});

test('上游收到头后在首字节前断开返回脱敏 502', { timeout: 5000 }, async t => {
  const server = createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    response.flushHeaders();
    setImmediate(() => response.destroy(new Error('private-upstream-secret')));
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(async () => { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); });
  const gateway = createGatewayApp({ snapshot: snapshot(`http://127.0.0.1:${(server.address() as AddressInfo).port}`) });
  const url = await gateway.app.listen({ host: '127.0.0.1', port: 0 });
  t.after(() => gateway.stop(25));
  const response = await fetch(`${url}/v1/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer private-token' }, body: '{"model":"provider/chat","stream":true}' });
  assert.equal(response.status, 502);
  const error = await response.json() as { error: { code: string } };
  assert.equal(error.error.code, 'UPSTREAM_UNAVAILABLE');
  assert.ok(!JSON.stringify(error).includes('private-upstream-secret'));
});

test('总请求截止时间覆盖已收到头但永不结束的流', { timeout: 5000 }, async t => {
  const closed = deferred();
  const server = createServer((_request, response) => {
    response.on('close', closed.resolve);
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    response.write('data: original\n\n');
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(async () => { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); });
  const gateway = createGatewayApp({ snapshot: snapshot(`http://127.0.0.1:${(server.address() as AddressInfo).port}`), headersTimeoutMs: 100, requestTimeoutMs: 250 });
  const url = await gateway.app.listen({ host: '127.0.0.1', port: 0 });
  t.after(() => gateway.stop(25));
  const response = await fetch(`${url}/v1/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer private-token' }, body: '{"model":"provider/chat","stream":true}' });
  await assert.rejects(response.text());
  await closed.promise;
});

test('上游只返回 SSE 头而无任何字节时，总截止时间返回 504 而不挂起或误报成功', { timeout: 5000 }, async t => {
  const server = createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    response.flushHeaders();
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(async () => { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); });
  const gateway = createGatewayApp({ snapshot: snapshot(`http://127.0.0.1:${(server.address() as AddressInfo).port}`), headersTimeoutMs: 100, requestTimeoutMs: 250 });
  const url = await gateway.app.listen({ host: '127.0.0.1', port: 0 });
  t.after(() => gateway.stop(25));
  const response = await fetch(`${url}/v1/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer private-token' }, body: '{"model":"provider/chat","stream":true}' });
  assert.equal(response.status, 504);
  assert.deepEqual(await response.json(), { error: { code: 'UPSTREAM_TIMEOUT', message: '上游请求超时' } });
});

test('父进程 IPC 断开后，子进程自行关闭端口并退出', { timeout: 10000 }, async t => {
  const child = fork(fileURLToPath(new URL('../src/index.ts', import.meta.url)), [], { cwd: fileURLToPath(new URL('../../../', import.meta.url)), execArgv: ['--import', 'tsx'], stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
  const exited = once(child, 'exit');
  t.after(async () => { if (child.exitCode === null && child.signalCode === null) { child.kill('SIGKILL'); await exited; } });
  const ready = once(child, 'message');
  child.send({ type: 'start', requestId: 'start-request', snapshot: { ...snapshot('http://127.0.0.1:1'), providers: [], routes: [] }, port: 0, host: '127.0.0.1' });
  const [message] = await ready as [{ type: string; requestId: string; port: number; version: number }];
  assert.equal(message.type, 'ready');
  assert.equal(message.requestId, 'start-request');
  assert.equal(message.version, 7);
  assert.equal((await fetch(`http://127.0.0.1:${message.port}/health`)).status, 200);
  child.disconnect();
  await exited;
  await assert.rejects(fetch(`http://127.0.0.1:${message.port}/health`));
});
