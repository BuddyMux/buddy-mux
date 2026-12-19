import test from 'node:test';
import assert from 'node:assert/strict';
import { ApiClient, ApiError } from '../src/api.ts';

test('HTTP 路径映射到 Tauri 命令，写操作携带 body 作为 input', async () => {
  const calls: { command: string; args?: Record<string, unknown> }[] = [];
  const api = new ApiClient(async (command, args) => {
    calls.push({ command, args });
    return { ok: true };
  });
  await api.request('/api/state');
  await api.request('/api/diagnostics');
  await api.post('/api/gateway/start');
  await api.post('/api/providers', { code: 'A', name: '上游 A' });
  assert.deepEqual(calls.map(call => call.command), ['get_state', 'export_diagnostics', 'start_gateway', 'create_provider']);
  assert.deepEqual(calls[3]!.args, { input: { code: 'A', name: '上游 A' } });
});

test('带 id 的命令把路径参数解成 id，PUT 与 DELETE 映射到不同命令', async () => {
  const calls: string[] = [];
  const api = new ApiClient(async (command, args) => {
    calls.push(`${command}:${(args as { id?: string })?.id ?? ''}`);
    return { ok: true };
  });
  await api.request('/api/providers/p_1/api-key');
  await api.request('/api/providers/p_1', { method: 'PUT', body: JSON.stringify({ name: '改名' }) });
  await api.request('/api/providers/p_1', { method: 'DELETE' });
  await api.request('/api/targets/t_9/commit', { method: 'POST', body: JSON.stringify({ approvalId: 'x' }) });
  assert.deepEqual(calls, [
    'provider_api_key:p_1',
    'update_provider:p_1',
    'delete_provider:p_1',
    'commit_target:t_9',
  ]);
});

test('归属冲突保留类型化详情，其他或无效详情回退', async () => {
  const details = { kind: 'model_ownership_conflict', scope: 'duplicate_id', conflicts: [{ id: 'A/model', reason: 'missing_owner' }] };
  for (const [code, value, expected] of [
    ['CONFIG_CONFLICT', details, details],
    ['OTHER_ERROR', details, undefined],
    ['CONFIG_CONFLICT', { ...details, apiKey: 'should-not-be-kept' }, undefined],
    ['CONFIG_CONFLICT', { ...details, conflicts: [{ id: 'A/model', reason: 'unknown' }] }, undefined],
  ] as const) {
    const api = new ApiClient(async () => {
      throw JSON.stringify({ code, message: '安全说明', details: value });
    });
    await assert.rejects(api.request('/api/state'), error => {
      assert.ok(error instanceof ApiError);
      assert.equal(error.code, code);
      assert.deepEqual(error.details, expected);
      assert.match(error.message, /安全说明/);
      return true;
    });
  }
});

test('后端错误保持错误码与安全说明，非 JSON 错误按通用失败处理', async () => {
  const api = new ApiClient(async () => { throw JSON.stringify({ code: 'CONFLICT', message: '配置已在其他位置更新' }); });
  await assert.rejects(api.request('/api/state'), error => error instanceof Error && error.message.includes('CONFLICT') && error.message.includes('配置已在其他位置更新'));
  const offline = new ApiClient(async () => { throw '内核暂时不可用'; });
  await assert.rejects(offline.request('/api/state'), /内核暂时不可用/);
});

test('系统复制走桌面 IPC，完整文本不裁剪或改写', async () => {
  const calls: { command: string; args?: Record<string, unknown> }[] = []; // 系统复制调用记录
  const api = new ApiClient(async (command, args) => { calls.push({ command, args }); }); // 隔离复制客户端
  for (const text of ['', '  A/模型/完整ID  \n第二行\r\n', 'fixture-token-only']) { // 完整原值
    await api.writeClipboardText(text);
    assert.deepEqual(calls.at(-1), { command: 'write_clipboard_text', args: { text } });
  }
});

test('系统复制等待写入回执，失败不泄露原始错误或待复制内容', async () => {
  let release!: () => void; // 写入完成回执
  let completed = false; // 复制是否完成
  const pending = new ApiClient(() => new Promise<void>(resolve => { release = resolve; })); // 挂起复制客户端
  const operation = pending.writeClipboardText('fixture').then(() => { completed = true; }); // 等待中的复制
  await Promise.resolve();
  assert.equal(completed, false);
  release();
  await operation;
  assert.equal(completed, true);
  const failed = new ApiClient(async () => { throw new Error('private-fixture-text'); }); // 失败复制客户端
  await assert.rejects(failed.writeClipboardText('private-fixture-text'), { message: '无法写入系统剪贴板，请重试。' });
});

test('未知命令明确报错，不静默成功', async () => {
  const api = new ApiClient(async () => ({ ok: true }));
  await assert.rejects(api.request('/api/unknown'), /未知的内核命令/);
});
