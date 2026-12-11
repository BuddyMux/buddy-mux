import test from 'node:test';
import assert from 'node:assert/strict';
import { capabilitiesDraft, configurationStatus, deriveDefaultEffort, filterRoutes, loadView, mappingErrors, parseModelIds, providerDraft, removeCustomUaCandidate, routeInput, savedFeedback, serializeCapabilities, serializeProvider, setCustomUaCandidate, suggestModelCode, versionState } from '../src/model.ts';
import type { AppState } from '../src/api.ts';

import { uaClientSchema, type CapabilityKey, type CapabilitySource, type ModelRoute } from '@buddymux/contracts';
import * as model from '../src/model.ts';

const provider = { id: 'p1', code: 'A', name: '研究上游', endpoint: 'http://127.0.0.1:9811/v1', protocol: 'chat' as const, enabled: false, headerNames: ['X-Tenant'], hasCredentials: true };
const capabilities = { contextWindow: null, maxOutputTokens: null, inputModalities: ['text'], outputModalities: ['text'], tools: false, reasoning: false, reasoningEfforts: [], canDisableReasoning: false };
const route = { id: 'r1', providerId: 'p1', modelCode: 'org-model', upstreamModelId: 'org/Model', name: '模型', alias: 'A/org-model', enabled: false, capabilities };

test('版本只比较相等，未应用与旧快照不伪装对齐', () => {
  assert.deepEqual(versionState({ saved: 2, applied: 3, synced: null }), { applied: 'different', synced: 'never', aligned: false });
  assert.deepEqual(versionState({ saved: 2, applied: 2, synced: 2 }), { applied: 'same', synced: 'same', aligned: true });
});

const targetFixture = (): AppState['targets'][number] => ({
  id: 't1', name: 'WorkBuddy', tool: 'workbuddy', path: '/fixture/models.json', revision: 1,
  selection: { mode: 'all', routeIds: [] }, receipt: null, legacySyncedVersion: null,
  desiredModels: [], needsUpdate: false, lastError: null, clientRefresh: 'unverified',
});

function configurationFixture(): AppState {
  return {
    mode: 'real', providers: [], routes: [], versions: { saved: 2, applied: 2, synced: 2 },
    gateway: { state: 'running', version: 2, port: 0, error: null, configurationError: null },
    workbuddy: { path: '', lastBackup: null, lastError: null, clientRefresh: 'unverified' },
    targets: [], lastError: null,
  };
}

test('网关只有运行中且运行快照和应用回执都匹配才确认生效', () => {
  const state = configurationFixture();
  assert.deepEqual(configurationStatus(state).gateway, { label: '更改已生效', detail: '网关已确认使用当前配置。', tone: 'success', needsRetry: false });
  for (const [version, applied] of [[null, 2], [2, null], [1, 2], [2, 1], [3, 2], [2, 3]] as const) {
    state.gateway.version = version;
    state.versions.applied = applied;
    const status = configurationStatus(state).gateway;
    assert.equal(status.label, '更新待确认');
    assert.equal(status.tone, 'pending');
    assert.equal(status.needsRetry, true);
  }
});

test('网关配置失败优先于旧回执，不保证旧配置继续服务', () => {
  const state = configurationFixture();
  state.gateway.configurationError = '未收到应用回执';
  for (const gatewayState of ['running', 'error', 'stopped'] as const) {
    state.gateway.state = gatewayState;
    const status = configurationStatus(state).gateway;
    assert.equal(status.label, '更改未生效');
    assert.equal(status.tone, 'danger');
    assert.match(status.detail, /^配置已保存，但网关未确认更新。未收到应用回执$/);
    assert.doesNotMatch(status.detail, /旧版|继续运行/);
    assert.equal(status.needsRetry, gatewayState === 'running');
  }
});

test('网关停止、过渡和不可用状态不借历史回执宣称生效', () => {
  const state = configurationFixture();
  state.gateway.state = 'stopped';
  assert.deepEqual(configurationStatus(state).gateway, { label: '已停止', detail: '配置已保存，启动网关时会加载。', tone: 'neutral', needsRetry: false });
  for (const gatewayState of ['starting', 'stopping'] as const) {
    state.gateway.state = gatewayState;
    const status = configurationStatus(state).gateway;
    assert.equal(status.label, gatewayState === 'starting' ? '正在启动' : '正在停止');
    assert.equal(status.tone, 'pending');
    assert.equal(status.needsRetry, false);
  }
  state.gateway.state = 'error';
  state.gateway.error = '网关启动失败';
  assert.equal(configurationStatus(state).gateway.label, '网关不可用');
  assert.match(configurationStatus(state).gateway.detail, /网关启动失败/);
});

