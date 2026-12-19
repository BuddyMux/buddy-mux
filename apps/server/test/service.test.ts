import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Repository } from '@buddymux/core/repository';
import { MemoryCredentialStore } from '@buddymux/core/credentials';
import type { CredentialBundle, RuntimeSnapshot } from '@buddymux/contracts';

const loaded = await import('../src/service.ts');
class Gateway {
  value = { state: 'stopped', version: null as number | null, port: 12322, error: null as string | null };
  fail = false;
  calls: Array<{ method: 'start' | 'apply'; snapshot: RuntimeSnapshot }> = [];
  acknowledge: (() => Promise<void>) | null = null;
  private async change(method: 'start' | 'apply', snapshot: RuntimeSnapshot) {
    this.calls.push({ method, snapshot });
    if (this.acknowledge) await this.acknowledge();
    if (this.fail) {
      this.value = { ...this.value, state: 'error', version: null, error: 'secret-upstream-error' };
      throw new Error('secret-upstream-error');
    }
    this.value = { ...this.value, state: 'running', version: snapshot.version, error: null };
  }
  async start(snapshot: RuntimeSnapshot) { await this.change('start', snapshot); }
  async apply(snapshot: RuntimeSnapshot) { await this.change('apply', snapshot); }
  async stop() { this.value = { ...this.value, state: 'stopped', version: null, error: null }; }
  status() { return { ...this.value }; }
}
async function setup(t: any, store = new MemoryCredentialStore()) {
  assert.equal(typeof loaded.ManagementService, 'function', '必须提供管理服务以安全保存与隔离凭据');
  const dir = await mkdtemp(join(tmpdir(), 'buddymux-service-'));
  const repo = new Repository(join(dir, 'state.db'));
  const gateway = new Gateway();
  const service = new loaded.ManagementService(repo, store, gateway, 'demo', join(dir, 'models.json'), 'local-token-secret', 'http://127.0.0.1:12345/v1');
  t.after(async () => { repo.close(); await rm(dir, { recursive: true, force: true }); });
  return { service, repo, store, gateway, dir };
}
const provider = { code: 'A', name: '样例 A', endpoint: 'http://127.0.0.1:12345/v1', apiKey: 'upstream-secret', headers: { 'x-secret': 'header-secret' } };
const route = (providerId: string) => ({ providerId, modelCode: 'gpt-6.2-sol', upstreamModelId: 'org/model', name: '演示模型' });

test('正常模式可保存用户的本机 Provider，演示模式拒绝非演示端点，两者均不触发同步', async t => {
  const { service: demo, repo, store, gateway, dir } = await setup(t);
  const path = join(dir, 'models.json');
  const normal = new loaded.ManagementService(repo, store, gateway, 'real', path, 'fixture-token');
  // IP 模拟本机 OpenAI 兼容服务；保存不依赖服务已经启动。
  const input = { code: 'local', name: '本机服务', endpoint: 'http://127.0.0.1:11434/v1' };
  await assert.rejects(demo.createProvider(input), { code: 'DEMO_ENDPOINT_ONLY' });
  assert.equal(demo.state().providers.length, 0);
  const saved = await normal.createProvider(input);
  assert.equal(saved.providers[0].endpoint, input.endpoint);
  assert.equal(saved.gateway.state, 'stopped');
  assert.equal(saved.versions.synced, null);
  await assert.rejects(readFile(path), { code: 'ENOENT' });
});

test('Provider 与路由 CRUD 保持稳定 code、精确 alias、能力默认与删除级联', async t => {
  const { service, repo } = await setup(t);
  await service.createProvider(provider);
  const id = service.state().providers[0].id;
  await service.createRoute(route(id));
  assert.equal(service.state().routes[0].alias, 'A/gpt-6.2-sol');
  assert.equal(service.state().routes[0].capabilities.contextWindow, null);
  await assert.rejects(service.createRoute(route(id)));
  await assert.rejects(service.updateProvider(id, { code: 'B' }));
  await service.updateProvider(id, { name: '新名称', apiKey: '' });
  const definition = repo.definitions().providers[0];
  assert.deepEqual(await service.exportDefinitions(), { providers: [{ ...service.state().providers[0], headerNames: [], hasCredentials: false }], routes: service.state().routes });
  const encoded = JSON.stringify(service.state());
  for (const secret of ['upstream-secret', 'header-secret', 'credentialRef', 'local-token-secret']) assert.ok(!encoded.includes(secret));
  await service.deleteProvider(id);
  assert.deepEqual(repo.definitions(), { providers: [], routes: [] });
  assert.ok(definition.credentialRef);
});

