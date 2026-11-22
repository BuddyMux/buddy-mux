import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as contracts from '../../contracts/src/index.ts';
import type { ClientTarget, Definitions } from '../../contracts/src/index.ts';
import { Repository } from '../src/repository.ts';

function definitions(): Definitions {
  return contracts.definitionsSchema.parse({
    providers: [{ id: 'p', code: 'P', name: '供应商', endpoint: 'https://provider.example.test/v1', enabled: true, credentialRef: null, headerNames: [], hasCredentials: false, uaAllowlist: [] }],
    routes: ['one', 'two'].map(id => ({ id, providerId: 'p', modelCode: id, upstreamModelId: id, name: id, alias: `P/${id}`, enabled: true })),
  });
}

function target(path = '/isolated/codebuddy/models.json'): ClientTarget {
  return {
    id: 'codebuddy-test', name: 'CodeBuddy', tool: 'codebuddy-cn', path,
    owner: 'target-owner', revision: 3, selection: { mode: 'selected', routeIds: ['one', 'two'] },
    receipt: { projectionHash: 'projection-digest', models: [{ id: 'P/one', providerId: 'p' }], writtenAt: '2026-11-21T00:00:00.000Z', backupPath: null },
    legacySyncedVersion: null,
  };
}

function legacyDatabase(path: string): void {
  const database = new DatabaseSync(path);
  try {
    database.exec(`
      CREATE TABLE state (id INTEGER PRIMARY KEY CHECK(id=1), saved INTEGER NOT NULL, applied INTEGER, synced INTEGER, installation_id TEXT NOT NULL);
      CREATE TABLE providers (id TEXT PRIMARY KEY NOT NULL, code TEXT NOT NULL UNIQUE, name TEXT NOT NULL, endpoint TEXT NOT NULL, protocol TEXT NOT NULL DEFAULT 'chat', enabled INTEGER NOT NULL CHECK(enabled IN (0,1)), credential_ref TEXT, header_names TEXT NOT NULL CHECK(json_valid(header_names)), has_credentials INTEGER NOT NULL CHECK(has_credentials IN (0,1)), position INTEGER NOT NULL, ua_allowlist TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(ua_allowlist)));
      CREATE TABLE routes (id TEXT PRIMARY KEY NOT NULL, provider_id TEXT NOT NULL REFERENCES providers(id), model_code TEXT NOT NULL, upstream_model_id TEXT NOT NULL, name TEXT NOT NULL, alias TEXT NOT NULL UNIQUE, enabled INTEGER NOT NULL CHECK(enabled IN (0,1)), capabilities TEXT NOT NULL CHECK(json_valid(capabilities)), position INTEGER NOT NULL);
      INSERT INTO state(id,saved,applied,synced,installation_id) VALUES(1,7,6,5,'legacy-owner');
    `);
  } finally { database.close(); }
}

test('客户端目标合同区分输入和持久化元数据，更新不接收路径或工具', () => {
  const input = { name: 'CodeBuddy', tool: 'codebuddy-cn', path: '/isolated/models.json', selection: { mode: 'selected' } };
  assert.deepEqual(contracts.clientTargetInputSchema.parse(input).selection, { mode: 'selected', routeIds: [] });
  assert.equal(contracts.clientTargetInputSchema.safeParse({ ...input, path: '' }).success, false);
  assert.equal(contracts.clientTargetInputSchema.safeParse({ ...input, tool: 'unknown' }).success, false);
  assert.equal(contracts.clientTargetInputSchema.safeParse({ ...input, token: 'not-allowed' }).success, false);
  assert.deepEqual(contracts.clientTargetUpdateSchema.parse({ name: '重命名' }), { name: '重命名' });
  for (const field of [{ path: '/other/models.json' }, { tool: 'workbuddy' }, { receipt: null }, { owner: 'other' }]) {
    assert.equal(contracts.clientTargetUpdateSchema.safeParse(field).success, false);
  }
  assert.deepEqual(contracts.clientTargetSchema.parse(target()), target());
  assert.equal(contracts.clientTargetSchema.safeParse({ ...target(), revision: 0 }).success, false);
  for (const secret of [{ token: 'secret' }, { apiKey: 'secret' }, { keys: ['secret'] }]) {
    assert.equal(contracts.clientTargetSchema.safeParse({ ...target(), receipt: { ...target().receipt, ...secret } }).success, false);
  }
  assert.equal(contracts.clientTargetSchema.safeParse({ ...target(), receipt: { ...target().receipt, models: [{ id: 'P/one', providerId: 'p', apiKey: 'secret' }] } }).success, false);
});

