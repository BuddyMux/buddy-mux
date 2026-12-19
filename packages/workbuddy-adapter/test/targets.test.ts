import assert from 'node:assert/strict';
import test from 'node:test';
import { link, mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { RuntimeSnapshot } from '../../contracts/src/index.ts';
import { createToolEntries, inspectTargetConfig } from '../src/index.ts';
import { commitTargetConfig } from '../src/targets.ts';

const owner = 'target-test-owner';
const token = 'local-secret-token';

function snapshot(): RuntimeSnapshot {
  const capabilities = { contextWindow: 32000, maxOutputTokens: 2048, inputModalities: ['text', 'image'], outputModalities: ['text'], tools: false, reasoning: true, reasoningEfforts: ['low', 'high'], canDisableReasoning: false };
  const capabilitySources = {
    contextWindow: 'catalog', maxOutputTokens: 'catalog', inputModalities: 'catalog', outputModalities: 'catalog',
    tools: 'manual', reasoning: 'manual', reasoningEfforts: 'manual', canDisableReasoning: 'manual',
  } as const;
  return {
    version: 1,
    token,
    providers: [{ id: 'provider', code: 'A', name: 'Upstream', endpoint: 'https://upstream.test/v1', protocol: 'chat', enabled: true, credentialRef: 'ref', headerNames: [], hasCredentials: false, credentials: { apiKey: 'fixture-api-key', headers: {} } }],
    routes: [{ id: 'route', providerId: 'provider', modelCode: 'model', upstreamModelId: 'org/model', alias: 'A/model', name: 'Model', enabled: true, capabilities, capabilitySources }],
  };
}

async function fixture(t: test.TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'buddymux-targets-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return { dir, path: join(dir, 'models.json') };
}

test('CodeBuddy 投影不污染 WorkBuddy 投影且保留已知 false 能力', () => {
  const snapshotValue = snapshot();
  const workbuddy = createToolEntries('workbuddy', snapshotValue, owner, 'http://127.0.0.1:18081');
  const codebuddy = createToolEntries('codebuddy-cn', snapshotValue, owner, 'http://127.0.0.1:18081');
  assert.equal(workbuddy[0].vendor, 'Upstream');
  assert.ok('thinkingLevelMap' in workbuddy[0]);
  assert.ok('buddyMuxCapabilities' in workbuddy[0]);
  assert.equal(codebuddy[0].vendor, 'user');
  for (const key of ['thinkingLevelMap', 'buddyMuxCapabilities', 'api', 'onlyReasoning']) assert.equal(Object.hasOwn(codebuddy[0], key), false, key);
  assert.equal(codebuddy[0].supportsToolCall, false);
  assert.equal(codebuddy[0].supportsReasoning, true);
  assert.deepEqual(codebuddy[0].reasoning, { supportedEfforts: ['low', 'high'], defaultEffort: 'high', canDisableThinking: false });
  assert.equal(workbuddy[0].vendor, 'Upstream');
  assert.equal(JSON.stringify(codebuddy).includes('local-secret-token'), true);
});

test('来源缺失按未知处理，不把占位布尔值写进工具投影', () => {
  const snapshotValue = snapshot();
  delete snapshotValue.routes[0].capabilitySources;
  const [workbuddy] = createToolEntries('workbuddy', snapshotValue, owner, 'http://127.0.0.1:18081');
  const [codebuddy] = createToolEntries('codebuddy-cn', snapshotValue, owner, 'http://127.0.0.1:18081');
  for (const key of ['supportsToolCall', 'supportsReasoning', 'maxInputTokens', 'thinkingLevelMap']) {
    assert.equal(Object.hasOwn(workbuddy, key), false, key);
    assert.equal(Object.hasOwn(codebuddy, key), false, key);
  }
  assert.deepEqual(workbuddy.buddyMuxCapabilities, {});
  assert.equal(Object.hasOwn(codebuddy, 'buddyMuxCapabilities'), false);
});

test('inspect 只读并报告 own entry 的 alias diff，保留未知字段和 availableModels', async t => {
  const { dir, path } = await fixture(t);
  const current = {
    future: { keep: true },
    models: [
      { id: 'A/keep', name: 'Keep', vendor: 'user', apiKey: 'secret-in-existing-file', buddyMuxOwner: owner, custom: { color: 'blue' } },
      { id: 'A/change', buddyMuxOwner: owner, vendor: 'old', futureModelField: 3 },
      { id: 'A/remove', buddyMuxOwner: owner },
      { id: 'external', custom: true },
    ],
    availableModels: ['A/remove', 'external'],
  };
  const original = `${JSON.stringify(current)}\n`;
  await writeFile(path, original);
  const entries = [
    { id: 'A/keep', name: 'Keep', vendor: 'user', apiKey: 'secret-in-existing-file', buddyMuxOwner: owner },
    { id: 'A/change', name: 'Change', vendor: 'user', apiKey: 'another-secret', buddyMuxOwner: owner },
    { id: 'A/add', name: 'Add', vendor: 'user', apiKey: token, buddyMuxOwner: owner },
  ];
  const preview = await inspectTargetConfig(path, entries, owner);
  assert.equal(preview.exists, true);
  assert.equal(preview.baselineHash?.length, 64);
  assert.equal(preview.outputHash.length, 64);
  assert.deepEqual(preview.added, ['A/add']);
  assert.deepEqual(preview.removed, ['A/remove']);
  assert.deepEqual(preview.updated, ['A/change']);
  assert.deepEqual(preview.unchanged, ['A/keep']);
  assert.equal(preview.changed, true);
  assert.equal(JSON.stringify(preview).includes('secret'), false);
  assert.equal(JSON.stringify(preview).includes(token), false);
  assert.equal(await readFile(path, 'utf8'), original);
  assert.deepEqual(await readdir(dir), ['models.json']);
});

test('不含 models 的对象配置可安全预览并检测白名单投影变化', async t => {
  const { path } = await fixture(t);
  const entries = [{ id: 'A/model', name: 'Model', vendor: 'user', apiKey: token, buddyMuxOwner: owner }];
  await writeFile(path, JSON.stringify({ future: true, availableModels: ['external'] }));
  const preview = await inspectTargetConfig(path, entries, owner);
  assert.deepEqual(preview.added, ['A/model']);
  assert.equal(preview.changed, true);
  await writeFile(path, JSON.stringify({ future: true, models: entries, availableModels: ['external', 'A/model'] }));
  const unchanged = await inspectTargetConfig(path, entries, owner);
  assert.equal(unchanged.changed, false);
});

test('inspect 输出 hash 覆盖保留未知字段后的整文件投影', async t => {
  const { path } = await fixture(t);
  const entries = createToolEntries('codebuddy-cn', snapshot(), owner, 'http://127.0.0.1:18081');
  await writeFile(path, JSON.stringify({ unrelated: { x: 1 }, models: [{ id: 'elsewhere', extra: 'kept' }] }));
  const first = await inspectTargetConfig(path, entries, owner);
  await writeFile(path, JSON.stringify({ unrelated: { x: 2 }, models: [{ id: 'elsewhere', extra: 'kept' }] }));
  const second = await inspectTargetConfig(path, entries, owner);
  assert.notEqual(first.outputHash, second.outputHash);
});

test('无 models 的对象配置可预览并保留未知顶层属性', async t => {
  const { path } = await fixture(t);
  const original = JSON.stringify({ custom: { keep: true } });
  await writeFile(path, original);
  const preview = await inspectTargetConfig(path, [], owner);
  assert.equal(preview.changed, true);
  assert.deepEqual(preview.added, []);
  assert.deepEqual(preview.removed, []);
  assert.deepEqual(preview.updated, []);
  assert.deepEqual(preview.unchanged, []);
  assert.equal(await readFile(path, 'utf8'), original);
});

test('availableModels 变更会标记 changed，即使 own entry 未变', async t => {
  const { path } = await fixture(t);
  const entry = { id: 'A/model', name: 'Model', apiKey: token, buddyMuxOwner: owner };
  await writeFile(path, JSON.stringify({ models: [entry], availableModels: ['elsewhere'] }));
  const preview = await inspectTargetConfig(path, [entry], owner);
  assert.deepEqual(preview.unchanged, ['A/model']);
  assert.equal(preview.changed, true);
});

test('空文件和 BOM 空白采用首启语义，预览不落盘', async t => {
  const { dir, path } = await fixture(t);
  await writeFile(path, '\uFEFF  \n\t');
  const preview = await inspectTargetConfig(path, [], owner);
  assert.equal(preview.exists, true);
  assert.equal(preview.changed, false);
  assert.equal(preview.baselineHash?.length, 64);
  assert.equal(await readFile(path, 'utf8'), '\uFEFF  \n\t');
  assert.deepEqual(await readdir(dir), ['models.json']);
});

test('无效 JSON 与同名非 owner 条目在预览时拒绝', async t => {
  const { path } = await fixture(t);
  const entries = [{ id: 'A/model', buddyMuxOwner: owner }];
  await writeFile(path, 'not-json');
  await assert.rejects(inspectTargetConfig(path, entries, owner), { code: 'INVALID_CONFIG' });
  await writeFile(path, JSON.stringify({ models: [{ id: 'A/model', buddyMuxOwner: 'other-owner' }] }));
  await assert.rejects(inspectTargetConfig(path, entries, owner), { code: 'CONFIG_CONFLICT' });
});

test('历史归属变化的预览和清理均报告具体模型，不写文件或泄露秘密', async t => {
  const { dir, path } = await fixture(t);
  const original = JSON.stringify({ models: [
    { id: 'A/missing', apiKey: 'existing-secret-fixture' },
    { id: 'B/foreign', buddyMuxOwner: 'private-foreign-owner' },
  ] });
  await writeFile(path, original);
  for (const entries of [[], [{ id: 'A/missing', buddyMuxOwner: owner }]]) {
    await assert.rejects(inspectTargetConfig(path, entries, owner, ['A/missing', 'B/foreign']), (error: any) => {
      assert.equal(error.code, 'CONFIG_CONFLICT');
      assert.deepEqual(error.details, { kind: 'model_ownership_conflict', scope: 'managed_history', conflicts: [
        { id: 'A/missing', reason: 'missing_owner' }, { id: 'B/foreign', reason: 'different_owner' },
      ] });
      assert.doesNotMatch(JSON.stringify(error.details), /existing-secret|private-foreign|apiKey/);
      return true;
    });
  }
  assert.equal(await readFile(path, 'utf8'), original);
  assert.deepEqual(await readdir(dir), ['models.json']);
});

test('commit 外部摘要不匹配时拒绝并保留外部编辑', async t => {
  const { path } = await fixture(t);
  const entries = [{ id: 'A/model', name: 'Model', apiKey: token, buddyMuxOwner: owner }];
  const preview = await inspectTargetConfig(path, entries, owner);
  await writeFile(path, '{"models":[{"id":"external"}]}');
  await assert.rejects(commitTargetConfig(path, entries, owner, preview.baselineHash), { code: 'CONFIG_CHANGED' });
  assert.deepEqual(JSON.parse(await readFile(path, 'utf8')), { models: [{ id: 'external' }] });
});

test('commit 侧车锁冲突不写配置且不破锁', async t => {
  const { path } = await fixture(t);
  const entries = [{ id: 'A/model', buddyMuxOwner: owner }];
  await writeFile(`${path}.lock`, 'held');
  await assert.rejects(commitTargetConfig(path, entries, owner, null), { code: 'CONFIG_LOCKED' });
  assert.equal(await readFile(`${path}.lock`, 'utf8'), 'held');
  await assert.rejects(stat(path), { code: 'ENOENT' });
});

test('无变化 commit 不备份、不重写配置', async t => {
  const { dir, path } = await fixture(t);
  const entries = [{ id: 'A/model', name: 'Model', apiKey: token, buddyMuxOwner: owner }];
  await writeFile(path, JSON.stringify({ models: entries }));
  const before = await stat(path);
  const preview = await inspectTargetConfig(path, entries, owner);
  assert.equal(preview.changed, false);
  const result = await commitTargetConfig(path, entries, owner, preview.baselineHash);
  assert.deepEqual(result, { backupPath: null, count: 1 });
  assert.equal((await stat(path)).mtimeMs, before.mtimeMs);
  assert.deepEqual((await readdir(dir)).sort(), ['models.json']);
});

test('不存在的目标禁止提交空投影且不创建文件或目录', async t => {
  const { dir, path } = await fixture(t);
  await assert.rejects(commitTargetConfig(path, [], owner, null), { code: 'EMPTY_PROJECTION' });
  await assert.rejects(stat(path), { code: 'ENOENT' });
  assert.deepEqual(await readdir(dir), []);
});

test('同名 owner 丢失时拒绝提交', async t => {
  const { path } = await fixture(t);
  await writeFile(path, JSON.stringify({ models: [{ id: 'A/model', buddyMuxOwner: 'different-owner' }] }));
  const entries = [{ id: 'A/model', buddyMuxOwner: owner }];
  const preview = await inspectTargetConfig(path, [], owner);
  await assert.rejects(commitTargetConfig(path, entries, owner, preview.baselineHash), { code: 'CONFIG_CONFLICT' });
});

test('commit 拒绝最终配置路径符号链接', async t => {
  const { dir, path } = await fixture(t);
  const target = join(dir, 'target.json');
  await writeFile(target, '[]');
  await symlink(target, path);
  await assert.rejects(commitTargetConfig(path, [{ id: 'A/model', buddyMuxOwner: owner }], owner, await (async () => {
    const previewPath = join(dir, 'preview.json');
    await writeFile(previewPath, '[]');
    return (await inspectTargetConfig(previewPath, [], owner)).baselineHash;
  })()), { code: 'CONFIG_PATH_UNSAFE' });
  assert.equal(await readFile(target, 'utf8'), '[]');
});

test('commit 拒绝最终配置路径硬链接', async t => {
  const { dir, path } = await fixture(t);
  const target = join(dir, 'target.json');
  await writeFile(target, '[]');
  await link(target, path);
  await assert.rejects(commitTargetConfig(path, [{ id: 'A/model', buddyMuxOwner: owner }], owner, await (async () => {
    const previewPath = join(dir, 'preview.json');
    await writeFile(previewPath, '[]');
    return (await inspectTargetConfig(previewPath, [], owner)).baselineHash;
  })()), { code: 'CONFIG_PATH_UNSAFE' });
  assert.equal(await readFile(target, 'utf8'), '[]');
});

test('commit 备份原文并原子落盘，锁与临时文件被清理', async t => {
  const { dir, path } = await fixture(t);
  const original = '\uFEFF {"future":true,"models":[]}\n';
  const entries = [{ id: 'A/model', vendor: 'user', apiKey: token, buddyMuxOwner: owner }];
  await writeFile(path, original);
  const preview = await inspectTargetConfig(path, entries, owner);
  const result = await commitTargetConfig(path, entries, owner, preview.baselineHash);
  assert.equal(result.count, 1);
  assert.ok(result.backupPath);
  assert.equal(await readFile(result.backupPath!, 'utf8'), original);
  assert.deepEqual(JSON.parse(await readFile(path, 'utf8')), { future: true, models: entries });
  assert.equal((await stat(path)).mode & 0o777, 0o600);
  assert.equal((await readdir(dir)).some(name => name.endsWith('.lock') || name.endsWith('.tmp')), false);
});