test('WorkBuddy以无需更新表达配置投影一致，错误先于相等回执', () => {
  const state = configurationFixture();
  assert.deepEqual(configurationStatus(state).workbuddy, { label: '无需更新', detail: '当前配置无需再次写入 WorkBuddy。', tone: 'success', needsRetry: false });
  assert.doesNotMatch(configurationStatus(state).workbuddy.detail, /已刷新|已加载|已同步/);
  for (const synced of [null, 1, 3]) {
    state.versions.synced = synced;
    assert.equal(configurationStatus(state).workbuddy.label, synced === null ? '尚未接入' : '需要更新');
  }
  for (const synced of [null, 1, 2]) {
    state.versions.synced = synced;
    state.workbuddy.lastError = '目标文件正忙';
    const status = configurationStatus(state).workbuddy;
    assert.equal(status.label, '更新未完成');
    assert.equal(status.tone, 'danger');
    assert.equal(status.needsRetry, true);
    assert.match(status.detail, /尚未确认 WorkBuddy 配置更新成功。目标文件正忙/);
  }
});

test('保存反馈区分已保存、网关生效与工具目标部分失败', () => {
  const state = configurationFixture();
  assert.deepEqual(savedFeedback(state), { message: '更改已保存。网关更改已生效；尚未添加工具接入。', tone: 'success' });
  state.gateway.configurationError = '应用未确认';
  assert.equal(savedFeedback(state, '模型能力').tone, 'error');
  assert.match(savedFeedback(state, '模型能力').message, /^模型能力已保存。网关未确认更新/);
  assert.doesNotMatch(savedFeedback(state).message, /更改已生效/);
  state.targets = [{ ...targetFixture(), lastError: '目标文件正忙' }];
  assert.match(savedFeedback(state).message, /网关未确认更新.*工具配置更新未完成/);
  state.gateway.configurationError = null;
  assert.equal(savedFeedback(state).tone, 'error');
  assert.match(savedFeedback(state).message, /网关更改已生效.*工具配置更新未完成/);
});

test('保存到已停止的网关是正常保存，待确认不伪装为生效', () => {
  const state = configurationFixture();
  state.gateway.state = 'stopped';
  state.versions.synced = null;
  assert.equal(savedFeedback(state).tone, 'success');
  assert.match(savedFeedback(state).message, /启动时会加载.*尚未添加工具接入/);
  state.gateway.state = 'running';
  state.gateway.version = null;
  state.versions.synced = 1;
  state.targets = [{ ...targetFixture(), needsUpdate: true }];
  assert.match(savedFeedback(state).message, /网关更新待确认.*1 个工具配置待预览更新/);
  state.gateway.state = 'error';
  assert.equal(savedFeedback(state).tone, 'error');
  assert.match(savedFeedback(state).message, /更改已保存。网关不可用/);
});

test('演示状态及保存反馈明确标记临时配置', () => {
  const state = configurationFixture();
  state.mode = 'demo';
  const status = configurationStatus(state);
  assert.match(status.gateway.detail, /^演示模式：/);
  assert.match(status.workbuddy.detail, /仅临时演示配置，不是你的 WorkBuddy 配置/);
  assert.match(savedFeedback(state).message, /^演示模式：更改已保存/);
});

test('首次读取失败与真实空配置分开', () => {
  assert.equal(loadView(null, true, ''), 'loading');
  assert.equal(loadView(null, false, '无法连接'), 'error');
  assert.equal(loadView({ providers: [], routes: [] }, false, ''), 'empty');
  assert.equal(loadView({ providers: [provider], routes: [] }, true, '刷新失败'), 'ready');
});