test('Provider UA 设置默认不限，更新保留，进入运行快照且可导入导出和清空', async t => {
  const { service, repo, gateway } = await setup(t);
  await service.createProvider(provider);
  const id = service.state().providers[0].id;
  assert.deepEqual(repo.definitions().providers[0].uaAllowlist, []);

  await service.updateProvider(id, { uaAllowlist: ['codex', 'dsh'] });
  await service.updateProvider(id, { name: '保留 UA 设置' });
  assert.deepEqual(repo.definitions().providers[0].uaAllowlist, ['codex', 'dsh']);
  await service.startGateway();
  assert.deepEqual(gateway.calls.at(-1)?.snapshot.providers[0]?.uaAllowlist, ['codex', 'dsh']);
  const exported = service.exportDefinitions();
  assert.deepEqual(exported.providers[0].uaAllowlist, ['codex', 'dsh']);
  await service.deleteProvider(id);
  await service.importDefinitions(exported);
  assert.deepEqual(repo.definitions().providers[0].uaAllowlist, ['codex', 'dsh']);
  await service.updateProvider(id, { uaAllowlist: [] });
  assert.deepEqual(repo.definitions().providers[0].uaAllowlist, []);
});

test('新路由只为实际提供的能力登记来源并按精确上游 ID 补齐', async t => {
  const { service } = await setup(t);
  await service.createProvider(provider);
  const providerId = service.state().providers[0].id;
  const created = (await service.createRoute({ ...route(providerId), modelCode: 'vision', upstreamModelId: 'gpt-4o', capabilities: { tools: false, maxOutputTokens: 123 }, capabilitySources: { tools: 'upstream', reasoning: 'upstream' } })).routes[0];
  assert.equal(created.alias, 'A/vision');
  assert.equal(created.upstreamModelId, 'gpt-4o');
  assert.deepEqual(created.capabilities.inputModalities, ['text', 'image']);
  assert.equal(created.capabilities.tools, false);
  assert.deepEqual(created.capabilitySources, { inputModalities: 'catalog', outputModalities: 'catalog', tools: 'upstream', maxOutputTokens: 'manual' });
  const manual = (await service.createRoute({ ...route(providerId), modelCode: 'gpt-4o', upstreamModelId: 'org/gpt-4o' })).routes[1];
  assert.deepEqual(manual.capabilitySources, {});
});

test('局部编辑不覆盖已有值或把未修改的自动来源写成手工', async t => {
  const { service } = await setup(t);
  await service.createProvider(provider);
  const providerId = service.state().providers[0].id;
  const created = (await service.createRoute({ ...route(providerId), enabled: false, upstreamModelId: 'gpt-4o', capabilities: { tools: false }, capabilitySources: { tools: 'upstream' } })).routes[0];
  const edited = (await service.updateRoute(created.id, { capabilities: { contextWindow: 1234 } })).routes[0];
  assert.deepEqual(edited.capabilities, { ...created.capabilities, contextWindow: 1234 });
  assert.deepEqual(edited.capabilitySources, { inputModalities: 'catalog', outputModalities: 'catalog', tools: 'upstream', contextWindow: 'manual' });
  const unchanged = (await service.updateRoute(created.id, { capabilities: edited.capabilities })).routes[0];
  assert.deepEqual(unchanged.capabilitySources, edited.capabilitySources);
  const explicit = (await service.updateRoute(created.id, { capabilities: { tools: false }, capabilitySources: { tools: 'manual' } })).routes[0];
  assert.equal(explicit.capabilitySources?.tools, 'manual');
  const unknown = (await service.updateRoute(created.id, { capabilitySources: { tools: 'unknown' } })).routes[0];
  assert.equal(unknown.capabilities.tools, false);
  assert.equal(unknown.capabilitySources?.tools, 'unknown');
  assert.equal(unknown.capabilitySources?.reasoning, undefined);
  const toggled = (await service.updateRoute(created.id, { enabled: false })).routes[0];
  assert.deepEqual(toggled, { ...unknown, enabled: false });
});