test('现有数据库升级前仅备份一次，旧目标保留 owner、水位且不接触客户端路径', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'buddymux-target-migrate-'));
  const path = join(dir, 'state.sqlite');
  const clientPath = join(dir, 'missing-client-directory', 'models.json');
  try {
    legacyDatabase(path);
    let repository = new Repository(path);
    try {
      assert.deepEqual(repository.targets(), []);
      repository.initializeLegacyTarget(clientPath);
      assert.deepEqual(repository.targets(), [{
        id: 'workbuddy-default', name: 'WorkBuddy', tool: 'workbuddy', path: clientPath,
        owner: 'legacy-owner', revision: 1, selection: { mode: 'all', routeIds: [] }, receipt: null, legacySyncedVersion: 5,
      }]);
      repository.saveTarget({ ...repository.targets()[0], name: '保留的目标名称', revision: 2, receipt: target().receipt });
      repository.initializeLegacyTarget(join(dir, 'must-not-replace.json'));
      assert.equal(repository.targets()[0].path, clientPath);
      assert.equal(repository.targets()[0].name, '保留的目标名称');
      assert.equal(repository.targets()[0].revision, 2);
      assert.deepEqual(repository.targets()[0].receipt, target().receipt);
      assert.deepEqual(repository.versions(), { saved: 7, applied: 6, synced: 5 });
    } finally { repository.close(); }
    const backups = (await readdir(dir)).filter(name => name.startsWith('state.sqlite.backup-'));
    assert.equal(backups.length, 1);
    assert.equal((await stat(join(dir, backups[0]))).mode & 0o777, 0o600);
    const backup = new DatabaseSync(join(dir, backups[0]), { readOnly: true });
    try {
      assert.equal(backup.prepare("SELECT count(*) AS count FROM sqlite_master WHERE name='client_targets'").get()!.count, 0);
      assert.equal(backup.prepare('SELECT installation_id FROM state WHERE id=1').get()!.installation_id, 'legacy-owner');
    } finally { backup.close(); }
    await assert.rejects(stat(join(dir, 'missing-client-directory')), { code: 'ENOENT' });
    repository = new Repository(path);
    try {
      repository.initializeLegacyTarget(join(dir, 'different.json'));
      assert.equal(repository.targets()[0].path, clientPath);
      assert.equal(repository.targets()[0].owner, 'legacy-owner');
      assert.equal(repository.targets()[0].legacySyncedVersion, 5);
    } finally { repository.close(); }
    assert.equal((await readdir(dir)).filter(name => name.startsWith('state.sqlite.backup-')).length, 1);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('初始化不读取指向非客户端数据的路径，首次新库无需备份', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'buddymux-target-no-io-'));
  const path = join(dir, 'state.sqlite');
  try {
    const repository = new Repository(path);
    try {
      repository.initializeLegacyTarget(path);
      assert.equal(repository.targets()[0].path, path);
      assert.equal(repository.targets()[0].owner, repository.installationId());
      assert.equal(repository.targets()[0].legacySyncedVersion, null);
      assert.deepEqual(repository.versions(), { saved: 0, applied: null, synced: null });
      assert.deepEqual(repository.definitions(), { providers: [], routes: [] });
    } finally { repository.close(); }
    assert.equal((await readdir(dir)).filter(name => name.startsWith('state.sqlite.backup-')).length, 0);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('退出全部目标后重开不会从旧路径重新认领', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'buddymux-target-detach-'));
  const path = join(dir, 'state.sqlite');
  try {
    let repository = new Repository(path);
    try {
      repository.initializeLegacyTarget(join(dir, 'models.json'));
      repository.deleteTarget('workbuddy-default');
      repository.deleteTarget('absent');
      assert.deepEqual(repository.targets(), []);
    } finally { repository.close(); }
    repository = new Repository(path);
    try {
      repository.initializeLegacyTarget(join(dir, 'models.json'));
      assert.deepEqual(repository.targets(), []);
      assert.equal(repository.versions().saved, 0);
    } finally { repository.close(); }
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('目标保存是独立 upsert，重开保留回执且目标元数据不进入 definitions', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'buddymux-target-persist-'));
  const path = join(dir, 'state.sqlite');
  try {
    let repository = new Repository(path);
    try {
      repository.replace(definitions());
      const original = repository.definitions();
      repository.saveTarget(target(join(dir, 'models.json')));
      repository.saveTarget({ ...target(join(dir, 'models.json')), name: '新显示名', revision: 4 });
      assert.equal(repository.targets().length, 1);
      assert.equal(repository.targets()[0].revision, 4);
      assert.deepEqual(repository.definitions(), original);
      assert.deepEqual(repository.versions(), { saved: 1, applied: null, synced: null });
      const returned = repository.targets()[0];
      returned.selection.routeIds.push('mutated');
      assert.deepEqual(repository.targets()[0].selection.routeIds, ['one', 'two']);
      assert.throws(() => repository.saveTarget({ ...target(), receipt: { ...target().receipt!, token: 'secret' } } as ClientTarget));
      assert.equal(repository.targets()[0].name, '新显示名');
      assert.equal(JSON.stringify(repository.definitions()).includes('projection-digest'), false);
      assert.equal(contracts.definitionsSchema.safeParse({ ...original, targets: repository.targets() }).success, false);
    } finally { repository.close(); }
    repository = new Repository(path);
    try {
      assert.deepEqual(repository.targets(), [{ ...target(join(dir, 'models.json')), name: '新显示名', revision: 4 }]);
      assert.equal(repository.versions().saved, 1);
    } finally { repository.close(); }
    const raw = new DatabaseSync(path);
    try {
      const payload = raw.prepare('SELECT payload FROM client_targets').get()!.payload as string;
      assert.deepEqual(JSON.parse(payload), { ...target(join(dir, 'models.json')), name: '新显示名', revision: 4 });
      assert.equal(raw.prepare('PRAGMA foreign_key_list(client_targets)').all().length, 0);
    } finally { raw.close(); }
    assert.equal((await readFile(path)).includes(Buffer.from('secret')), false);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('首次迁移失败不记录初始化标记，修正后仍可创建旧目标', () => {
  const repository = new Repository(':memory:');
  try {
    assert.throws(() => repository.initializeLegacyTarget(''));
    assert.deepEqual(repository.targets(), []);
    repository.initializeLegacyTarget('/isolated/workbuddy/models.json');
    assert.equal(repository.targets().length, 1);
    assert.equal(repository.targets()[0].path, '/isolated/workbuddy/models.json');
    assert.equal(repository.versions().saved, 0);
  } finally { repository.close(); }
});

test('replace 中途出错回滚目标裁剪、定义与版本', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'buddymux-target-rollback-'));
  const path = join(dir, 'state.sqlite');
  try {
    const repository = new Repository(path);
    try {
      repository.replace(definitions());
      repository.saveTarget(target());
      const raw = new DatabaseSync(path);
      try {
        raw.exec(`CREATE TRIGGER reject_version BEFORE UPDATE OF saved ON state BEGIN SELECT RAISE(ABORT, '拒绝版本更新'); END`);
      } finally { raw.close(); }
      const changed = definitions();
      changed.routes = [changed.routes[1]];
      assert.throws(() => repository.replace(changed));
      assert.deepEqual(repository.targets(), [target()]);
      assert.deepEqual(repository.definitions(), definitions());
      assert.deepEqual(repository.versions(), { saved: 1, applied: null, synced: null });
    } finally { repository.close(); }
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('replace 整表重建与启停保留目标选择，只裁剪真正删除的路由并递增受影响 revision', () => {
  const repository = new Repository(':memory:');
  try {
    repository.replace(definitions());
    repository.saveTarget(target());
    repository.saveTarget({ ...target(), id: 'all-target', selection: { mode: 'all', routeIds: [] }, revision: 9 });
    const disabled = definitions();
    disabled.providers[0].enabled = false;
    disabled.routes[0].enabled = false;
    repository.replace(disabled);
    assert.deepEqual(repository.targets().find(item => item.id === 'codebuddy-test'), target());
    const deleted = definitions();
    deleted.routes = [deleted.routes[1]];
    repository.replace(deleted);
    assert.deepEqual(repository.targets().find(item => item.id === 'codebuddy-test'), { ...target(), selection: { mode: 'selected', routeIds: ['two'] }, revision: 4 });
    assert.equal(repository.targets().find(item => item.id === 'all-target')!.revision, 9);
    repository.replace(deleted);
    assert.equal(repository.targets().find(item => item.id === 'codebuddy-test')!.revision, 4);
    assert.deepEqual(repository.targets().find(item => item.id === 'codebuddy-test')!.receipt, target().receipt);
    const invalid = structuredClone(deleted);
    invalid.providers[0].code = 'changed';
    invalid.routes[0].alias = 'changed/two';
    assert.throws(() => repository.replace(invalid), { code: 'PROVIDER_CODE_IMMUTABLE' });
    assert.deepEqual(repository.targets().find(item => item.id === 'codebuddy-test')!.selection.routeIds, ['two']);
    assert.equal(repository.versions().saved, 4);
  } finally { repository.close(); }
});
