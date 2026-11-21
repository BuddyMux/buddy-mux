import test from 'node:test';
import assert from 'node:assert/strict';
import { Repository } from '@buddymux/core/repository';
import { MemoryCredentialStore } from '@buddymux/core/credentials';
const modules = await Promise.all([import('../src/app.ts').catch(() => ({})), import('../src/service.ts').catch(() => ({}))]) as any[];
async function setup(t: any, origin = 'http://127.0.0.1:4321') {
  assert.equal(typeof modules[0].createManagementApp, 'function', '管理 API 必须执行会话和跨站边界检查');
  const repo = new Repository(':memory:');
  const gateway = { status: () => ({ state: 'stopped', version: null, port: 4322, error: null }), start: async () => {}, apply: async () => {}, stop: async () => {} };
  const service = new modules[1].ManagementService(repo, new MemoryCredentialStore(), gateway, 'demo', '/tmp/unused-buddymux-test.json', 'gateway-secret', 'http://127.0.0.1:12345/v1');
  const app = await modules[0].createManagementApp({ service, origin, bootstrapToken: 'one-time-secret' });
  t.after(async () => { await app.close(); repo.close(); });
  const inject = (options: any) => app.inject({ ...options, headers: { host: new URL(origin).host, ...options.headers } });
  return { app, inject };
}
async function login(inject: any) {
  const response = await inject({ url: '/api/session?bootstrap=one-time-secret' });
  assert.equal(response.statusCode, 200);
  assert.match(response.headers['set-cookie'], /HttpOnly/i);
  assert.match(response.headers['set-cookie'], /SameSite=Strict/i);
  const cookie = response.headers['set-cookie'].split(';')[0];
  return { cookie, csrf: response.json().csrfToken };
}

test('bootstrap 一次消费，已有会话可重取 CSRF，未登录不可读取 state', async t => {
  const { inject } = await setup(t);
  assert.equal((await inject({ url: '/api/state' })).statusCode, 401);
  const { cookie, csrf } = await login(inject);
  assert.equal((await inject({ url: '/api/session?bootstrap=one-time-secret' })).statusCode, 401);
  assert.equal((await inject({ url: '/api/session', headers: { cookie } })).json().csrfToken, csrf);
  assert.equal((await inject({ url: '/api/state', headers: { cookie } })).statusCode, 200);
});

test('不同管理端口使用独立会话 Cookie，并行实例可同时登录', async t => {
  const stable = await setup(t, 'http://127.0.0.1:4321');
  const dev = await setup(t, 'http://127.0.0.1:4331');
  const stableLogin = await login(stable.inject);
  const devLogin = await login(dev.inject);
  assert.match(stableLogin.cookie, /^buddymux_session_4321=/);
  assert.match(devLogin.cookie, /^buddymux_session_4331=/);
  assert.equal((await stable.inject({ url: '/api/state', headers: { cookie: stableLogin.cookie } })).statusCode, 200);
  assert.equal((await dev.inject({ url: '/api/state', headers: { cookie: devLogin.cookie } })).statusCode, 200);
  assert.equal((await stable.inject({ url: '/api/state', headers: { cookie: devLogin.cookie } })).statusCode, 401);
});

test('本机网关凭据仅在登录后的显式请求中可见，不进入常规 state 回执', async t => {
  const { inject } = await setup(t);
  assert.equal((await inject({ url: '/api/gateway/token' })).statusCode, 401);
  const { cookie } = await login(inject);
  const revealed = await inject({ url: '/api/gateway/token', headers: { cookie } });
  assert.equal(revealed.statusCode, 200);
  assert.deepEqual(revealed.json(), { token: 'gateway-secret' });
  assert.ok(!(await inject({ url: '/api/state', headers: { cookie } })).body.includes('gateway-secret'));
  assert.equal((await inject({ url: '/api/gateway/token', headers: { host: 'localhost:4321', cookie } })).statusCode, 403);
  assert.equal((await inject({ url: '/api/gateway/token', headers: { cookie, 'sec-fetch-site': 'cross-site' } })).statusCode, 403);
});

test('精确 Host、Origin、Fetch Metadata 与 CSRF 防护覆盖读写', async t => {
  const { inject } = await setup(t);
  const { cookie, csrf } = await login(inject);
  for (const headers of [
    { host: 'localhost:4321', cookie },
    { origin: 'http://evil.test', cookie },
    { 'sec-fetch-site': 'cross-site', cookie },
  ]) assert.equal((await inject({ url: '/api/state', headers })).statusCode, 403);
  const payload = { code: 'A', name: '演示', endpoint: 'http://127.0.0.1:12345/v1', apiKey: 'upstream-secret', headers: { 'x-secret': 'header-secret' } };
  for (const headers of [{ cookie }, { cookie, 'x-csrf-token': 'wrong' }, { cookie, 'x-csrf-token': csrf, origin: 'http://evil.test' }]) {
    assert.equal((await inject({ method: 'POST', url: '/api/providers', headers, payload })).statusCode, 403);
  }
  const saved = await inject({ method: 'POST', url: '/api/providers', headers: { cookie, 'x-csrf-token': csrf, origin: 'http://127.0.0.1:4321' }, payload });
  assert.equal(saved.statusCode, 200);
  for (const value of ['upstream-secret', 'header-secret', 'credentialRef', 'gateway-secret']) assert.ok(!saved.body.includes(value));
  const local = await inject({ method: 'POST', url: '/api/routes', headers: { cookie, 'x-csrf-token': csrf }, payload: { providerId: saved.json().providers[0].id, modelCode: 'model', upstreamModelId: 'model', name: '模型' } });
  assert.equal(local.statusCode, 200);
});

test('验证错误和未知异常不附输入或 stack，全站禁止缓存与 referrer', async t => {
  const { inject } = await setup(t);
  const { cookie, csrf } = await login(inject);
  const invalid = await inject({ method: 'POST', url: '/api/providers', headers: { cookie, 'x-csrf-token': csrf }, payload: { code: 'bad/code', apiKey: 'do-not-echo-secret' } });
  assert.equal(invalid.statusCode, 400);
  assert.equal(invalid.json().error.code, 'INVALID_INPUT');
  assert.ok(!invalid.body.includes('do-not-echo-secret'));
  assert.ok(!invalid.body.includes('stack'));
  assert.equal(invalid.headers['cache-control'], 'no-store');
  assert.equal(invalid.headers['referrer-policy'], 'no-referrer');
  assert.equal((await inject({ url: '/api/not-a-route' })).statusCode, 401);
});
