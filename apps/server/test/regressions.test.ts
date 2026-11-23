import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { CredentialBundle, RuntimeSnapshot } from '@buddymux/contracts';
import { Repository } from '@buddymux/core/repository';
import { MemoryCredentialStore } from '@buddymux/core/credentials';
import { ManagementService } from '../src/service.ts';
import { loadLocalToken } from '../src/index.ts';

async function setup(t: any) {
  const dir = await mkdtemp(join(tmpdir(), 'buddymux-regression-'));
  const repo = new Repository(join(dir, 'state.db'));
  const store = new MemoryCredentialStore();
  const gate = () => {
    let release!: () => void;
    let entered!: (version: number) => void;
    const receipt = new Promise<void>(resolve => { release = resolve; });
    const waiting = new Promise<number>(resolve => { entered = resolve; });
    return { release, waiting, acknowledge: async (snapshot: RuntimeSnapshot) => { entered(snapshot.version); await receipt; } };
  };
  const start = gate(), apply = gate();
  let version: number | null = null;
  const gateway = {
    status: () => ({ state: version === null ? 'stopped' as const : 'running' as const, version, port: 12322, error: null }),
    start: async (snapshot: RuntimeSnapshot) => { await start.acknowledge(snapshot); version = snapshot.version; },
    apply: async (snapshot: RuntimeSnapshot) => { await apply.acknowledge(snapshot); version = snapshot.version; },
    stop: async () => { version = null; },
  };
  const service = new ManagementService(repo, store, gateway, 'demo', join(dir, 'models.json'), 'local-token', 'http://127.0.0.1:12345/v1');
  t.after(async () => { repo.close(); await rm(dir, { recursive: true, force: true }); });
  await service.createProvider({ code: 'A', name: 'A', endpoint: 'http://127.0.0.1:12345/v1', apiKey: 'old-secret' });
  return { service, repo, start, apply };
}

test('网关启动与自动应用分别等待自己的回执，排队保存不抢先推进 applied', { timeout: 5000 }, async t => {
  const { service, repo, start, apply } = await setup(t);
  const starting = service.startGateway();
  assert.equal(await start.waiting, 1);
  const saving = service.createProvider({ code: 'B', name: 'B', endpoint: 'http://127.0.0.1:12345/v1' });
  try {
    assert.deepEqual(repo.versions(), { saved: 1, applied: null, synced: null });
    start.release();
    assert.equal((await starting).versions.applied, 1);
    assert.equal(await apply.waiting, 2);
    assert.deepEqual(repo.versions(), { saved: 2, applied: 1, synced: null });
  } finally { start.release(); apply.release(); }
  assert.deepEqual((await saving).versions, { saved: 2, applied: 2, synced: null });
});

test('route patch 不接受 null/数组等非对象而误报保存成功', async t => {
  const { service, repo } = await setup(t);
  await service.createRoute({ providerId: service.state().providers[0].id, modelCode: 'model', upstreamModelId: 'model', name: 'model' });
  const before = repo.versions().saved;
  for (const input of [null, [], 'bad', 123]) await assert.rejects(service.updateRoute(service.state().routes[0].id, input));
  assert.equal(repo.versions().saved, before);
});

test('SQLite 保存失败清除新凭据引用，不破坏旧引用或业务定义', async t => {
  class Store extends MemoryCredentialStore {
    refs = new Set<string>();
    override async set(ref: string, value: CredentialBundle) { await super.set(ref, value); this.refs.add(ref); }
    override async delete(ref: string) { await super.delete(ref); this.refs.delete(ref); }
  }
  const dir = await mkdtemp(join(tmpdir(), 'buddymux-db-fail-'));
  const path = join(dir, 'state.db');
  const repo = new Repository(path);
  const store = new Store();
  const gateway = { status: () => ({ state: 'stopped', version: null, port: 12322, error: null }), start: async () => {}, apply: async () => {}, stop: async () => {} };
  const service = new ManagementService(repo, store, gateway, 'demo', join(dir, 'models.json'), 'local-token', 'http://127.0.0.1:12345/v1');
  t.after(async () => { repo.close(); await rm(dir, { recursive: true, force: true }); });
  await service.createProvider({ code: 'A', name: 'A', endpoint: 'http://127.0.0.1:12345/v1', apiKey: 'old-secret' });
  const before = repo.definitions();
  const connection = new DatabaseSync(path);
  connection.exec("CREATE TRIGGER fail_insert BEFORE INSERT ON providers BEGIN SELECT RAISE(ABORT, 'private-db-error'); END");
  connection.close();
  await assert.rejects(service.updateProvider(before.providers[0].id, { apiKey: 'new-secret' }));
  assert.deepEqual(repo.definitions(), before);
  assert.deepEqual([...store.refs], [before.providers[0].credentialRef]);
  assert.equal((await store.get(before.providers[0].credentialRef!))?.apiKey, 'old-secret');
});

test('本地 token 使用 installation 固定引用保持稳定，存储失败不降级', async () => {
  const store = new MemoryCredentialStore();
  const first = await loadLocalToken(store, 'install-one');
  assert.equal(await loadLocalToken(store, 'install-one'), first);
  assert.notEqual(await loadLocalToken(store, 'install-two'), first);
  const blocked = { get: async () => { throw new Error('private-keyring-error'); }, set: async () => {}, delete: async () => {} };
  await assert.rejects(loadLocalToken(blocked, 'id'), error => !String(error).includes('private-keyring-error'));
});
