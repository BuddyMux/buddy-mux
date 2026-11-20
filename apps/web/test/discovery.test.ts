import test from 'node:test';
import assert from 'node:assert/strict';
import type { DiscoveredModel } from '@buddymux/contracts';
import { buildModelRouteInput as build, cacheDiscoveryResponse as merge, pendingMappings, type DiscoveryCache } from '../src/model.ts';

type ProviderIdentity = { id: string; endpoint: string };
const provider = { id: 'provider', endpoint: 'https://old.example.test/v1' };
const moved = { ...provider, endpoint: 'https://new.example.test/v1' };
const row = { upstreamModelId: 'org/Model', modelCode: 'different-code' };
const base = { providerId: 'provider', ...row, name: 'org/Model', enabled: true };
const exact: DiscoveredModel = { id: row.upstreamModelId, capabilities: { tools: false }, capabilitySources: { tools: 'upstream' } };
const other: DiscoveredModel = { id: 'org/model', capabilities: { tools: true }, capabilitySources: { tools: 'catalog' } };
function cache(identity: ProviderIdentity, ...models: DiscoveredModel[]): DiscoveryCache {
  return { providerId: identity.id, endpoint: identity.endpoint, models: models.map(item => item.id), metadata: new Map(models.map(item => [item.id, item])) };
}

test('发现模式的保存只携带精确上游 ID 的能力及端点预条件', () => {
  assert.deepEqual(build(provider, row, cache(provider, exact, other)), {
    ...base, discoveryEndpoint: provider.endpoint, capabilities: { tools: false }, capabilitySources: { tools: 'upstream' },
  });
  assert.deepEqual(build(provider, row, cache(provider, { id: exact.id })), { ...base, discoveryEndpoint: provider.endpoint });
});

test('发现模式拒绝使用别的端点、Provider 或未返回的大小写变体', () => {
  for (const invalid of [cache(moved, exact), cache({ ...provider, id: 'other-provider' }, exact), cache(provider, other), null]) {
    assert.equal(build(provider, row, invalid), null);
  }
});

test('手填创建不附带任何发现证据或端点预条件', () => {
  assert.deepEqual(build(provider, row), base);
});

test('同端点刷新可保存本轮未返回但仍选中的模型', () => {
  const previous = cache(provider, exact, { id: 'abandoned' }, other);
  const fresh = { id: other.id, capabilities: { tools: false } };
  const refreshed = merge(provider, provider, { endpoint: provider.endpoint, models: [fresh] }, previous, [exact.id, other.id]);
  assert.ok(refreshed);
  assert.deepEqual(refreshed.models, [other.id]);
  assert.deepEqual([...refreshed.metadata], [[other.id, fresh], [exact.id, exact]]);
  assert.deepEqual(build(provider, row, refreshed), { ...base, discoveryEndpoint: provider.endpoint, capabilities: { tools: false }, capabilitySources: { tools: 'upstream' } });
});

test('新端点的新结果不会继承旧端点中仍选中的模型', () => {
  const refreshed = merge(moved, moved, { endpoint: moved.endpoint, models: [other] }, cache(provider, exact), [exact.id]);
  assert.ok(refreshed);
  assert.deepEqual([...refreshed.metadata], [[other.id, other]]);
  assert.equal(build(moved, row, refreshed), null);
});

test('响应端点或当前 Provider 与请求快照不一致时不得缓存结果', () => {
  const oldResponse = { endpoint: provider.endpoint, models: [exact] };
  assert.equal(merge(provider, moved, oldResponse, cache(provider, exact), [exact.id]), null);
  assert.equal(merge(provider, provider, { ...oldResponse, endpoint: moved.endpoint }, cache(provider, exact), [exact.id]), null);
  assert.equal(merge(provider, { ...provider, id: 'replacement' }, oldResponse, null, [exact.id]), null);
});

test('手填混合已有和新模型仅保存新项，部分成功不会被重复提交', () => {
  const rows = [
    { upstreamModelId: 'org/existing', modelCode: 'org-existing' },
    { upstreamModelId: 'new/one', modelCode: 'new-one' },
    { upstreamModelId: 'new/two', modelCode: 'new-two' },
  ];
  const existing = [{ upstreamModelId: 'org/existing' }];
  assert.deepEqual(pendingMappings(rows, existing, []), [
    { upstreamModelId: 'new/one', modelCode: 'new-one' },
    { upstreamModelId: 'new/two', modelCode: 'new-two' },
  ]);
  assert.deepEqual(pendingMappings(rows, existing, ['new/one']), [{ upstreamModelId: 'new/two', modelCode: 'new-two' }]);
});
