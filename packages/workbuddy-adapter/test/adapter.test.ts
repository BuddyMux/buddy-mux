import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, open, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { RuntimeSnapshot } from '../../contracts/src/index.ts';
import { createEntries, projectConfig } from '../src/index.ts';
import { syncConfig } from '../src/sync.ts';

const owner = 'installation-1';
const entry = { id: 'A/new', name: '新模型', vendor: '甲', url: 'http://127.0.0.1:18081/v1/chat/completions', apiKey: 'local-token', api: 'openai', buddyMuxOwner: owner };

function snapshot(): RuntimeSnapshot {
  const capabilities = { contextWindow: 32000, maxOutputTokens: 4096, inputModalities: ['text', 'image'], outputModalities: ['text'], tools: true, reasoning: true, reasoningEfforts: ['low', 'high'], canDisableReasoning: true };
  const capabilitySources = {
    contextWindow: 'catalog', maxOutputTokens: 'catalog', inputModalities: 'catalog', outputModalities: 'catalog',
    tools: 'upstream', reasoning: 'upstream', reasoningEfforts: 'upstream', canDisableReasoning: 'upstream',
  } as const;
  return { version: 3, token: 'local-token', providers: [{ id: 'p', code: 'A', name: '甲', endpoint: 'https://upstream.test/v1', protocol: 'chat', enabled: true, credentialRef: 'ref', headerNames: ['x-secret'], hasCredentials: true, credentials: { apiKey: 'UPSTREAM-SECRET', headers: { 'x-secret': 'HEADER-SECRET' } } }], routes: [
    { id: 'r1', providerId: 'p', modelCode: 'new', upstreamModelId: 'org/model', alias: 'A/new', name: '新模型', enabled: true, capabilities, capabilitySources },
    { id: 'r2', providerId: 'p', modelCode: 'private', upstreamModelId: 'private', alias: 'A/private', name: '启用但未勾发布', enabled: true, capabilities, capabilitySources },
    { id: 'r3', providerId: 'p', modelCode: 'disabled', upstreamModelId: 'disabled', alias: 'A/disabled', name: '已停用', enabled: false, capabilities, capabilitySources },
  ] };
}

test('投影仅选 enabled（启用即发布）并分离上游秘密与本机 token', () => {
  const entries = createEntries(snapshot(), owner, 'http://127.0.0.1:18081');
  assert.deepEqual(entries.map(item => item.id), ['A/new', 'A/private']);
  assert.deepEqual(entries.map(item => item.name), ['A/new', 'A/private']);
  assert.equal(entries[0].url, entry.url);
  assert.equal(entries[0].apiKey, 'local-token');
  assert.equal(entries[0].buddyMuxOwner, owner);
  assert.equal(entries[0].maxInputTokens, 32000);
  assert.equal(entries[0].maxOutputTokens, 4096);
  assert.equal(entries[0].supportsToolCall, true);
  assert.equal(entries[0].supportsImages, true);
  assert.equal(entries[0].supportsReasoning, true);
  assert.deepEqual(entries[0].reasoning, { supportedEfforts: ['low', 'high'], defaultEffort: 'high', canDisableThinking: true });
  assert.deepEqual(entries[0].thinkingLevelMap, { minimal: null, low: 'low', medium: null, high: 'high', xhigh: null, max: null, off: 'none' });
  assert.deepEqual((entries[0].buddyMuxCapabilities as Record<string, unknown>).inputModalities, ['text', 'image']);
  assert.equal('api' in entries[0], false);
  assert.equal('contextWindow' in entries[0], false);
  assert.equal(JSON.stringify(entries).includes('UPSTREAM-SECRET'), false);
  assert.equal(JSON.stringify(entries).includes('HEADER-SECRET'), false);
});

test('禁用 Provider 后旗下路由不进入客户端配置，重新启用保留原路由开关', () => {
  const source = snapshot();
  source.providers[0].enabled = false;
  assert.deepEqual(createEntries(source, owner, 'http://127.0.0.1:18081'), []);
  assert.equal(source.routes[0].enabled, true);
  source.providers[0].enabled = true;
  assert.deepEqual(createEntries(source, owner, 'http://127.0.0.1:18081').map(item => item.id), ['A/new', 'A/private']);
});

