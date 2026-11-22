import test from 'node:test';
import assert from 'node:assert/strict';
import { ApiClient, ApiError } from '../src/api.ts';

test('一次性 bootstrap 交换为 cookie 会话并清理 URL，写操作携带内存 CSRF', async () => {
  const calls: { url: string; init: RequestInit }[] = [];
  let cleaned = '';
  const api = new ApiClient(async (url, init = {}) => {
    calls.push({ url: String(url), init });
    return new Response(JSON.stringify(String(url).startsWith('/api/session') ? { csrfToken: 'csrf-once' } : { ok: true }), { status: 200 });
  });
  await api.session('http://127.0.0.1:3131/?bootstrap=one%2Ftime&view=routes#main', url => { cleaned = url; });
  await api.request('/api/gateway/start', { method: 'POST' });
  assert.equal(calls[0]!.url, '/api/session?bootstrap=one%2Ftime');
  assert.equal(cleaned, '/?view=routes#main');
  assert.equal(calls[1]!.init.credentials, 'same-origin');
  assert.equal(new Headers(calls[1]!.init.headers).get('x-csrf-token'), 'csrf-once');
});

test('传输函数不会以 ApiClient 实例作为接收者，兼容浏览器原生 fetch', async () => {
  const api = new ApiClient(async function(this: unknown) {
    if (this !== undefined) throw new TypeError('Illegal invocation');
    return new Response(JSON.stringify({ ok: true }));
  });
  assert.deepEqual(await api.request('/api/state'), { ok: true });
});

test('登录失败仍清理 bootstrap，不进行未授权写入', async () => {
  let cleaned = '';
  const api = new ApiClient(async () => new Response(JSON.stringify({ error: { code: 'SESSION_REQUIRED', message: '登录链接已失效' } }), { status: 401 }));
  await assert.rejects(api.session('http://127.0.0.1/?bootstrap=secret', url => { cleaned = url; }), /登录链接已失效/);
  assert.equal(cleaned, '/');
  await assert.rejects(api.request('/api/routes', { method: 'POST' }), /会话/);
});

test('归属冲突保留类型化详情，其他或无效错误详情回退原错误文案', async () => {
  const details = { kind: 'model_ownership_conflict', scope: 'duplicate_id', conflicts: [{ id: 'A/model', reason: 'missing_owner' }] };
  for (const [code, value, expected] of [
    ['CONFIG_CONFLICT', details, details],
    ['OTHER_ERROR', details, undefined],
    ['CONFIG_CONFLICT', { ...details, apiKey: 'should-not-be-kept' }, undefined],
    ['CONFIG_CONFLICT', { ...details, conflicts: [{ id: 'A/model', reason: 'unknown' }] }, undefined],
  ] as const) {
    const api = new ApiClient(async () => new Response(JSON.stringify({ error: { code, message: '安全说明', details: value } }), { status: 409 }));
    await assert.rejects(api.request('/api/state'), error => {
      assert.ok(error instanceof ApiError);
      assert.equal(error.code, code);
      assert.equal(error.status, 409);
      assert.deepEqual(error.details, expected);
      assert.match(error.message, /安全说明/);
      return true;
    });
  }
});

test('后端错误保持错误码和安全说明，无法解析的错误不当作成功', async () => {
  const api = new ApiClient(async () => new Response(JSON.stringify({ error: { code: 'CONFLICT', message: '配置已在其他位置更新' } }), { status: 409 }));
  await assert.rejects(api.request('/api/state'), error => error instanceof Error && error.message.includes('CONFLICT') && error.message.includes('配置已在其他位置更新'));
  const offline = new ApiClient(async () => new Response('<html>missing</html>', { status: 503 }));
  await assert.rejects(offline.request('/api/state'), /503/);
});