test('来源与能力值在无秘密导出和重新导入之间稳定', async t => {
  const { service } = await setup(t);
  await service.createProvider(provider);
  const providerId = service.state().providers[0].id;
  await service.createRoute({ ...route(providerId), capabilities: { reasoning: false }, capabilitySources: { reasoning: 'upstream' } });
  const exported = await service.exportDefinitions();
  assert.deepEqual(exported.routes[0].capabilitySources, { reasoning: 'upstream' });
  await service.deleteProvider(providerId);
  const serialized = JSON.stringify(exported);
  assert.equal(serialized.includes('upstream-secret'), false);
  await service.importDefinitions(JSON.parse(serialized));
  assert.deepEqual(service.state().routes, exported.routes);
});

test('导入缺失能力值时拒绝将确定来源应用到默认占位', async t => {
  const { service } = await setup(t);
  await service.createProvider(provider);
  const providerId = service.state().providers[0].id;
  const before = service.state().versions.saved;
  const candidate = { ...route(providerId), id: 'imported', alias: 'A/gpt-6.2-sol', capabilities: {}, capabilitySources: { tools: 'upstream' } };
  await assert.rejects(service.importDefinitions({ providers: [], routes: [candidate] }), { code: 'INVALID_INPUT' });
  assert.equal(service.state().versions.saved, before);
  assert.equal(service.state().routes.length, 0);
});

test('未知占位不会覆盖视觉目录，同时保留上游明确声明的空模态', async t => {
  const { service } = await setup(t);
  await service.createProvider(provider);
  const providerId = service.state().providers[0].id;
  const input = { ...route(providerId), upstreamModelId: 'gpt-4o', capabilities: { inputModalities: [], tools: false } };
  const created = (await service.createRoute({ ...input, capabilitySources: { inputModalities: 'unknown', tools: 'upstream' } })).routes[0];
  assert.deepEqual(created.capabilities.inputModalities, ['text', 'image']);
  assert.equal(created.capabilitySources?.inputModalities, 'catalog');
  const empty = (await service.createRoute({ ...input, modelCode: 'explicit-empty', capabilitySources: { inputModalities: 'upstream' } })).routes[1];
  assert.deepEqual(empty.capabilities.inputModalities, []);
  assert.equal(empty.capabilitySources?.inputModalities, 'upstream');
});

test('发现所得能力只能提交给实际查询的端点，端点变更后不推进保存版本', async t => {
  const { repo, store, gateway, dir } = await setup(t);
  const service = new loaded.ManagementService(repo, store, gateway, 'real', join(dir, 'models.json'), 'fixture-token');
  const initial = await service.createProvider(provider);
  const providerId = initial.providers[0].id;
  const formerEndpoint = initial.providers[0].endpoint;
  const nextEndpoint = 'http://127.0.0.1:12346/v1';
  const current = await service.updateProvider(providerId, { endpoint: nextEndpoint });
  const input = { ...route(providerId), capabilities: { tools: false }, capabilitySources: { tools: 'upstream' } };
  await assert.rejects(service.createRoute({ ...input, discoveryEndpoint: formerEndpoint }), { code: 'DISCOVERY_ENDPOINT_CHANGED' });
  assert.equal(service.state().versions.saved, current.versions.saved);
  assert.equal(service.state().routes.length, 0);
  const saved = await service.createRoute({ ...input, discoveryEndpoint: nextEndpoint });
  assert.equal(saved.routes[0].capabilities.tools, false);
  assert.equal(saved.routes[0].capabilitySources?.tools, 'upstream');
  assert.equal(Object.hasOwn(saved.routes[0], 'discoveryEndpoint'), false);
});

