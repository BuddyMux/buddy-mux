import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Repository } from '@buddymux/core/repository';
import { MemoryCredentialStore } from '@buddymux/core/credentials';
import { ManagementService } from '../src/service.ts';
import { createManagementApp } from '../src/app.ts';

test('生产静态页面无需会话但仍检查 Host，API 不因静态通配路由绕过认证', async t => {
  const root = await mkdtemp(join(tmpdir(), 'buddymux-static-'));
  await writeFile(join(root, 'index.html'), '<main>隔离页面</main>');
  const repo = new Repository(':memory:');
  const gateway = { status: () => ({ state: 'stopped', version: null, port: 12322, error: null }), start: async () => {}, apply: async () => {}, stop: async () => {} };
  const service = new ManagementService(repo, new MemoryCredentialStore(), gateway, 'demo', join(root, 'unused.json'), 'local-token', 'http://127.0.0.1:12345/v1');
  const app = await createManagementApp({ service, origin: 'http://127.0.0.1:12321', bootstrapToken: 'test-bootstrap', webRoot: root });
  t.after(async () => { await app.close(); repo.close(); await rm(root, { recursive: true, force: true }); });
  const page = await app.inject({ url: '/', headers: { host: '127.0.0.1:12321' } });
  assert.equal(page.statusCode, 200);
  assert.ok(page.body.includes('隔离页面'));
  assert.equal(page.headers['cache-control'], 'no-store');
  assert.equal(page.headers['referrer-policy'], 'no-referrer');
  assert.equal((await app.inject({ url: '/', headers: { host: 'evil.test' } })).statusCode, 403);
  assert.equal((await app.inject({ url: '/api/state', headers: { host: '127.0.0.1:12321' } })).statusCode, 401);
});

test('缺少生产 dist 明确拒绝，不构建或静默转开发服务器', async t => {
  const root = await mkdtemp(join(tmpdir(), 'buddymux-no-dist-'));
  const repo = new Repository(':memory:');
  const gateway = { status: () => ({ state: 'stopped', version: null, port: 12322, error: null }), start: async () => {}, apply: async () => {}, stop: async () => {} };
  const service = new ManagementService(repo, new MemoryCredentialStore(), gateway, 'demo', join(root, 'unused.json'), 'local-token', 'http://127.0.0.1:12345/v1');
  t.after(async () => { repo.close(); await rm(root, { recursive: true, force: true }); });
  await assert.rejects(createManagementApp({ service, origin: 'http://127.0.0.1:12321', bootstrapToken: 'test-bootstrap', webRoot: root }), { code: 'WEB_DIST_MISSING' });
});