test('建议 code 合法但不修改大小写或上游 ID，冲突不自动改名', () => {
  assert.equal(suggestModelCode('org/Model:preview'), 'org-Model-preview');
  assert.equal(suggestModelCode('/中文/'), 'model');
  assert.equal(suggestModelCode('gpt-6.2-sol'), 'gpt-6.2-sol');
  assert.deepEqual(parseModelIds(' org/Model\n\norg/Model\n  Other ID  '), ['org/Model', 'Other ID']);
  const rows = [{ upstreamModelId: 'org/Other', modelCode: 'org-model' }, { upstreamModelId: 'x', modelCode: 'org-model' }];
  const errors = mappingErrors(rows, [route]);
  assert.match(errors[0]!, /已存在/);
  assert.match(errors[1]!, /重复|已存在/);
  assert.match(mappingErrors([{ upstreamModelId: 'x', modelCode: 'org/x' }], [])[0]!, /合法/);
});

test('Provider 编辑不发送不可变 code，回填 Key 未改不发送，直接修改或清空均提交', () => {
  const draft = providerDraft(provider);
  assert.equal(draft.apiKey, '');
  assert.deepEqual(draft.headers, []);
  assert.deepEqual(serializeProvider(draft, true), { name: '研究上游', endpoint: 'http://127.0.0.1:9811/v1', protocol: 'chat', enabled: false, uaAllowlist: [] });
  draft.apiKey = 'stored-key';
  assert.equal('apiKey' in serializeProvider(draft, true, 'stored-key'), false);
  draft.apiKey = '';
  assert.equal(serializeProvider(draft, true, 'stored-key').apiKey, '');
  for (const apiKey of ['bad key', 'bad\nkey', 'bad\0key', 'x'.repeat(16385)]) {
    assert.throws(() => serializeProvider({ ...draft, apiKey }, true, 'stored-key'));
  }
  draft.apiKey = 'new-secret';
  draft.replaceHeaders = true;
  draft.headers = [{ name: 'X-New', value: 'private-value' }];
  assert.deepEqual(serializeProvider(draft, true), { name: '研究上游', endpoint: 'http://127.0.0.1:9811/v1', protocol: 'chat', enabled: false, uaAllowlist: [], apiKey: 'new-secret', headers: { 'X-New': 'private-value' } });
  assert.throws(() => serializeProvider({ ...draft, endpoint: 'https://user:secret@example.test/v1' }, true));
});

test('Provider 草稿保留完整出站 UA 白名单，清空目标也会保存', () => {
  const saved = { ...provider, uaAllowlist: ['workbuddy', 'opencode'] };
  const draft = providerDraft(saved);
  assert.deepEqual(draft.uaAllowlist, ['workbuddy', 'opencode']);
  assert.deepEqual(serializeProvider(draft, true).uaAllowlist, ['workbuddy', 'opencode']);
  draft.uaAllowlist = ['codex', 'CodeBuddyCompatible/9.9'];
  assert.deepEqual(serializeProvider(draft, true).uaAllowlist, ['codex', 'CodeBuddyCompatible/9.9']);
  draft.uaAllowlist = [''];
  assert.deepEqual(saved.uaAllowlist, ['workbuddy', 'opencode']);
  assert.deepEqual(serializeProvider(draft, true).uaAllowlist, []);
  draft.replaceHeaders = true;
  draft.headers = [{ name: ' User-Agent ', value: 'Example/1.0' }];
  assert.throws(() => serializeProvider(draft, true), /User-Agent/);
});

test('自定义 UA 候选编辑原位替换，启用插到首位，取消只移除候选', () => {
  const presetIds = new Set<string>(uaClientSchema.options); // 预设客户端 ID 集合（presetIds）用于区分预设与自定义候选。
  assert.deepEqual(setCustomUaCandidate(['Custom/1', 'codex'], 'Custom/2', presetIds), ['Custom/2', 'codex']);
  assert.deepEqual(setCustomUaCandidate(['codex', 'Custom/1', 'claude'], 'Custom/2', presetIds), ['codex', 'Custom/2', 'claude']);
  assert.deepEqual(setCustomUaCandidate(['codex', 'Custom/1', 'Extra/1'], 'Custom/2', presetIds), ['codex', 'Custom/2', 'Extra/1']);
  assert.deepEqual(setCustomUaCandidate(['codex'], 'Custom/1', presetIds), ['Custom/1', 'codex']);
  assert.deepEqual(setCustomUaCandidate(['codex'], '', presetIds), ['', 'codex']);
  assert.deepEqual(removeCustomUaCandidate(['Custom/1', 'codex', 'Extra/1'], presetIds), ['codex']);
});

