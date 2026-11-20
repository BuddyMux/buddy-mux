import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import type { RuntimeSnapshot } from '@buddymux/contracts';

const implementation = await import('../src/controller.ts');

function value(version = 1): RuntimeSnapshot {
  return { version, token: `local-secret-${version}`, providers: [], routes: [] };
}

function controller(options: { port: number; host?: string; startupTimeoutMs?: number; shutdownTimeoutMs?: number }) {
  assert.equal(typeof implementation?.GatewayController, 'function', '需要实现 GatewayController');
  return new implementation!.GatewayController(options);
}

test('fork start 等待真实监听 ready，apply 等待版本回执，stop 等待退出确认', { timeout: 10000 }, async t => {
  const gateway = controller({ port: 0 });
  t.after(() => gateway.stop());
  assert.deepEqual(gateway.status(), { state: 'stopped', version: null, port: 0, error: null });
  const cwd = process.cwd();
  try { process.chdir(tmpdir()); await gateway.start(value()); } finally { process.chdir(cwd); }
  const started = gateway.status();
  assert.equal(started.state, 'running');
  assert.equal(started.version, 1);
  assert.ok(started.port > 0);
  const url = `http://127.0.0.1:${started.port}`;
  assert.equal((await fetch(`${url}/v1/models`, { headers: { authorization: 'Bearer local-secret-1' } })).status, 200);
  await gateway.apply(value(2));
  assert.equal(gateway.status().version, 2);
  assert.equal((await fetch(`${url}/v1/models`, { headers: { authorization: 'Bearer local-secret-1' } })).status, 401);
  assert.equal((await fetch(`${url}/v1/models`, { headers: { authorization: 'Bearer local-secret-2' } })).status, 200);
  await gateway.stop();
  assert.equal(gateway.status().state, 'stopped');
  await assert.rejects(fetch(`${url}/health`));
});

test('排队 start/apply/stop 不会把发送 IPC 当完成或留下启动中的子进程', { timeout: 10000 }, async t => {
  const gateway = controller({ port: 0 });
  t.after(() => gateway.stop());
  const starting = gateway.start(value());
  const applying = gateway.apply(value(3));
  const stopping = gateway.stop();
  await Promise.all([starting, applying, stopping]);
  assert.equal(gateway.status().state, 'stopped');
  await assert.rejects(gateway.apply(value(4)), /网关/);
});

test('端口冲突拒绝 start 并记录脱敏错误，之后可以重试启动', { timeout: 10000 }, async t => {
  const occupied = createServer((_request, response) => response.end());
  occupied.listen(0, '127.0.0.1');
  await once(occupied, 'listening');
  const port = (occupied.address() as AddressInfo).port;
  t.after(() => new Promise<void>(resolve => occupied.close(() => resolve())));
  const gateway = controller({ port });
  t.after(() => gateway.stop());
  await assert.rejects(gateway.start(value()));
  assert.equal(gateway.status().state, 'error');
  assert.equal(gateway.status().version, null);
  assert.ok(!JSON.stringify(gateway.status()).includes('local-secret-1'));
  await new Promise<void>(resolve => occupied.close(() => resolve()));
  await gateway.start(value(2));
  assert.equal(gateway.status().state, 'running');
  assert.equal(gateway.status().version, 2);
});

test('启动超时拒绝 pending 并终止子进程，不滞留 starting 状态', { timeout: 10000 }, async t => {
  const gateway = controller({ port: 0, startupTimeoutMs: 1, shutdownTimeoutMs: 50 });
  t.after(() => gateway.stop());
  await assert.rejects(gateway.start(value()));
  assert.equal(gateway.status().state, 'error');
  assert.equal(gateway.status().version, null);
  await gateway.stop();
  assert.equal(gateway.status().state, 'stopped');
});

test('OS spawn 失败而只触发 error 不触发 exit 时，start 不会永久挂起', { timeout: 2000 }, async t => {
  class FailedChild extends EventEmitter {
    connected = true;
    pid = undefined;
    kill() { return false; }
    send(_message: unknown, callback: (error: Error | null) => void) { callback(null); }
  }
  const failed = new FailedChild();
  const original = childProcess.fork;
  t.mock.method(childProcess, 'fork', () => { setImmediate(() => failed.emit('error', new Error('private-path-secret'))); return failed; });
  syncBuiltinESMExports();
  t.after(() => { childProcess.fork = original; syncBuiltinESMExports(); });
  const gateway = controller({ port: 0, startupTimeoutMs: 100 });
  await assert.rejects(gateway.start(value()), /网关启动失败/);
  assert.equal(gateway.status().state, 'error');
  assert.ok(!JSON.stringify(gateway.status()).includes('private-path-secret'));
});

test('网关控制器拒绝非 127.0.0.1 监听地址', () => {
  assert.throws(() => controller({ port: 0, host: '0.0.0.0' }), /127\.0\.0\.1/);
});
