import test from 'node:test';
import assert from 'node:assert/strict';
import { Repository } from '@buddymux/core/repository';
import { MemoryCredentialStore } from '@buddymux/core/credentials';
import { AppError } from '@buddymux/core/errors';
const modules = await Promise.all([import('../src/app.ts').catch(() => ({})), import('../src/service.ts').catch(() => ({}))]) as any[];
async function setup(t: any, origin = 'http://127.0.0.1:12321') {
  assert.equal(typeof modules[0].createManagementApp, 'function', '管理 API 必须执行会话和跨站边界检查');
  const repo = new Repository(':memory:');
  const gateway = { status: () => ({ state: 'stopped', version: null, port: 12322, error: null }), start: async () => {}, apply: async () => {}, stop: async () => {} };
  const service = new modules[1].ManagementService(repo, new MemoryCredentialStore(), gateway, 'demo', '/tmp/unused-buddymux-test.json', 'gateway-secret', 'http://127.0.0.1:12345/v1');
  const app = await modules[0].createManagementApp({ service, origin, bootstrapToken: 'one-time-secret' });
  t.after(async () => { await app.close(); repo.close(); });
  const inject = (options: any) => app.inject({ ...options, headers: { host: new URL(origin).host, ...options.headers } });
  return { app, inject, service };
}
async function login(inject: any) {
  const response = await inject({ url: '/api/session?bootstrap=one-time-secret' });
  assert.equal(response.statusCode, 200);
  assert.match(response.headers['set-cookie'], /HttpOnly/i);
  assert.match(response.headers['set-cookie'], /SameSite=Strict/i);
  const cookie = response.headers['set-cookie'].split(';')[0];
  return { cookie, csrf: response.json().csrfToken };
}

test('工具接入接口沿用会话及CSRF；旧同步HTTP入口不能绕过预览确认', async t => {
  const { inject } = await setup(t);
  assert.equal((await inject({ url: '/api/targets/presets' })).statusCode, 401);
  const { cookie, csrf } = await login(inject);
  assert.equal((await inject({ url: '/api/targets/presets', headers: { cookie } })).statusCode, 200);
  assert.equal((await inject({ method: 'POST', url: '/api/targets', headers: { cookie }, payload: {} })).statusCode, 403);
  assert.equal((await inject({ method: 'POST', url: '/api/workbuddy/sync', headers: { cookie, 'x-csrf-token': csrf } })).json().error.code, 'PREVIEW_EXPIRED');
  const removed = await inject({ method: 'DELETE', url: '/api/targets/workbuddy-default', headers: { cookie, 'x-csrf-token': csrf } });
  assert.equal(removed.statusCode, 200);
  assert.deepEqual(removed.json().targets, []);
  assert.equal(removed.headers['cache-control'], 'no-store');
});

test('工具预览HTTP错误返回可定位的归属冲突详情且仍禁止缓存', async t => {
  const { inject, service } = await setup(t);
  const { cookie, csrf } = await login(inject);
  const details = { kind: 'model_ownership_conflict', scope: 'duplicate_id', conflicts: [
    { id: 'A/model', reason: 'missing_owner' }, { id: 'B/model', reason: 'different_owner' },
  ] } as const;
  service.previewTarget = async () => { throw new AppError('CONFIG_CONFLICT', '目标模型归属冲突', 409, { ...details, conflicts: [...details.conflicts] }); };
  const response = await inject({ method: 'POST', url: '/api/targets/workbuddy-default/preview', headers: { cookie, 'x-csrf-token': csrf }, payload: {} });
  assert.equal(response.statusCode, 409);
  assert.deepEqual(response.json().error.details, details);
  assert.equal(response.headers['cache-control'], 'no-store');
  assert.doesNotMatch(response.body, /gateway-secret|buddyMuxOwner|stack/);
});

test('bootstrap 在服务存活期内可重复交换（壳适配），已有会话可重取 CSRF，未登录不可读取 state', async t => {
  const { inject } = await setup(t);
  assert.equal((await inject({ url: '/api/state' })).statusCode, 401);
  const { cookie, csrf } = await login(inject);
  // 桌面壳重开管理台时重放同一链接：已有会话则幂等返回，会话失效则重建（ADR-010）。
  const replay = await inject({ url: '/api/session?bootstrap=one-time-secret' });
  assert.equal(replay.statusCode, 200);
  assert.ok(replay.headers['set-cookie']);
  assert.equal((await inject({ url: '/api/session', headers: { cookie } })).json().csrfToken, csrf);
  assert.equal((await inject({ url: '/api/state', headers: { cookie } })).statusCode, 200);
});

test('不同管理端口使用独立会话 Cookie，并行实例可同时登录', async t => {
  const stable = await setup(t, 'http://127.0.0.1:12321');
  const dev = await setup(t, 'http://127.0.0.1:4331');
  const stableLogin = await login(stable.inject);
  const devLogin = await login(dev.inject);
  assert.match(stableLogin.cookie, /^buddymux_session_12321=/);
  assert.match(devLogin.cookie, /^buddymux_session_4331=/);
  const cookie = `${stableLogin.cookie}; ${devLogin.cookie}`;
  assert.equal((await stable.inject({ url: '/api/state', headers: { cookie } })).statusCode, 200);
  assert.equal((await dev.inject({ url: '/api/state', headers: { cookie } })).statusCode, 200);
  assert.equal((await stable.inject({ url: '/api/state', headers: { cookie: devLogin.cookie } })).statusCode, 401);
  assert.equal((await dev.inject({ url: '/api/state', headers: { cookie: stableLogin.cookie } })).statusCode, 401);
});

