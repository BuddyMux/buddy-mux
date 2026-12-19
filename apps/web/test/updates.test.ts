import test from 'node:test';
import assert from 'node:assert/strict';
import { UpdateClient, newerUpdateState, parseUpdateState, type UpdateState } from '../src/updates.ts';

// state（完整更新回执）与 Rust Host serde 合同保持一致。
function state(overrides: Partial<UpdateState> = {}): UpdateState {
  return {
    revision: 1,
    currentVersion: '0.2.0',
    phase: 'idle',
    version: null,
    notes: null,
    downloadedBytes: 0,
    totalBytes: null,
    message: null,
    canDownload: false,
    canInstall: false,
    ...overrides,
  };
}

test('更新回执严格校验 phase、版本、字节计数和重试门禁字段', () => {
  assert.deepEqual(parseUpdateState(state()), state());
  for (const invalid of [
    { ...state(), phase: 'mystery' },
    { ...state(), revision: -1 },
    { ...state(), totalBytes: -1 },
    { ...state(), canDownload: 'true' },
    (() => { const incomplete = { ...state() } as Record<string, unknown>; delete incomplete.canInstall; return incomplete; })(),
  ]) assert.throws(() => parseUpdateState(invalid));
});

test('更新事件与 IPC 回执乱序时按 revision 单调接纳', () => {
  const newer = state({ revision: 8, phase: 'ready', version: '0.2.1', canInstall: true });
  assert.equal(newerUpdateState(newer, state({ revision: 7 })).revision, 8);
  assert.equal(newerUpdateState(newer, state({ revision: 9, phase: 'error', canInstall: true })).revision, 9);
});

test('更新 IPC 仅传命令和候选版本，拒绝更新 URL 或秘密并脱敏异常', async () => {
  const calls: Array<{ command: string; args?: Record<string, unknown> }> = [];
  const client = new UpdateClient(async (command, args) => {
    calls.push({ command, args });
    return state({ revision: calls.length, phase: command === 'download_update' ? 'ready' : 'available', version: '0.2.1', canInstall: command === 'download_update' });
  });
  await client.check();
  await client.download('0.2.1');
  await client.install('0.2.1');
  assert.deepEqual(calls, [
    { command: 'check_update', args: undefined },
    { command: 'download_update', args: { version: '0.2.1' } },
    { command: 'install_update', args: { version: '0.2.1' } },
  ]);
  const failed = new UpdateClient(async () => { throw new Error('https://private.example/secret'); });
  await assert.rejects(failed.check(), error => error instanceof Error && !error.message.includes('private.example'));
});
