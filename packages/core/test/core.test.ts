import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Definitions } from '../../contracts/src/index.ts';
import { MemoryCredentialStore, SystemCredentialStore } from '../src/credentials.ts';
import { Repository } from '../src/repository.ts';
import { buildSnapshot, resolveRoute } from '../src/routing.ts';
import { AppError, publicError } from '../src/errors.ts';

function definitions(): Definitions {
  const capabilities = { contextWindow: 128000, maxOutputTokens: 8192, inputModalities: ['text'], outputModalities: ['text'], tools: true, reasoning: false, reasoningEfforts: [], canDisableReasoning: false };
  return {
    providers: ['A', 'B'].map(code => ({ id: code, code, name: `供应商${code}`, endpoint: `https://${code.toLowerCase()}.example.test/v1`, protocol: 'chat' as const, enabled: true, credentialRef: `ref-${code}`, headerNames: ['x-version'], hasCredentials: true, uaAllowlist: [] })),
    routes: ['A', 'B'].map(code => ({ id: `r-${code}`, providerId: code, modelCode: 'shared', upstreamModelId: 'org/shared', name: `模型${code}`, alias: `${code}/shared`, enabled: true, capabilities: structuredClone(capabilities) })),
  };
}

async function memoryStore() {
  const store = new MemoryCredentialStore();
  await store.set('ref-A', { apiKey: 'key-A', headers: { 'x-version': '1' } });
  await store.set('ref-B', { apiKey: 'key-B', headers: { 'x-version': '2' } });
  return store;
}

test('相同上游 ID 按完整 alias 精确路由到不同 Provider', async () => {
  const snapshot = await buildSnapshot(definitions(), 4, 'gateway-secret', await memoryStore());
  assert.equal(resolveRoute(snapshot, 'A/shared').provider.credentials.apiKey, 'key-A');
  assert.equal(resolveRoute(snapshot, 'B/shared').provider.credentials.apiKey, 'key-B');
  assert.equal(resolveRoute(snapshot, 'A/shared').route.upstreamModelId, 'org/shared');
  assert.throws(() => resolveRoute(snapshot, 'a/shared'), { code: 'ROUTE_NOT_FOUND' });
  assert.throws(() => resolveRoute(snapshot, 'shared'), { code: 'ROUTE_NOT_FOUND' });
});

test('禁用路由或 Provider 不可推理', async () => {
  const defs = definitions();
  defs.routes[0].enabled = false;
  defs.providers[1].enabled = false;
  const snapshot = await buildSnapshot(defs, 1, 'token', await memoryStore());
  assert.throws(() => resolveRoute(snapshot, 'A/shared'), { code: 'ROUTE_DISABLED' });
  assert.throws(() => resolveRoute(snapshot, 'B/shared'), { code: 'PROVIDER_DISABLED' });
});

test('快照拥有独立拷贝且缺失凭据时拒绝应用', async () => {
  const defs = definitions();
  const store = await memoryStore();
  const snapshot = await buildSnapshot(defs, 3, 'token', store);
  defs.routes[0].upstreamModelId = 'changed';
  await store.set('ref-A', { apiKey: 'changed', headers: {} });
  assert.equal(snapshot.routes[0].upstreamModelId, 'org/shared');
  assert.equal(snapshot.providers[0].credentials.apiKey, 'key-A');
  await store.delete('ref-B');
  await assert.rejects(buildSnapshot(definitions(), 4, 'token', store), { code: 'CREDENTIALS_MISSING' });
});

test('禁用 Provider 不访问缺失或故障凭据库', async () => {
  const defs = definitions();
  defs.providers.forEach(provider => { provider.enabled = false; });
  const snapshot = await buildSnapshot(defs, 1, 'token', { get: async () => { throw new Error('不应读取禁用凭据'); }, set: async () => {}, delete: async () => {} });
  assert.deepEqual(snapshot.providers.map(provider => provider.credentials), [{ apiKey: '', headers: {} }, { apiKey: '', headers: {} }]);
  assert.throws(() => resolveRoute(snapshot, 'A/shared'), { code: 'PROVIDER_DISABLED' });
});

test('无凭据的兼容 Provider 可构造空凭据包', async () => {
  const defs = definitions();
  defs.providers = [{ ...defs.providers[0], credentialRef: null, hasCredentials: false, headerNames: [] }];
  defs.routes = [defs.routes[0]];
  assert.deepEqual((await buildSnapshot(defs, 1, 'token', new MemoryCredentialStore())).providers[0].credentials, { apiKey: '', headers: {} });
});