test('无来源配置的局部保存不补来源，改回未知只改该字段', async t => {
  const { service, repo } = await setup(t);
  await service.createProvider(provider);
  const defs = repo.definitions();
  const noSource = { ...route(defs.providers[0].id), id: 'no-source', alias: 'A/gpt-6.2-sol', upstreamModelId: 'gpt-4o', enabled: false, capabilities: { inputModalities: ['text'], reasoning: true, maxOutputTokens: 17 } };
  await service.importDefinitions({ providers: [], routes: [noSource] });
  const before = service.state().routes[0];
  const edited = (await service.updateRoute(noSource.id, { capabilities: { tools: true } })).routes[0];
  assert.deepEqual(edited, { ...before, capabilities: { ...before.capabilities, tools: true } });
  assert.equal(Object.hasOwn(edited, 'capabilitySources'), false);
  const reset = (await service.updateRoute(noSource.id, { capabilitySources: { reasoning: 'unknown' } })).routes[0];
  assert.equal(reset.capabilities.reasoning, true);
  assert.deepEqual(reset.capabilitySources, { reasoning: 'unknown' });
});

test('更换精确上游身份不沿用旧身份的自动声明', async t => {
  const { service } = await setup(t);
  await service.createProvider(provider);
  const created = (await service.createRoute({ ...route(service.state().providers[0].id), upstreamModelId: 'gpt-4o', capabilities: { tools: true }, capabilitySources: { tools: 'upstream' } })).routes[0];
  const edited = (await service.updateRoute(created.id, { upstreamModelId: 'GPT-4o' })).routes[0];
  assert.deepEqual(edited.capabilitySources, {});
  assert.deepEqual(edited.capabilities.inputModalities, ['text']);
  assert.equal(edited.capabilities.tools, false);
});

test('未传 key 保留，显式空 key 清除，未传 headers 保留，空对象清除全部凭据', async t => {
  const { service, repo, store } = await setup(t);
  await service.createProvider(provider);
  const original = repo.definitions().providers[0];
  await service.updateProvider(original.id, { name: '仅修改名称' });
  assert.deepEqual(await store.get(original.credentialRef!), { apiKey: 'upstream-secret', headers: { 'x-secret': 'header-secret' } });
  await service.updateProvider(original.id, { apiKey: '' });
  let current = repo.definitions().providers[0];
  assert.deepEqual(await store.get(current.credentialRef!), { apiKey: '', headers: { 'x-secret': 'header-secret' } });
  assert.equal(await store.get(original.credentialRef!), null);
  const headersRef = current.credentialRef!;
  await service.updateProvider(original.id, { headers: {} });
  current = repo.definitions().providers[0];
  assert.equal(current.credentialRef, null);
  assert.equal(current.hasCredentials, false);
  assert.equal(await store.get(headersRef), null);
});

test('凭据写入与读取失败都不覆盖旧定义，错误不含秘密', async t => {
  class Store extends MemoryCredentialStore {
    failGet = false; failSet = false;
    override async get(ref: string) { if (this.failGet) throw new Error('header-secret'); return super.get(ref); }
    override async set(ref: string, value: CredentialBundle) { if (this.failSet) throw new Error('upstream-secret'); return super.set(ref, value); }
  }
  const store = new Store();
  const { service, repo } = await setup(t, store);
  await service.createProvider(provider);
  const before = repo.definitions();
  store.failSet = true;
  await assert.rejects(service.updateProvider(before.providers[0].id, { apiKey: 'new-secret' }), error => !String(error).includes('upstream-secret'));
  assert.deepEqual(repo.definitions(), before);
  store.failSet = false; store.failGet = true;
  await assert.rejects(service.updateProvider(before.providers[0].id, { headers: {} }));
  assert.deepEqual(repo.definitions(), before);
});

test('旧凭据丢失时完整重填可恢复，部分重填仍拒绝以免丢失未提供字段', async t => {
  const { service, repo, store } = await setup(t);
  await service.createProvider(provider);
  const before = repo.definitions().providers[0];
  await store.delete(before.credentialRef!);
  await assert.rejects(service.updateProvider(before.id, { apiKey: 'replacement-secret' }));
  assert.equal(repo.definitions().providers[0].credentialRef, before.credentialRef);
  await service.updateProvider(before.id, { apiKey: 'replacement-secret', headers: {} });
  const current = repo.definitions().providers[0];
  assert.notEqual(current.credentialRef, before.credentialRef);
  assert.deepEqual(await store.get(current.credentialRef!), { apiKey: 'replacement-secret', headers: {} });
});