test('请求头整体替换需显式选择且拒绝重复或受控头', () => {
  const draft = providerDraft(provider);
  draft.replaceHeaders = true;
  draft.headers = [{ name: 'X-Tenant', value: 'one' }, { name: 'x-tenant', value: 'two' }];
  assert.throws(() => serializeProvider(draft, true), /重复/);
  draft.headers = [{ name: 'Authorization', value: 'secret' }];
  assert.throws(() => serializeProvider(draft, true));
  draft.headers = [];
  assert.deepEqual(serializeProvider(draft, true), { name: '研究上游', endpoint: provider.endpoint, protocol: 'chat', enabled: false, uaAllowlist: [], headers: {} });
});

test('能力表单保留 null，验证正整数且不提交派生默认强度', () => {
  const draft = capabilitiesDraft(capabilities);
  draft.contextWindow = '128000';
  draft.maxOutputTokens = '';
  draft.reasoning = true;
  draft.reasoningEfforts = ['max', 'low', 'high'];
  const result = serializeCapabilities(draft);
  assert.deepEqual(result, { ...capabilities, contextWindow: 128000, reasoning: true, reasoningEfforts: ['low', 'high', 'max'] });
  assert.equal(deriveDefaultEffort(result.reasoningEfforts), 'high');
  assert.equal(deriveDefaultEffort(['low', 'max']), 'max');
  assert.equal(deriveDefaultEffort([]), null);
  draft.contextWindow = '0';
  assert.throws(() => serializeCapabilities(draft), /正整数/);
  draft.contextWindow = '1.5';
  assert.throws(() => serializeCapabilities(draft), /正整数/);
});

test('关闭思考时不输出停用的依赖声明，路由输入只序列化启用与能力', () => {
  const draft = capabilitiesDraft({ ...capabilities, reasoningEfforts: ['high'], canDisableReasoning: true });
  assert.deepEqual(serializeCapabilities(draft), capabilities);
  const input = routeInput(route, { enabled: true });
  assert.equal(input.enabled, true);
  assert.equal(input.upstreamModelId, 'org/Model');
  assert.equal('published' in input, false);
  assert.equal('alias' in input, false);
  assert.equal('id' in input, false);
});

test('能力摘要将未知与有来源的明确否定区分开', () => {
  const { capabilityStatus } = model as unknown as { capabilityStatus: (value: boolean, source: CapabilitySource | undefined) => string };
  assert.equal(typeof capabilityStatus, 'function', '能力摘要缺少已知或未知状态');
  assert.equal(capabilityStatus(false, 'unknown'), '未知');
  assert.equal(capabilityStatus(true, undefined), '未知');
  assert.equal(capabilityStatus(false, undefined), '未知');
  assert.equal(capabilityStatus(false, 'upstream'), '不支持（上游声明）');
  assert.equal(capabilityStatus(true, 'manual'), '支持（手工）');
  assert.equal(capabilityStatus(true, 'catalog'), '支持（模型默认）');
});

test('能力补丁仅发送触摸字段，允许明确提交 false', () => {
  const { manualCapabilityPatch } = model as unknown as { manualCapabilityPatch: (draft: ReturnType<typeof capabilitiesDraft>, touched: Iterable<CapabilityKey>, unknownSelected?: Iterable<CapabilityKey>) => unknown };
  assert.equal(typeof manualCapabilityPatch, 'function', '表单仍提交全量默认值');
  const draft = capabilitiesDraft({ ...capabilities, inputModalities: ['text', 'image', 'pdf'], reasoningEfforts: ['high'] });
  draft.contextWindow = 'invalid untouched value';
  assert.deepEqual(manualCapabilityPatch(draft, ['tools']), { capabilities: { tools: false }, capabilitySources: { tools: 'manual' } });
  assert.deepEqual(manualCapabilityPatch(draft, ['reasoningEfforts']), { capabilities: { reasoningEfforts: ['high'] }, capabilitySources: { reasoningEfforts: 'manual' } });
  assert.deepEqual(manualCapabilityPatch(draft, ['tools'], ['tools']), { capabilities: {}, capabilitySources: { tools: 'unknown' } });
  assert.throws(() => manualCapabilityPatch(draft, ['contextWindow']), /正整数/);
});