test('本机网关凭据仅在登录后的显式请求中可见，不进入常规 state 回执', async t => {
  const { inject } = await setup(t);
  assert.equal((await inject({ url: '/api/gateway/token' })).statusCode, 401);
  const { cookie } = await login(inject);
  const revealed = await inject({ url: '/api/gateway/token', headers: { cookie } });
  assert.equal(revealed.statusCode, 200);
  assert.deepEqual(revealed.json(), { token: 'gateway-secret' });
  assert.ok(!(await inject({ url: '/api/state', headers: { cookie } })).body.includes('gateway-secret'));
  assert.equal((await inject({ url: '/api/gateway/token', headers: { host: 'localhost:12321', cookie } })).statusCode, 403);
  assert.equal((await inject({ url: '/api/gateway/token', headers: { cookie, 'sec-fetch-site': 'cross-site' } })).statusCode, 403);
});

test('Provider 编辑接口回填真实 Key，仅登录同源可读，不泄漏头值或进入 state', async t => {
  const { inject } = await setup(t);
  assert.equal((await inject({ url: '/api/providers/unknown/api-key' })).statusCode, 401);
  const { cookie, csrf } = await login(inject);
  const create = async (code: string, credentials: object) => {
    const response = await inject({ method: 'POST', url: '/api/providers', headers: { cookie, 'x-csrf-token': csrf }, payload: { code, name: code, endpoint: 'http://127.0.0.1:12345/v1', ...credentials } });
    assert.equal(response.statusCode, 200);
    return response.json().providers.find((item: { code: string }) => item.code === code).id;
  };
  const withKey = await create('key', { apiKey: 'private-key-fixture', headers: { 'x-secret': 'private-header-fixture' } });
  const headersOnly = await create('headers', { headers: { 'x-secret': 'private-header-fixture' } });
  const anonymous = await create('anonymous', {});
  for (const [id, apiKey] of [[withKey, 'private-key-fixture'], [headersOnly, ''], [anonymous, '']] as const) {
    const response = await inject({ url: `/api/providers/${id}/api-key`, headers: { cookie } });
    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.json(), { apiKey });
    assert.equal(response.headers['cache-control'], 'no-store');
    assert.doesNotMatch(response.body, /private-header-fixture|credentialRef/);
  }
  assert.doesNotMatch((await inject({ url: '/api/state', headers: { cookie } })).body, /private-key-fixture|private-header-fixture/);
  assert.doesNotMatch((await inject({ method: 'POST', url: '/api/export', headers: { cookie, 'x-csrf-token': csrf } })).body, /private-key-fixture|private-header-fixture/);
  const renamed = await inject({ method: 'PUT', url: `/api/providers/${withKey}`, headers: { cookie, 'x-csrf-token': csrf }, payload: { name: '名称修改' } });
  assert.equal(renamed.statusCode, 200);
  assert.deepEqual((await inject({ url: `/api/providers/${withKey}/api-key`, headers: { cookie } })).json(), { apiKey: 'private-key-fixture' });
  const update = (apiKey: string) => inject({ method: 'PUT', url: `/api/providers/${withKey}`, headers: { cookie, 'x-csrf-token': csrf }, payload: { apiKey } });
  assert.equal((await update('new-key-fixture')).statusCode, 200);
  for (const apiKey of ['bad key', 'bad\nkey', 'bad\0key', 'x'.repeat(16385)]) assert.equal((await update(apiKey)).statusCode, 400);
  assert.deepEqual((await inject({ url: `/api/providers/${withKey}/api-key`, headers: { cookie } })).json(), { apiKey: 'new-key-fixture' });
  assert.equal((await update('')).statusCode, 200);
  assert.deepEqual((await inject({ url: `/api/providers/${withKey}/api-key`, headers: { cookie } })).json(), { apiKey: '' });
  assert.equal((await inject({ url: '/api/providers/unknown/api-key', headers: { cookie } })).statusCode, 404);
  assert.equal((await inject({ url: `/api/providers/${withKey}/api-key`, headers: { cookie, 'sec-fetch-site': 'cross-site' } })).statusCode, 403);
});

test('精确 Host、Origin、Fetch Metadata 与 CSRF 防护覆盖读写', async t => {
  const { inject } = await setup(t);
  const { cookie, csrf } = await login(inject);
  for (const headers of [
    { host: 'localhost:12321', cookie },
    { origin: 'http://evil.test', cookie },
    { 'sec-fetch-site': 'cross-site', cookie },
  ]) assert.equal((await inject({ url: '/api/state', headers })).statusCode, 403);
  const payload = { code: 'A', name: '演示', endpoint: 'http://127.0.0.1:12345/v1', apiKey: 'upstream-secret', headers: { 'x-secret': 'header-secret' } };
  for (const headers of [{ cookie }, { cookie, 'x-csrf-token': 'wrong' }, { cookie, 'x-csrf-token': csrf, origin: 'http://evil.test' }]) {
    assert.equal((await inject({ method: 'POST', url: '/api/providers', headers, payload })).statusCode, 403);
  }
  const saved = await inject({ method: 'POST', url: '/api/providers', headers: { cookie, 'x-csrf-token': csrf, origin: 'http://127.0.0.1:12321' }, payload });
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
