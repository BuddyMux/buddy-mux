import test from 'node:test';
import assert from 'node:assert/strict';
import { ApiClient } from '../src/api.ts';

const state = { mode: 'demo', providers: [], routes: [], versions: { saved: 2, applied: null, synced: null }, gateway: { state: 'stopped', version: null, port: 3210, error: null }, workbuddy: { path: '/tmp/buddymux/config.json', lastBackup: null, lastError: null, clientRefresh: 'unverified' }, lastError: null };

test('所有定义及运行写入都协调开始、真实回执、结束，发现和导出不参与变更', async () => {
  const events: string[] = [];
  let release: (() => void) | undefined;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const client = new ApiClient(async (url) => {
    if (String(url) === '/api/session') return new Response(JSON.stringify({ csrfToken: 'csrf' }));
    if (String(url) === '/api/routes') await gate;
    return new Response(JSON.stringify(state));
  });
  await client.session('http://127.0.0.1/', () => {});
  const stop = client.observeMutations({ start: () => events.push('start'), commit: value => events.push(`commit:${value.versions.saved}`), finish: () => events.push('finish') });
  const saving = client.post('/api/routes', {});
  assert.deepEqual(events, ['start']);
  release?.();
  await saving;
  assert.deepEqual(events, ['start', 'commit:2', 'finish']);
  for (const [path, method] of [['/api/providers', 'POST'], ['/api/providers/p1', 'PUT'], ['/api/routes/r1', 'DELETE'], ['/api/gateway/start', 'POST'], ['/api/workbuddy/sync', 'POST'], ['/api/targets', 'POST'], ['/api/targets/t1', 'PUT'], ['/api/targets/t1', 'DELETE'], ['/api/targets/t1/commit', 'POST'], ['/api/import', 'POST']] as const) {
    events.length = 0;
    await client.request(path, { method });
    assert.deepEqual(events, ['start', 'commit:2', 'finish']);
  }
  events.length = 0;
  await client.post('/api/providers/p1/discover');
  await client.post('/api/export');
  await client.post('/api/targets/detect', { tool: 'codebuddy-cn' });
  await client.post('/api/targets/t1/preview');
  await client.request('/api/targets/presets');
  await client.request('/api/state');
  assert.deepEqual(events, []);
  stop();
});

test('并发写在客户端串行发送并按回执顺序提交，不交叉回退状态', async () => {
  const versions: number[] = [];
  const started: string[] = [];
  let release: (() => void) | undefined;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const client = new ApiClient(async url => {
    const path = String(url);
    if (path === '/api/session') return new Response(JSON.stringify({ csrfToken: 'csrf' }));
    started.push(path);
    if (path === '/api/gateway/start') await gate;
    return new Response(JSON.stringify({ ...state, versions: { ...state.versions, saved: path === '/api/gateway/start' ? 2 : 3 } }));
  });
  await client.session('http://127.0.0.1/', () => {});
  client.observeMutations({ start: () => {}, commit: value => versions.push(value.versions.saved), finish: () => {} });
  const first = client.post('/api/gateway/start');
  const second = client.post('/api/import', {});
  await Promise.resolve();
  assert.deepEqual(started, ['/api/gateway/start']);
  release?.();
  await Promise.all([first, second]);
  assert.deepEqual(started, ['/api/gateway/start', '/api/import']);
  assert.deepEqual(versions, [2, 3]);
});

test('失败写请求也结束协调但不接受状态回执', async () => {
  const events: string[] = [];
  const client = new ApiClient(async url => String(url) === '/api/session' ? new Response(JSON.stringify({ csrfToken: 'csrf' })) : new Response(JSON.stringify({ error: { code: 'CONFLICT', message: '发生冲突' } }), { status: 409 }));
  await client.session('http://127.0.0.1/', () => {});
  client.observeMutations({ start: () => events.push('start'), commit: () => events.push('commit'), finish: () => events.push('finish') });
  await assert.rejects(client.post('/api/routes', {}), /冲突/);
  assert.deepEqual(events, ['start', 'finish']);
});