test('凭据清理失败保留新配置并给出脱敏警告', async t => {
  class Store extends MemoryCredentialStore { override async delete() { throw new Error('header-secret'); } }
  const { service, repo } = await setup(t, new Store());
  await service.createProvider(provider);
  const before = repo.definitions().providers[0];
  await service.updateProvider(before.id, { apiKey: 'new-secret' });
  assert.notEqual(repo.definitions().providers[0].credentialRef, before.credentialRef);
  assert.ok(service.state().lastError);
  assert.ok(!JSON.stringify(service.state()).includes('header-secret'));
});

test('异步凭据等待期间并发保存串行，不丢 Provider', async t => {
  class Store extends MemoryCredentialStore {
    override async set(ref: string, value: CredentialBundle) { await new Promise(resolve => setImmediate(resolve)); await super.set(ref, value); }
  }
  const { service } = await setup(t, new Store());
  await Promise.all([service.createProvider(provider), service.createProvider({ ...provider, code: 'B' })]);
  assert.deepEqual(service.state().providers.map((p: any) => p.code), ['A', 'B']);
  assert.equal(service.state().versions.saved, 2);
});

test('运行时保存等待自动应用；一致或停止时同步不读取凭据且停止不撤销文件', async t => {
  class Store extends MemoryCredentialStore {
    fail = false;
    override async get(ref: string) { if (this.fail) throw new Error('no credentials'); return super.get(ref); }
  }
  const store = new Store();
  const { service, repo, gateway, dir } = await setup(t, store);
  await service.createProvider(provider);
  await service.createRoute(route(service.state().providers[0].id));
  assert.deepEqual(service.state().versions, { saved: 2, applied: null, synced: null });
  gateway.fail = true;
  await assert.rejects(service.startGateway());
  assert.equal(repo.versions().applied, null);
  gateway.fail = false;
  await service.startGateway();
  await service.updateRoute(service.state().routes[0].id, { ...route(service.state().providers[0].id), name: '新模型' });
  store.fail = true;
  await service.syncWorkBuddy();
  assert.deepEqual(repo.versions(), { saved: 3, applied: 3, synced: 3 });
  const file = await readFile(join(dir, 'models.json'), 'utf8');
  assert.ok(file.includes('local-token-secret'));
  assert.ok(!file.includes('upstream-secret'));
  await service.stopGateway();
  assert.equal(await readFile(join(dir, 'models.json'), 'utf8'), file);
  await service.updateRoute(service.state().routes[0].id, { capabilities: { tools: true } });
  await service.syncWorkBuddy();
  assert.deepEqual(repo.versions(), { saved: 4, applied: 3, synced: 4 });
  assert.equal(service.state().gateway.state, 'stopped');
});

test('所有定义 mutation 在运行时自动应用最新快照，停止或错误状态不自启', async t => {
  const { service, repo, gateway, dir } = await setup(t);
  await service.createProvider(provider);
  assert.equal(gateway.calls.length, 0);
  gateway.value.state = 'error';
  await service.updateProvider(service.state().providers[0].id, { name: '离线改名' });
  assert.equal(gateway.calls.length, 0);
  await service.startGateway();
  const verify = async (operation: () => Promise<any>) => {
    const previous = gateway.calls.length;
    const state = await operation();
    assert.equal(gateway.calls.length, previous + 1);
    assert.equal(gateway.calls.at(-1)?.method, 'apply');
    assert.equal(gateway.calls.at(-1)?.snapshot.version, state.versions.saved);
    assert.equal(state.versions.applied, state.versions.saved);
    assert.equal(state.gateway.version, state.versions.saved);
    assert.equal(state.gateway.configurationError, null);
    return state;
  };
  const added = await verify(() => service.createProvider({ ...provider, code: 'B' }));
  const id = added.providers.find((item: any) => item.code === 'B').id;
  await verify(() => service.updateProvider(id, { name: '更新 B', enabled: false }));
  await verify(() => service.createRoute(route(id)));
  const routeId = service.state().routes[0].id;
  await verify(() => service.updateRoute(routeId, { enabled: false }));
  await verify(() => service.deleteRoute(routeId));
  await verify(() => service.deleteProvider(id));
  const exported = service.exportDefinitions();
  const importedProvider = { ...exported.providers[0], id: 'imported-provider', code: 'C' };
  await verify(() => service.importDefinitions({ providers: [importedProvider], routes: [] }));
  assert.equal(repo.versions().synced, null);
  await assert.rejects(readFile(join(dir, 'models.json')), { code: 'ENOENT' });
});