test('载入未知能力时表单不采用兼容占位值', () => {
  const { routeCapabilitiesDraft } = model as unknown as { routeCapabilitiesDraft: (input: ModelRoute) => ReturnType<typeof capabilitiesDraft> };
  assert.equal(typeof routeCapabilitiesDraft, 'function', '表单未按来源过滤占位值');
  const existing: ModelRoute = { ...route, capabilities: { ...capabilities, contextWindow: 100, tools: true, canDisableReasoning: true, reasoningEfforts: ['high'] }, capabilitySources: { tools: 'unknown', outputModalities: 'catalog' } };
  assert.deepEqual(routeCapabilitiesDraft(existing), { contextWindow: '', maxOutputTokens: '', inputModalities: [], outputModalities: ['text'], tools: false, reasoning: false, reasoningEfforts: [], canDisableReasoning: false });
  const known: ModelRoute = { ...route, capabilitySources: { inputModalities: 'catalog' } };
  assert.equal(routeCapabilitiesDraft(known).inputModalities[0], 'text');
  assert.deepEqual(routeCapabilitiesDraft(route).inputModalities, []);
});

const canMakeCapabilityManual = (model as typeof model & {
  canMakeCapabilityManual?: (key: CapabilityKey, source: CapabilitySource, reasoningEnabled: boolean) => boolean;
}).canMakeCapabilityManual;

test('同值转手工只为八项能力的已知自动来源提供入口', () => {
  assert.ok(canMakeCapabilityManual, '抽屉尚无独立的同值转手工入口条件');
  const fields: CapabilityKey[] = ['contextWindow', 'maxOutputTokens', 'inputModalities', 'outputModalities', 'tools', 'reasoning', 'reasoningEfforts', 'canDisableReasoning'];
  for (const key of fields) {
    for (const source of ['upstream', 'catalog', 'manual', 'unknown'] as const) {
      assert.equal(canMakeCapabilityManual(key, source, true), source === 'upstream' || source === 'catalog', `${key}: ${source}`);
    }
  }
});

test('思考关闭时不提供依赖字段的同值转手工入口', () => {
  assert.ok(canMakeCapabilityManual, '抽屉尚无依赖字段的同值转手工入口条件');
  assert.equal(canMakeCapabilityManual('reasoningEfforts', 'upstream', false), false);
  assert.equal(canMakeCapabilityManual('canDisableReasoning', 'catalog', false), false);
  assert.equal(canMakeCapabilityManual('reasoning', 'upstream', false), true);
});

test('同值转手工保留工具 false，只提交该字段', () => {
  assert.ok(canMakeCapabilityManual, '抽屉无法独立保留已知 false');
  const existing: ModelRoute = { ...route, capabilities: { ...capabilities, inputModalities: ['text', 'pdf'] }, capabilitySources: { tools: 'upstream', inputModalities: 'catalog', reasoning: 'unknown' } };
  const draft = model.routeCapabilitiesDraft(existing);
  const touched = new Set<CapabilityKey>();
  if (canMakeCapabilityManual('tools', model.routeCapabilitySource(existing, 'tools'), draft.reasoning)) touched.add('tools');
  if (canMakeCapabilityManual('reasoning', model.routeCapabilitySource(existing, 'reasoning'), draft.reasoning)) touched.add('reasoning');
  assert.deepEqual(model.manualCapabilityPatch(draft, touched), { capabilities: { tools: false }, capabilitySources: { tools: 'manual' } });
});

test('路由筛选使用完整 alias 和原始模型 ID，不将 Provider 禁用改写路由自身开关', () => {
  const other = { ...route, id: 'r2', providerId: 'p2', alias: 'B/org-model', enabled: true };
  assert.deepEqual(filterRoutes([route, other], { providerId: '', query: 'org/Model', status: 'disabled' }).map(item => item.id), ['r1']);
  assert.deepEqual(filterRoutes([route, other], { providerId: 'p2', query: 'b/', status: 'enabled' }).map(item => item.id), ['r2']);
});