test('无需上游凭据即可投影并按客户端已确认能力字段映射', () => {
  const source = snapshot();
  const providers = source.providers.map(({ credentials: _, ...provider }) => provider);
  source.routes[0].capabilities = { ...source.routes[0].capabilities, contextWindow: null, maxOutputTokens: null, inputModalities: ['audio'], reasoningEfforts: ['low', 'medium', 'vendor-mode'], canDisableReasoning: false };
  const [projected] = createEntries({ ...source, providers }, owner, 'http://127.0.0.1:18081');
  assert.equal('maxInputTokens' in projected, false);
  assert.equal('maxOutputTokens' in projected, false);
  assert.equal(projected.supportsImages, false);
  assert.deepEqual(projected.reasoning, { supportedEfforts: ['low', 'medium'], defaultEffort: 'medium', canDisableThinking: false });
  assert.equal((projected.thinkingLevelMap as Record<string, unknown>).off, null);
  assert.deepEqual((projected.buddyMuxCapabilities as Record<string, unknown>).reasoningEfforts, ['low', 'medium', 'vendor-mode']);
});

test('来源决定已知能力投影，显式否定保留，未知字段不会沿用旧自有条目', () => {
  const source = snapshot();
  const route = source.routes[0];
  route.capabilities.tools = false;
  route.capabilitySources = { tools: 'upstream', inputModalities: 'catalog', reasoning: 'unknown' };
  const [projected] = createEntries(source, owner, 'http://127.0.0.1:18081');
  assert.equal(projected.supportsToolCall, false);
  assert.equal(projected.supportsImages, true);
  assert.deepEqual(projected.buddyMuxCapabilities, { tools: false, inputModalities: ['text', 'image'] });
  const foreign = { id: 'external/model', supportsReasoning: false };
  const original = { future: { keep: true }, models: [foreign, { ...entry, supportsReasoning: true, maxInputTokens: 1, reasoning: { defaultEffort: 'high' } }] };
  const result = projectConfig(original, [projected], owner) as { future: unknown; models: Record<string, unknown>[] };
  assert.deepEqual(result.future, original.future);
  assert.deepEqual(result.models[0], foreign);
  for (const key of ['supportsReasoning', 'reasoning', 'thinkingLevelMap', 'maxInputTokens', 'maxOutputTokens', 'capabilitySources']) {
    assert.equal(Object.hasOwn(result.models[1], key), false, key);
  }
});

test('思考细项单独按来源投影，不补出未知强度或关闭能力', () => {
  const source = snapshot();
  const route = source.routes[0];
  route.capabilities = { ...route.capabilities, canDisableReasoning: false };
  route.capabilitySources = { reasoning: 'manual', canDisableReasoning: 'upstream' };
  const [disableOnly] = createEntries(source, owner, 'http://127.0.0.1:18081');
  assert.deepEqual(disableOnly.reasoning, { canDisableThinking: false });
  assert.deepEqual(disableOnly.thinkingLevelMap, { off: null });
  route.capabilitySources = { reasoning: 'upstream', reasoningEfforts: 'upstream' };
  const [effortsOnly] = createEntries(source, owner, 'http://127.0.0.1:18081');
  assert.deepEqual(effortsOnly.reasoning, { supportedEfforts: ['low', 'high'], defaultEffort: 'high' });
  assert.equal(Object.hasOwn(effortsOnly.thinkingLevelMap as object, 'off'), false);
  route.capabilitySources = { reasoning: 'upstream' };
  const [reasoningOnly] = createEntries(source, owner, 'http://127.0.0.1:18081');
  assert.equal(reasoningOnly.supportsReasoning, true);
  assert.equal(Object.hasOwn(reasoningOnly, 'reasoning'), false);
  route.capabilitySources = {};
  const [unknown] = createEntries(source, owner, 'http://127.0.0.1:18081');
  assert.equal(Object.hasOwn(unknown, 'supportsReasoning'), false);
  assert.deepEqual(unknown.buddyMuxCapabilities, {});
});

test('来源缺失按未知处理，不投影占位布尔值', () => {
  const source = snapshot();
  delete source.routes[0].capabilitySources;
  const [missing] = createEntries(source, owner, 'http://127.0.0.1:18081');
  assert.equal(Object.hasOwn(missing, 'supportsToolCall'), false);
  assert.equal(Object.hasOwn(missing, 'supportsReasoning'), false);
  assert.equal(Object.hasOwn(missing, 'maxInputTokens'), false);
  assert.deepEqual(missing.buddyMuxCapabilities, {});
});

test('投影只允许本地回环网关 URL', () => {
  assert.throws(() => createEntries(snapshot(), owner, 'https://external.test'), { code: 'INVALID_GATEWAY_URL' });
  assert.throws(() => createEntries(snapshot(), owner, 'http://user:pass@127.0.0.1:18081'), { code: 'INVALID_GATEWAY_URL' });
});