test('自动应用等待回执后才推进版本，并发 mutation 与同步串行无嵌套队列死锁', { timeout: 5000 }, async t => {
  const { service, repo, gateway } = await setup(t);
  await service.createProvider(provider);
  await service.startGateway();
  let release!: () => void;
  let entered!: () => void;
  const applying = new Promise<void>(resolve => { entered = resolve; });
  const acknowledgment = new Promise<void>(resolve => { release = resolve; });
  gateway.acknowledge = async () => { entered(); await acknowledgment; };
  let resolved = false;
  const first = service.createRoute(route(service.state().providers[0].id)).then((state: any) => { resolved = true; return state; });
  await applying;
  const second = service.createProvider({ ...provider, code: 'B' });
  const sync = service.syncWorkBuddy();
  assert.equal(resolved, false);
  assert.deepEqual(repo.versions(), { saved: 2, applied: 1, synced: null });
  assert.equal(service.state().providers.length, 1);
  release();
  const [created, added, synced] = await Promise.all([first, second, sync]);
  assert.equal(created.versions.applied, 2);
  assert.equal(added.versions.applied, 3);
  assert.deepEqual(synced.versions, { saved: 3, applied: 3, synced: 3 });
  assert.deepEqual(gateway.calls.map(call => call.snapshot.version), [1, 2, 3]);
});

test('自动应用失败返回保存部分成功，脱敏错误持续到重试应用成功', async t => {
  const { service, repo, gateway } = await setup(t);
  await service.createProvider(provider);
  await service.startGateway();
  gateway.fail = true;
  const saved = await service.createRoute(route(service.state().providers[0].id));
  assert.deepEqual(saved.versions, { saved: 2, applied: 1, synced: null });
  assert.equal(saved.routes.length, 1);
  assert.equal(saved.lastError, null);
  assert.ok(saved.gateway.configurationError);
  assert.equal(saved.gateway.state, 'error');
  assert.ok(!JSON.stringify(saved).includes('secret-upstream-error'));
  await service.updateProvider(saved.providers[0].id, { name: '再次保存' });
  assert.equal(gateway.calls.length, 2);
  assert.equal(service.state().gateway.configurationError, saved.gateway.configurationError);
  await service.stopGateway();
  assert.equal(service.state().gateway.configurationError, saved.gateway.configurationError);
  gateway.fail = false;
  const recovered = await service.applyGateway();
  assert.equal(recovered.gateway.configurationError, null);
  assert.equal(recovered.versions.applied, repo.versions().saved);
});

test('快照凭据读取失败不回滚保存，恢复后手工重试应用清除独立错误', async t => {
  class Store extends MemoryCredentialStore {
    fail = false;
    override async get(ref: string) { if (this.fail) throw new Error('upstream-secret'); return super.get(ref); }
  }
  const store = new Store();
  const { service, gateway } = await setup(t, store);
  await service.createProvider(provider);
  await service.startGateway();
  store.fail = true;
  const saved = await service.createRoute(route(service.state().providers[0].id));
  assert.equal(saved.versions.saved, 2);
  assert.equal(saved.versions.applied, 1);
  assert.equal(saved.lastError, null);
  assert.ok(saved.gateway.configurationError);
  assert.equal(gateway.calls.length, 1);
  assert.ok(!JSON.stringify(saved).includes('upstream-secret'));
  store.fail = false;
  const applied = await service.applyGateway();
  assert.equal(applied.gateway.configurationError, null);
  assert.equal(applied.versions.applied, 2);
});