test('SQLite 重开保留定义、安装 ID 与彼此独立的三态版本且不存密钥', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'buddymux-core-'));
  const path = join(dir, 'state.sqlite');
  try {
    let repo = new Repository(path);
    assert.deepEqual(repo.versions(), { saved: 0, applied: null, synced: null });
    const id = repo.installationId();
    const savedDefinitions = definitions();
    savedDefinitions.providers[0].uaAllowlist = ['opencode', 'codex'];
    assert.equal(repo.replace(savedDefinitions), 1);
    repo.markApplied(1);
    assert.equal(repo.replace(savedDefinitions), 2);
    repo.markSynced(2);
    repo.close();
    repo = new Repository(path);
    assert.equal(repo.installationId(), id);
    assert.deepEqual(repo.versions(), { saved: 2, applied: 1, synced: 2 });
    assert.deepEqual(repo.definitions(), savedDefinitions);
    repo.close();
    assert.equal((await readFile(path)).includes(Buffer.from('key-A')), false);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('SQLite 自动迁移 published 旧列并补充 protocol，迁移前生成 0600 备份', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'buddymux-migrate-'));
  const path = join(dir, 'state.sqlite');
  try {
    const raw = new DatabaseSync(path);
    raw.exec(`
      CREATE TABLE state (id INTEGER PRIMARY KEY CHECK(id=1), saved INTEGER NOT NULL, applied INTEGER, synced INTEGER, installation_id TEXT NOT NULL);
      CREATE TABLE providers (id TEXT PRIMARY KEY NOT NULL, code TEXT NOT NULL UNIQUE, name TEXT NOT NULL, endpoint TEXT NOT NULL, enabled INTEGER NOT NULL CHECK(enabled IN (0,1)), credential_ref TEXT, header_names TEXT NOT NULL CHECK(json_valid(header_names)), has_credentials INTEGER NOT NULL CHECK(has_credentials IN (0,1)), position INTEGER NOT NULL);
      CREATE TABLE routes (id TEXT PRIMARY KEY NOT NULL, provider_id TEXT NOT NULL REFERENCES providers(id), model_code TEXT NOT NULL, upstream_model_id TEXT NOT NULL, name TEXT NOT NULL, alias TEXT NOT NULL UNIQUE, enabled INTEGER NOT NULL CHECK(enabled IN (0,1)), published INTEGER NOT NULL CHECK(published IN (0,1)), capabilities TEXT NOT NULL CHECK(json_valid(capabilities)), position INTEGER NOT NULL);
      INSERT INTO state(id,saved,installation_id) VALUES(1,3,'installation-a');
      INSERT INTO providers(id,code,name,endpoint,enabled,credential_ref,header_names,has_credentials,position) VALUES('p','A','研究上游','https://a.example.test/v1',1,NULL,'[]',0,0);
    `);
    raw.prepare('INSERT INTO routes(id,provider_id,model_code,upstream_model_id,name,alias,enabled,published,capabilities,position) VALUES(?,?,?,?,?,?,?,?,?,?)').run('r', 'p', 'shared', 'org/shared', '模型', 'A/shared', 1, 0, JSON.stringify({ contextWindow: 128000 }), 0);
    raw.close();

    const repo = new Repository(path);
    try {
      const state = repo.definitions();
      assert.equal(state.providers[0].protocol, 'chat');
      assert.deepEqual(state.providers[0].uaAllowlist, []);
      assert.deepEqual(repo.versions(), { saved: 3, applied: null, synced: null });
      assert.equal('published' in state.routes[0], false);
      assert.equal(state.routes[0].enabled, true);
    } finally { repo.close(); }
    const check = new DatabaseSync(path);
    try {
      assert.equal(check.prepare('PRAGMA table_info(routes)').all().some((column: any) => column.name === 'published'), false);
      const providerColumns = check.prepare('PRAGMA table_info(providers)').all().map((column: any) => column.name);
      assert.equal(providerColumns.includes('protocol'), true);
      assert.equal(providerColumns.includes('ua_allowlist'), true);
    } finally { check.close(); }
    const backups = (await readdir(dir)).filter(name => name.startsWith('state.sqlite.backup-'));
    assert.equal(backups.length, 1);
    assert.equal((await stat(join(dir, backups[0]))).mode & 0o777, 0o600);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('SQLite 同时保留历史扁平能力与新记录来源', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'buddymux-capabilities-'));
  const path = join(dir, 'state.sqlite');
  try {
    const defs = definitions();
    const legacy = structuredClone(defs.routes[0]);
    defs.routes[1].capabilitySources = { tools: 'catalog', reasoning: 'upstream', reasoningEfforts: 'unknown' };
    const repo = new Repository(path);
    try { assert.equal(repo.replace(defs), 1); }
    finally { repo.close(); }
    const reopened = new Repository(path);
    try {
      assert.deepEqual(reopened.versions(), { saved: 1, applied: null, synced: null });
      assert.deepEqual(reopened.definitions().routes[0], legacy);
      assert.deepEqual(reopened.definitions().routes[1], defs.routes[1]);
    } finally { reopened.close(); }
    const raw = new DatabaseSync(path);
    try {
      const rows = raw.prepare('SELECT capabilities FROM routes ORDER BY position').all();
      assert.deepEqual(JSON.parse(rows[0].capabilities as string), legacy.capabilities);
      assert.deepEqual(JSON.parse(rows[1].capabilities as string), { capabilities: defs.routes[1].capabilities, capabilitySources: defs.routes[1].capabilitySources });
    } finally { raw.close(); }
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('SQLite 业务表可直接查询 Provider 与路由且只有凭据引用没有秘密列', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'buddymux-tables-'));
  const path = join(dir, 'state.sqlite');
  try {
    const repo = new Repository(path);
    repo.replace(definitions());
    repo.close();
    const database = new DatabaseSync(path);
    try {
      const providers = database.prepare('SELECT id,code,endpoint,credential_ref,header_names FROM providers ORDER BY position').all();
      assert.deepEqual(providers.map(row => ({ ...row })), [
        { id: 'A', code: 'A', endpoint: 'https://a.example.test/v1', credential_ref: 'ref-A', header_names: '["x-version"]' },
        { id: 'B', code: 'B', endpoint: 'https://b.example.test/v1', credential_ref: 'ref-B', header_names: '["x-version"]' },
      ]);
      const routes = database.prepare('SELECT id,provider_id,alias,upstream_model_id,capabilities FROM routes ORDER BY position').all();
      assert.deepEqual(routes.map(row => [row.id, row.provider_id, row.alias, row.upstream_model_id]), [['r-A', 'A', 'A/shared', 'org/shared'], ['r-B', 'B', 'B/shared', 'org/shared']]);
      assert.equal(JSON.parse(routes[0].capabilities as string).contextWindow, 128000);
      const columns = database.prepare('PRAGMA table_info(providers)').all().map(row => row.name);
      assert.equal(columns.some(column => ['apiKey', 'api_key', 'headers', 'credentials'].includes(column as string)), false);
      const contents = JSON.stringify(database.prepare('SELECT * FROM providers').all()) + JSON.stringify(database.prepare('SELECT * FROM routes').all());
      assert.equal(contents.includes('key-A'), false);
      assert.equal(contents.includes('gateway-secret'), false);
      assert.throws(() => database.prepare('INSERT INTO providers SELECT * FROM providers WHERE id=?').run('A'));
      const foreignKeys = database.prepare('PRAGMA foreign_key_list(routes)').all();
      assert.ok(foreignKeys.some(row => row.table === 'providers' && row.from === 'provider_id' && row.to === 'id'));
    } finally { database.close(); }
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('旧开发 JSON 数据库格式明确拒绝而不静默丢弃定义', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'buddymux-old-db-'));
  const path = join(dir, 'old.sqlite');
  try {
    const database = new DatabaseSync(path);
    database.exec('CREATE TABLE state(id INTEGER PRIMARY KEY, definitions TEXT NOT NULL, saved INTEGER NOT NULL, applied INTEGER, synced INTEGER, installation_id TEXT NOT NULL)');
    database.prepare('INSERT INTO state(id,definitions,saved,installation_id) VALUES(1,?,1,?)').run(JSON.stringify(definitions()), 'old-installation');
    database.close();
    assert.throws(() => new Repository(path), { code: 'UNSUPPORTED_DATABASE_FORMAT' });
    const verify = new DatabaseSync(path);
    try { assert.equal((verify.prepare('SELECT definitions FROM state WHERE id=1').get())!.definitions, JSON.stringify(definitions())); }
    finally { verify.close(); }
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('新数据库目录为 0700 且 SQLite 文件为 0600', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'buddymux-permissions-'));
  const parent = join(dir, 'private-state');
  try {
    const repo = new Repository(join(parent, 'state.sqlite'));
    repo.close();
    assert.equal((await stat(parent)).mode & 0o777, 0o700);
    assert.equal((await stat(join(parent, 'state.sqlite'))).mode & 0o777, 0o600);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('无效、重复或失联定义不改变已提交状态与 saved 版本', () => {
  const repo = new Repository(':memory:');
  try {
    repo.replace(definitions());
    const cases = [
      (d: Definitions) => { d.providers[1].code = 'A'; },
      (d: Definitions) => { d.routes[1].id = d.routes[0].id; },
      (d: Definitions) => { d.routes[0].providerId = 'absent'; },
      (d: Definitions) => { d.routes[0].alias = 'B/shared'; },
      (d: Definitions) => { d.routes[0].capabilities.contextWindow = -1; },
    ];
    for (const change of cases) {
      const candidate = definitions();
      change(candidate);
      assert.throws(() => repo.replace(candidate), { code: 'INVALID_DEFINITIONS' });
      assert.equal(repo.versions().saved, 1);
      assert.deepEqual(repo.definitions(), definitions());
    }
    assert.throws(() => repo.markApplied(2), { code: 'INVALID_VERSION' });
    assert.throws(() => repo.markSynced(-1), { code: 'INVALID_VERSION' });
  } finally { repo.close(); }
});

test('同一 Provider ID 的稳定 code 不可改变', () => {
  const repo = new Repository(':memory:');
  try {
    repo.replace(definitions());
    const changed = definitions();
    changed.providers[0].code = 'renamed';
    changed.routes[0].alias = 'renamed/shared';
    assert.throws(() => repo.replace(changed), { code: 'PROVIDER_CODE_IMMUTABLE' });
    assert.equal(repo.versions().saved, 1);
  } finally { repo.close(); }
});

test('内存凭据读写拷贝隔离且删除后返回 null', async () => {
  const store = new MemoryCredentialStore();
  const bundle = { apiKey: 'private', headers: { 'x-key': 'private-header' } };
  await store.set('ref', bundle);
  bundle.headers['x-key'] = 'modified';
  const read = (await store.get('ref'))!;
  assert.equal(read.headers['x-key'], 'private-header');
  read.apiKey = 'modified';
  assert.equal((await store.get('ref'))!.apiKey, 'private');
  await store.delete('ref');
  assert.equal(await store.get('ref'), null);
});

test('系统凭据适配只在操作时加载且初始化失败绝不内存降级', async () => {
  const store = new SystemCredentialStore({ load: async () => { throw new Error('secret native detail'); } });
  await assert.rejects(store.get('ref'), { code: 'CREDENTIAL_STORE_UNAVAILABLE', message: '系统凭据库不可用' });
  await assert.rejects(store.set('ref', { apiKey: 'secret', headers: {} }), { code: 'CREDENTIAL_STORE_UNAVAILABLE' });
});

test('系统凭据 Entry 使用独立引用及 Linux Secret Service 且删除可观察', async () => {
  const values = new Map<string, string>();
  class Entry {
    private readonly key: string;
    constructor(service: string, ref: string, options?: { linux?: { store?: string } }) {
      if (options?.linux?.store !== 'secret-service') throw new Error('必须固定持久化后端');
      this.key = `${service}:${ref}`;
    }
    getPassword() { return values.get(this.key) ?? null; }
    setPassword(value: string) { values.set(this.key, value); }
    deletePassword() { return values.delete(this.key); }
  }
  const store = new SystemCredentialStore({ service: 'test-only', platform: 'linux', load: async () => ({ Entry }) as never });
  await store.set('one', { apiKey: 'secret-one', headers: { 'x-version': '2' } });
  await store.set('two', { apiKey: 'secret-two', headers: {} });
  assert.deepEqual(await store.get('one'), { apiKey: 'secret-one', headers: { 'x-version': '2' } });
  assert.equal((await store.get('two'))!.apiKey, 'secret-two');
  await store.delete('one');
  assert.equal(await store.get('one'), null);
  assert.equal((await store.get('two'))!.apiKey, 'secret-two');
  values.set('test-only:corrupted', 'not-json');
  await assert.rejects(store.get('corrupted'), { code: 'CREDENTIAL_STORE_UNAVAILABLE' });
});

test('公开错误只返回稳定文案，不包含未知异常、路径或秘密', () => {
  assert.deepEqual(publicError(new Error('/private/secret token=abcd')), { error: { code: 'INTERNAL_ERROR', message: '操作失败，请重试' } });
  assert.deepEqual(publicError(new AppError('ROUTE_NOT_FOUND', '模型路由不存在', 404)), { error: { code: 'ROUTE_NOT_FOUND', message: '模型路由不存在' } });
});

test('仅归属冲突的白名单详情可公开，原始配置和 owner 不透传', () => {
  const details = { kind: 'model_ownership_conflict', scope: 'duplicate_id', conflicts: [{ id: 'A/model', reason: 'missing_owner' }] } as const;
  const error = new AppError('CONFIG_CONFLICT', '归属冲突', 409, { ...details, conflicts: [...details.conflicts] });
  assert.deepEqual(publicError(error).error.details, details);
  const unsafe = { ...details, apiKey: 'secret-fixture', buddyMuxOwner: 'private-owner' };
  assert.equal(publicError(new AppError('CONFIG_CONFLICT', '归属冲突', 409, unsafe as any)).error.details, undefined);
  assert.equal(publicError(new AppError('OTHER_ERROR', '其他错误', 400, error.details)).error.details, undefined);
});
