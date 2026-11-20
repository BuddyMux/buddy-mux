import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRuntime } from '../src/index.ts';
const loaded = await import('../src/index.ts').catch(() => ({})) as any;

test('演示运行时只用临时目录与本次 mock，网关默认停止，清理全部资源', async t => {
  assert.equal(typeof loaded.createRuntime, 'function', '显式演示必须可在没有真实凭据时启动');
  const runtime = await loaded.createRuntime({ mode: 'demo', gatewayPort: 4322 });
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

test('隔离演示的列表声明与模型默认经保存、手工编辑和同步到达临时配置', async t => {
  const runtime = await createRuntime({ mode: 'demo', gatewayPort: 4322 });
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