test('同步前按网关实际版本应用最新快照，失败不写文件且可重试恢复', async t => {
  const { service, repo, gateway, dir } = await setup(t);
  await service.createProvider(provider);
  await service.createRoute(route(service.state().providers[0].id));
  await service.startGateway();
  await service.syncWorkBuddy();
  const path = join(dir, 'models.json');
  const before = await readFile(path, 'utf8');
  const lastBackup = service.state().workbuddy.lastBackup;
  await service.updateRoute(service.state().routes[0].id, { capabilities: { tools: true } });
  gateway.value.version = 1;
  gateway.fail = true;
  await assert.rejects(service.syncWorkBuddy(), error => !String(error).includes('secret-upstream-error'));
  assert.equal(await readFile(path, 'utf8'), before);
  assert.equal(service.state().workbuddy.lastBackup, lastBackup);
  assert.deepEqual(repo.versions(), { saved: 3, applied: 3, synced: 2 });
  assert.ok(service.state().workbuddy.lastError);
  assert.ok(service.state().gateway.configurationError);
  gateway.fail = false;
  gateway.value = { ...gateway.value, state: 'running', version: 1, error: null };
  const synced = await service.syncWorkBuddy();
  assert.deepEqual(synced.versions, { saved: 3, applied: 3, synced: 3 });
  assert.equal(synced.gateway.configurationError, null);
  assert.equal(synced.workbuddy.lastError, null);
  assert.notEqual(await readFile(path, 'utf8'), before);
});

test('投影未变的 key 或端点修改延续已确认同步水位，不写文件也不跳过待同步变更', async t => {
  const { repo, store, gateway, dir } = await setup(t);
  const path = join(dir, 'models.json');
  const service = new loaded.ManagementService(repo, store, gateway, 'real', path, 'fixture-token');
  await service.createProvider(provider);
  await service.createRoute(route(service.state().providers[0].id));
  await service.syncWorkBuddy();
  const before = await readFile(path, 'utf8');
  const backup = service.state().workbuddy.lastBackup;
  const id = service.state().providers[0].id;
  const key = await service.updateProvider(id, { apiKey: 'replacement-secret' });
  assert.equal(key.versions.synced, key.versions.saved);
  const endpoint = await service.updateProvider(id, { endpoint: 'http://127.0.0.1:12346/v1' });
  assert.equal(endpoint.versions.synced, endpoint.versions.saved);
  assert.equal(await readFile(path, 'utf8'), before);
  assert.equal(service.state().workbuddy.lastBackup, backup);
  const changed = await service.updateRoute(service.state().routes[0].id, { capabilities: { tools: true } });
  assert.notEqual(changed.versions.synced, changed.versions.saved);
  const stillPending = await service.updateProvider(id, { apiKey: 'another-secret' });
  assert.equal(stillPending.versions.synced, endpoint.versions.saved);
  assert.equal(gateway.calls.length, 0);
});

test('首次未同步的空投影变更不能伪造同步成功', async t => {
  const { service } = await setup(t);
  const saved = await service.createProvider(provider);
  const edited = await service.updateProvider(saved.providers[0].id, { apiKey: 'replacement-secret' });
  assert.equal(edited.versions.synced, null);
});

test('demo 拒绝真实 endpoint，包括修改与导入；安全导入不覆盖且丢弃凭据元数据', async t => {
  const { service } = await setup(t);
  await assert.rejects(service.createProvider({ ...provider, endpoint: 'https://example.test/v1' }));
  await service.createProvider(provider);
  const exported = await service.exportDefinitions();
  await assert.rejects(service.importDefinitions(exported));
  await assert.rejects(service.updateProvider(service.state().providers[0].id, { endpoint: 'https://example.test/v1' }));
  await service.deleteProvider(service.state().providers[0].id);
  await service.importDefinitions(exported);
  assert.equal(service.state().providers[0].hasCredentials, false);
  assert.deepEqual(service.state().providers[0].headerNames, []);
  await assert.rejects(service.importDefinitions({ providers: [{ ...exported.providers[0], id: 'other', code: 'B', credentialRef: 'stolen-ref' }], routes: [] }));
});