test('owner 增量合并保留顶层、外部条目和自有未知字段', () => {
  const original = { version: 9, future: { keep: true }, models: [{ id: 'outside', extra: 1 }, { id: 'A/new', buddyMuxOwner: owner, color: 'blue', name: '旧名' }, { id: 'A/old', buddyMuxOwner: owner }], availableModels: ['outside', 'A/old', 'A/new'] };
  const result = projectConfig(original, [entry], owner) as typeof original;
  assert.deepEqual(result.future, { keep: true });
  assert.deepEqual(result.models, [{ id: 'outside', extra: 1 }, { ...entry, color: 'blue' }]);
  assert.deepEqual(result.availableModels, ['outside', 'A/new']);
  assert.equal(original.models.length, 3);
  assert.equal(original.models[1].name, '旧名');
});

test('清除旧受管能力字段但保留自有未知字段', () => {
  const source = snapshot();
  source.routes[0].capabilities = { ...source.routes[0].capabilities, contextWindow: null, maxOutputTokens: null, reasoning: false };
  const [projected] = createEntries(source, owner, 'http://127.0.0.1:18081');
  const original = { models: [{ ...entry, maxInputTokens: 999, maxOutputTokens: 111, reasoning: { defaultEffort: 'high' }, thinkingLevelMap: { high: 'high' }, contextWindow: 999, customColor: 'blue' }] };
  const result = projectConfig(original, [projected], owner) as { models: Record<string, unknown>[] };
  assert.equal(result.models[0].customColor, 'blue');
  for (const key of ['maxInputTokens', 'maxOutputTokens', 'reasoning', 'thinkingLevelMap', 'contextWindow', 'api']) assert.equal(key in result.models[0], false, key);
  assert.equal(result.models[0].supportsReasoning, false);
});

test('取消自有发布仍保留同 ID 外部条目的白名单', () => {
  const result = projectConfig({ models: [{ id: 'shared', buddyMuxOwner: owner }, { id: 'shared', custom: true }], availableModels: ['shared'] }, [], owner);
  assert.deepEqual(result, { models: [{ id: 'shared', custom: true }], availableModels: ['shared'] });
});

test('数组形态维持数组且删除过期 owner 条目', () => {
  const result = projectConfig([{ id: 'external' }, { id: 'A/old', buddyMuxOwner: owner }], [entry], owner);
  assert.deepEqual(result, [{ id: 'external' }, entry]);
});

test('缺失或空 availableModels 保留原状，不创建白名单', () => {
  assert.deepEqual(projectConfig({ extra: true, models: [] }, [entry], owner), { extra: true, models: [entry] });
  assert.deepEqual(projectConfig({ models: [], availableModels: [] }, [entry], owner), { models: [entry], availableModels: [] });
});

test('同 ID 非自有冲突拒绝而不覆盖', () => {
  for (const foreign of [{ id: 'A/new' }, { id: 'A/new', buddyMuxOwner: 'other-installation' }]) {
    assert.throws(() => projectConfig({ models: [foreign] }, [entry], owner), { code: 'CONFIG_CONFLICT' });
  }
  assert.throws(() => projectConfig([], [entry, entry], owner), { code: 'CONFIG_CONFLICT' });
});

test('一次报告全部同 ID 归属冲突，区分缺失、其他实例和无效标记且不泄密', () => {
  const source = { models: [
    { id: 'A/new', apiKey: 'existing-key-fixture', url: 'https://private.test' },
    { id: 'B/model', buddyMuxOwner: 'private-other-owner' },
    { id: 'C/model', buddyMuxOwner: { value: 'private-invalid-owner' } },
    { id: 'unrelated', buddyMuxOwner: 'unrelated-owner' },
    { id: 'A/new', buddyMuxOwner: '' },
  ] };
  const before = structuredClone(source);
  assert.throws(() => projectConfig(source, [entry, { id: 'B/model' }, { id: 'C/model' }], owner), (error: any) => {
    assert.equal(error.code, 'CONFIG_CONFLICT');
    assert.deepEqual(error.details, { kind: 'model_ownership_conflict', scope: 'duplicate_id', conflicts: [
      { id: 'A/new', reason: 'missing_owner' }, { id: 'B/model', reason: 'different_owner' }, { id: 'C/model', reason: 'invalid_owner' },
    ] });
    assert.doesNotMatch(JSON.stringify(error.details), /private-|existing-key|apiKey|url/);
    return true;
  });
  assert.deepEqual(source, before);
});

