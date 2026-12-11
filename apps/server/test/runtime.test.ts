import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createRuntime } from '../src/index.ts';
const loaded = await import('../src/index.ts').catch(() => ({})) as any;

test('演示运行时只用临时目录与本次 mock，网关默认停止，清理全部资源', async t => {
  assert.equal(typeof loaded.createRuntime, 'function', '显式演示必须可在没有真实凭据时启动');
  const runtime = await loaded.createRuntime({ mode: 'demo', gatewayPort: 12322 });
  t.after(() => runtime.close());
  const state = runtime.service.state();
  assert.equal(state.mode, 'demo');
  assert.equal(state.gateway.state, 'stopped');
  assert.deepEqual(state.routes.map((route: any) => route.alias), ['A/gpt-6.2-sol', 'B/gpt-6.2-sol']);
  assert.ok(state.routes.every((route: any) => route.capabilities.contextWindow === null));
  assert.ok(state.workbuddy.path.startsWith(runtime.dataDir));
  await assert.rejects(readFile(state.workbuddy.path));
  const models = await runtime.service.discoverModels(state.providers[0].id);
  assert.ok(models.models.some((model: any) => model.id === 'gpt-6.2-sol'));
  const endpoint = state.providers[0].endpoint;
  const chat = await fetch(`${endpoint}/chat/completions`, { method: 'POST', body: JSON.stringify({ model: 'gpt-6.2-sol', messages: [] }) });
  assert.match((await chat.json()).choices[0].message.content, /演示/);
  const sse = await fetch(`${endpoint}/chat/completions`, { method: 'POST', body: JSON.stringify({ model: 'gpt-6.2-sol', messages: [], stream: true }) });
  assert.match(await sse.text(), /data: \[DONE\]/);
  const tools = await fetch(`${endpoint}/chat/completions`, { method: 'POST', body: JSON.stringify({ model: 'gpt-6.2-sol', messages: [], tools: [{ type: 'function', function: { name: 'demo' } }] }) });
  assert.equal((await tools.json()).choices[0].message.tool_calls[0].function.name, 'demo');
  await runtime.close();
  await assert.rejects(fetch(`${endpoint}/models`));
  await assert.rejects(readFile(`${runtime.dataDir}/state.db`));
});

test('真实数据目录锁跨进程与路径别名生效，异常退出后可重新取得', { timeout: 10000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'buddymux-instance-lock-'));
  const alias = join(dir, 'alias');
  await symlink(dir, alias, process.platform === 'win32' ? 'junction' : 'dir');
  const statePath = join(dir, 'state.db');
  const target = join(dir, 'models.json');
  // Make a lock regression fail at schema validation, before opening the system credential store.
  const old = new DatabaseSync(statePath);
  try { old.exec('CREATE TABLE state (definitions TEXT)'); }
  finally { old.close(); }
  const stateBefore = await readFile(statePath);
  const moduleUrl = new URL('../src/data-lock.ts', import.meta.url).href;
  const child = spawn(process.execPath, [...process.execArgv, '--input-type=module', '-e', `
    import { lockRealData } from ${JSON.stringify(moduleUrl)};
    globalThis.__releaseRealDataLock = lockRealData(process.argv[1]);
    process.stdout.write('locked');
    process.stdin.resume();
  `, dir], { stdio: ['pipe', 'pipe', 'ignore'] });
  const closed = once(child, 'close');
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    await closed;
    await rm(dir, { recursive: true, force: true });
  });
  await Promise.race([
    once(child.stdout, 'data'),
    closed.then(() => { throw new Error('测试实例未能持有锁'); }),
  ]);

  const options = { mode: 'real' as const, gatewayPort: 4392, dataDir: alias, workbuddyPath: target };
  await assert.rejects(createRuntime(options), { code: 'DATA_DIR_IN_USE' });
  assert.deepEqual(await readFile(statePath), stateBefore);
  await assert.rejects(readFile(target), { code: 'ENOENT' });

  child.kill('SIGKILL');
  await closed;
  await assert.rejects(createRuntime(options), { code: 'UNSUPPORTED_DATABASE_FORMAT' });
  // A second attempt reaches the same schema check, proving failed startup released the lock too.
  await assert.rejects(createRuntime(options), { code: 'UNSUPPORTED_DATABASE_FORMAT' });
  await assert.rejects(readFile(target), { code: 'ENOENT' });
});

test('隔离演示的列表声明与模型默认经保存、手工编辑和同步到达临时配置', async t => {
  const runtime = await createRuntime({ mode: 'demo', gatewayPort: 12322 });
  t.after(() => runtime.close());
  const service = runtime.service;
  const providerId = service.state().providers[0].id;
  const { endpoint, models } = await service.discoverModels(providerId);
  const vision = models.find(model => model.id === 'gpt-4o');
  assert.ok(vision, '演示列表应包含可验证的视觉目录样例');
  assert.equal(vision.capabilitySources?.inputModalities, 'catalog');
  assert.equal(vision.capabilitySources?.tools, 'upstream');
  const saved = await service.createRoute({ providerId, modelCode: 'test-vision', upstreamModelId: vision.id, name: '视觉样例', discoveryEndpoint: endpoint, capabilities: vision.capabilities, capabilitySources: vision.capabilitySources });
  const route = saved.routes.find(item => item.alias === 'A/test-vision')!;
  await service.updateRoute(route.id, { capabilities: { maxOutputTokens: 123 }, capabilitySources: { maxOutputTokens: 'manual' } });
  const synced = await service.syncWorkBuddy();
  assert.equal(synced.versions.synced, synced.versions.saved);
  assert.equal(synced.versions.applied, null);
  const { models: entries } = JSON.parse(await readFile(synced.workbuddy.path, 'utf8'));
  // 启用即发布：两条启用的种子路由与新加路由都会进入同步配置。
  assert.equal(entries.length, 3);
  const visionEntry = entries.find((item: any) => item.id === 'A/test-vision');
  assert.ok(visionEntry);
  assert.equal(visionEntry.supportsImages, true);
  assert.equal(visionEntry.supportsToolCall, false);
  assert.equal(visionEntry.maxOutputTokens, 123);
  assert.equal(Object.hasOwn(visionEntry, 'supportsReasoning'), false);
});
