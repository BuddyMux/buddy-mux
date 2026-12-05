import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { ApiClient } from '../src/api.ts';

test('设置页导出按钮的实际请求符合只读 IPC 契约', async () => {
  const source = await readFile(new URL('../src/components/SettingsDrawer.vue', import.meta.url), 'utf8'); // 设置页源码
  const request = source.match(/async function exportConfig\(\)[\s\S]*?await api\.(request|post)(?:<[^\n]*?>)?\('([^']+)'\)/); // 导出请求
  assert.ok(request, '设置页必须保留可执行的导出请求');
  assert.match(source, /@click="exportConfig"/);
  assert.equal(request[1], 'request');
  const calls: string[] = []; // 实际 IPC 调用
  const api = new ApiClient(async command => { calls.push(command); return { providers: [], routes: [] }; }); // 隔离 API 客户端
  assert.deepEqual(await api.request(request[2]!), { providers: [], routes: [] });
  assert.deepEqual(calls, ['export_definitions']);
});

test('设置页说明桌面存储事实，不再呈现旧 CLI 或全局同步回执', async () => {
  const source = await readFile(new URL('../src/components/SettingsDrawer.vue', import.meta.url), 'utf8'); // 设置页源码
  assert.match(source, /明文存于本机 buddymux\.db/);
  assert.match(source, /不能代替完整数据备份/);
  assert.doesNotMatch(source, /系统凭据库|CLI 指定|CLI 的同步路径|state\.workbuddy|managementOrigin/);
});