test('无效输入形态拒绝而不清空未知配置', () => {
  for (const invalid of [null, 'text', { models: null }, { models: {} }, { models: [null] }, { models: [], availableModels: 'all' }]) {
    assert.throws(() => projectConfig(invalid, [entry], owner), { code: 'INVALID_CONFIG' });
  }
});

test('同步备份原始内容并原子替换为可解析的 0600 文件', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'buddymux-sync-'));
  const path = join(dir, 'models.json');
  const original = '{ "models": [{"id":"outside"}], "future": true }\n';
  try {
    await writeFile(path, original);
    const result = await syncConfig(path, [entry], owner);
    assert.equal(result.count, 1);
    assert.ok(result.backupPath);
    assert.equal(await readFile(result.backupPath!, 'utf8'), original);
    assert.deepEqual(JSON.parse(await readFile(path, 'utf8')), { models: [{ id: 'outside' }, entry], future: true });
    assert.equal((await stat(path)).mode & 0o777, 0o600);
    assert.equal((await readdir(dir)).some(name => name.endsWith('.lock') || name.endsWith('.tmp')), false);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('新文件同步不伪造备份并以对象格式创建', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'buddymux-new-'));
  try {
    const path = join(dir, 'models.json');
    assert.deepEqual(await syncConfig(path, [entry], owner), { backupPath: null, count: 1 });
    assert.deepEqual(JSON.parse(await readFile(path, 'utf8')), { models: [entry] });
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('空白和 BOM 配置以空模型对象同步且原样备份', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'buddymux-blank-'));
  try {
    for (const original of ['', '  \n\t', '\uFEFF  \n', '\uFEFF{"models":[]}']) {
      const path = join(dir, 'models.json');
      await writeFile(path, original);
      const result = await syncConfig(path, [entry], owner);
      assert.equal(await readFile(result.backupPath!, 'utf8'), original);
      assert.deepEqual(JSON.parse(await readFile(path, 'utf8')), { models: [entry] });
    }
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('写入中途失败时不留下自己创建的临时文件', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'buddymux-writefail-'));
  const probe = await open(join(dir, 'probe'), 'w');
  const prototype = Object.getPrototypeOf(probe);
  const originalWriteFile = prototype.writeFile;
  await probe.close();
  const mocked = t.mock.method(prototype, 'writeFile', async function(this: unknown, data: unknown, ...args: unknown[]) {
    if (typeof data === 'string' && data.includes('A/new')) throw new Error('模拟写失败');
    return originalWriteFile.call(this, data, ...args);
  });
  try {
    const path = join(dir, 'models.json');
    await writeFile(path, '[]');
    await assert.rejects(syncConfig(path, [entry], owner), { code: 'CONFIG_IO_ERROR' });
    assert.equal(await readFile(path, 'utf8'), '[]');
    assert.equal((await readdir(dir)).some(name => name.endsWith('.lock') || name.endsWith('.tmp')), false);
  } finally { mocked.mock.restore(); await rm(dir, { recursive: true, force: true }); }
});

test('侧车锁冲突不破锁不改原文件', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'buddymux-lock-'));
  try {
    const path = join(dir, 'models.json');
    await writeFile(path, '[]');
    await writeFile(`${path}.lock`, 'another-owner');
    await assert.rejects(syncConfig(path, [entry], owner), { code: 'CONFIG_LOCKED' });
    assert.equal(await readFile(path, 'utf8'), '[]');
    assert.equal(await readFile(`${path}.lock`, 'utf8'), 'another-owner');
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('摘要检查拒绝写前外部修改，保留外部编辑并清理锁', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'buddymux-race-'));
  try {
    const path = join(dir, 'models.json');
    await writeFile(path, '[]');
    const changingEntry = { ...entry, get name() { writeFileSync(path, '[{"id":"external-edit"}]'); return '新模型'; } };
    await assert.rejects(syncConfig(path, [changingEntry], owner), { code: 'CONFIG_CHANGED' });
    assert.equal(await readFile(path, 'utf8'), '[{"id":"external-edit"}]');
    assert.equal((await readdir(dir)).some(name => name.endsWith('.lock') || name.endsWith('.tmp')), false);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('无效 JSON 或冲突不写备份且释放自己获得的锁', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'buddymux-invalid-'));
  try {
    const path = join(dir, 'models.json');
    await writeFile(path, 'not-json');
    await assert.rejects(syncConfig(path, [entry], owner), { code: 'INVALID_CONFIG' });
    assert.equal(await readFile(path, 'utf8'), 'not-json');
    assert.deepEqual(await readdir(dir), ['models.json']);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
