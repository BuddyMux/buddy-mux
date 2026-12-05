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

test('所有复制入口统一调用系统剪贴板，不再提示浏览器权限', async () => {
  for (const [path, invocation] of [
    ['../src/App.vue', 'await api.writeClipboardText(value); notify(successMessage);'],
    ['../src/components/ProviderDialog.vue', "await api.writeClipboardText(props.provider?.code ?? draft.code); notify('Provider code 已复制');"],
    ['../src/components/SettingsDrawer.vue', 'await api.writeClipboardText(result.token);'],
  ]) { // 入口路径与预期系统写入接线
    const source = await readFile(new URL(path!, import.meta.url), 'utf8'); // 复制入口源码
    assert.ok(source.includes(invocation!), `${path} 必须等待系统写入后提示成功`);
    assert.doesNotMatch(source, /navigator\.clipboard|execCommand|允许浏览器访问剪贴板/);
    assert.match(source, /无法写入系统剪贴板/);
  }
  const host = await readFile(new URL('../../desktop/src-tauri/src/lib.rs', import.meta.url), 'utf8'); // 桌面命令装配
  assert.match(host, /commands::write_clipboard_text,/);
});

test('两个 Bearer 入口先异步读取完整凭据，再等待系统写入回执', async () => {
  const app = await readFile(new URL('../src/App.vue', import.meta.url), 'utf8'); // 主页面源码
  const settings = await readFile(new URL('../src/components/SettingsDrawer.vue', import.meta.url), 'utf8'); // 设置页源码
  assert.match(app, /async function copyGatewayToken\(\)[\s\S]*?await api\.request<\{ token: string \}>\('\/api\/gateway\/token'\)[\s\S]*?await copy\(result\.token,/);
  assert.match(settings, /async function copyGatewayToken\(\)[\s\S]*?await api\.request<\{ token: string \}>\('\/api\/gateway\/token'\)[\s\S]*?await api\.writeClipboardText\(result\.token\);\s*notify\(/);
});

test('设置页说明桌面存储事实，不再呈现旧 CLI 或全局同步回执', async () => {
  const source = await readFile(new URL('../src/components/SettingsDrawer.vue', import.meta.url), 'utf8'); // 设置页源码
  assert.match(source, /明文存于本机 buddymux\.db/);
  assert.match(source, /不能代替完整数据备份/);
  assert.doesNotMatch(source, /系统凭据库|CLI 指定|CLI 的同步路径|state\.workbuddy|managementOrigin/);
});
