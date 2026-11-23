import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createServer } from 'node:net';
import { request } from 'node:http';
import { Repository } from '@buddymux/core/repository';
import { MemoryCredentialStore } from '@buddymux/core/credentials';
import { ManagementService } from '../src/service.ts';
import { createManagementApp } from '../src/app.ts';

async function unusedPort() {
  const server = createServer();
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as any).port;
  await new Promise<void>(resolve => server.close(() => resolve()));
  return port;
}

test('同源 Vite middleware 页面和模块通过管理 HTTP 提供，关闭无需浏览器退出', async t => {
  const root = await mkdtemp(join(tmpdir(), 'buddymux-vite-'));
  await writeFile(join(root, 'vite.config.ts'), 'export default { optimizeDeps: { noDiscovery: true } };');
  await writeFile(join(root, 'index.html'), '<main>隔离开发页面</main><script type="module" src="/demo.js"></script>');
  await writeFile(join(root, 'demo.js'), 'document.documentElement.dataset.demo = "ready";');
  const repo = new Repository(':memory:');
  const gateway = { status: () => ({ state: 'stopped', version: null, port: 12322, error: null }), start: async () => {}, apply: async () => {}, stop: async () => {} };
  const service = new ManagementService(repo, new MemoryCredentialStore(), gateway, 'demo', join(root, 'unused.json'), 'local-token', 'http://127.0.0.1:12345/v1');
  const port = await unusedPort();
  const origin = `http://127.0.0.1:${port}`;
  const app = await createManagementApp({ service, origin, bootstrapToken: 'test-bootstrap', webRoot: root, development: true });
  t.after(async () => { await app.close(); repo.close(); await rm(root, { recursive: true, force: true }); });
  await app.listen({ port, host: '127.0.0.1' });
  const page = await fetch(`${origin}/?bootstrap=test-bootstrap`);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /隔离开发页面/);
  assert.equal(page.headers.get('cache-control'), 'no-store');
  assert.equal(page.headers.get('referrer-policy'), 'no-referrer');
  assert.equal((await fetch(`${origin}/demo.js`)).status, 200);
  assert.equal((await fetch(`${origin}/api/state`)).status, 401);
  const wrongHost = await new Promise<number | undefined>((resolve, reject) => {
    const req = request(`${origin}/demo.js`, { headers: { host: 'evil.test' } }, response => { response.resume(); response.once('end', () => resolve(response.statusCode)); });
    req.once('error', reject); req.end();
  });
  assert.equal(wrongHost, 403);
  const upgradeStatus = await new Promise<number | undefined>((resolve, reject) => {
    const req = request(`${origin}/`, { headers: { host: 'evil.test', connection: 'Upgrade', upgrade: 'websocket', 'sec-websocket-version': '13', 'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==', 'sec-websocket-protocol': 'vite-ping' } });
    req.once('upgrade', (response, socket) => { socket.destroy(); resolve(response.statusCode); });
    req.once('response', response => { response.resume(); response.once('end', () => resolve(response.statusCode)); });
    req.once('error', reject); req.end();
  });
  assert.equal(upgradeStatus, 403);
  assert.equal((await fetch(`${origin}/api/state`, { headers: { 'sec-fetch-site': 'cross-site' } })).status, 403);
  const hmrSocket = await new Promise<import('node:stream').Duplex>((resolve, reject) => {
    const req = request(`${origin}/`, { headers: { connection: 'Upgrade', upgrade: 'websocket', 'sec-websocket-version': '13', 'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==', 'sec-websocket-protocol': 'vite-hmr' } });
    req.once('upgrade', (_response, socket) => { socket.on('error', () => {}); resolve(socket); });
    req.once('response', response => { response.resume(); reject(new Error('同源 HMR 升级失败')); });
    req.once('error', reject); req.end();
  });
  t.after(() => hmrSocket.destroy());
  let timer: ReturnType<typeof setTimeout> | undefined;
  const closing = app.close();
  const closedWithBrowserOpen = await Promise.race([closing.then(() => true), new Promise<boolean>(resolve => { timer = setTimeout(() => resolve(false), 1500); })]);
  clearTimeout(timer); hmrSocket.destroy(); await closing;
  assert.equal(closedWithBrowserOpen, true, 'Vite 必须在 HTTP close 之前关闭 HMR 连接');
  await assert.rejects(fetch(`${origin}/`));
});
