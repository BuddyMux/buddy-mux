import assert from 'node:assert/strict';
import test from 'node:test';
import { capabilitiesSchema, credentialBundleSchema, definitionsSchema, providerInputSchema, providerUpdateSchema, publicProvider, resolveUserAgent, routeInputSchema, uaClients, buddyMuxUserAgent } from '../../contracts/src/index.ts';

const capabilities = { contextWindow: null, maxOutputTokens: null, inputModalities: ['text'], outputModalities: ['text'], tools: false, reasoning: false, reasoningEfforts: [], canDisableReasoning: false };

test('能力默认保守且拒绝非正整数限制', () => {
  assert.deepEqual(capabilitiesSchema.parse({}), capabilities);
  for (const contextWindow of [0, -1, 1.5]) assert.equal(capabilitiesSchema.safeParse({ contextWindow }).success, false);
  assert.equal(capabilitiesSchema.safeParse({ tools: 'yes' }).success, false);
});

test('Provider 输入仅允许安全 http(s) 基础端点与稳定 code', () => {
  assert.equal(providerInputSchema.parse({ code: 'A-prod.1', name: '甲', endpoint: 'https://example.test/v1' }).enabled, true);
  for (const endpoint of ['file:///tmp/key', 'https://user:pass@example.test/v1', 'https://example.test/v1?key=secret', 'https://example.test/v1#fragment']) {
    assert.equal(providerInputSchema.safeParse({ code: 'A', name: '甲', endpoint }).success, false);
  }
  assert.equal(providerInputSchema.safeParse({ code: 'A/B', name: '甲', endpoint: 'https://example.test' }).success, false);
});

test('UA 白名单校验客户端 ID，局部更新不重置白名单或接受 UA 覆盖', () => {
  assert.deepEqual(providerUpdateSchema.parse({ name: '改名' }), { name: '改名' });
  assert.deepEqual(providerUpdateSchema.parse({ uaAllowlist: [] }), { uaAllowlist: [] });
  for (const uaAllowlist of [['unknown'], ['workbuddy', 'workbuddy'], 'workbuddy']) {
    assert.equal(providerUpdateSchema.safeParse({ uaAllowlist }).success, false);
  }
  assert.equal(providerUpdateSchema.safeParse({ headers: { 'User-AGENT': 'LegacyFixture/1.0' } }).success, false);
});

test('UA 以第一个产品标识匹配，忽略大小写但不猜测客户端', () => {
  for (const id of Object.keys(uaClients) as Array<keyof typeof uaClients>) {
    const actual = `${uaClients[id].prefix.toUpperCase()}1.2.3 (platform) other/2`;
    assert.equal(resolveUserAgent({ uaAllowlist: [id] }, actual), actual);
  }
  assert.equal(resolveUserAgent({}, 'Unknown/1.0'), 'Unknown/1.0');
  assert.equal(resolveUserAgent({ uaAllowlist: [] }, 'Unknown/1.0'), 'Unknown/1.0');
  for (const unexpected of [undefined, '   ', 'NotWorkBuddy/1.0', 'Other/1 WorkBuddy/5.11', 'WorkBuddy/', 'OpenAI/Python']) {
    assert.equal(resolveUserAgent({ uaAllowlist: ['workbuddy', 'hermes'] }, unexpected), buddyMuxUserAgent);
  }
});

test('凭据包拒绝危险头名以及换行注入但允许供应商头', () => {
  assert.deepEqual(credentialBundleSchema.parse({ apiKey: 'secret', headers: { 'x-api-version': '2026' } }).headers, { 'x-api-version': '2026' });
  for (const name of ['Host', 'CONTENT-LENGTH', 'Connection', 'cookie', 'proxy-authorization', 'transfer-encoding', 'upgrade', 'keep-alive', 'te', 'trailer', 'bad name', 'x-a\r\nx-b']) {
    assert.equal(credentialBundleSchema.safeParse({ apiKey: '', headers: { [name]: 'x' } }).success, false, name);
  }
  assert.equal(credentialBundleSchema.safeParse({ apiKey: 'x\r\ny', headers: {} }).success, false);
  assert.equal(credentialBundleSchema.safeParse({ apiKey: '', headers: { 'x-key': 'x\ny' } }).success, false);
});

test('路由输入允许含斜线的上游 ID 但不允许 alias 注入 modelCode', () => {
  const input = { providerId: 'p', modelCode: 'model-v1', upstreamModelId: 'org/model', name: '模型' };
  assert.equal(routeInputSchema.parse(input).upstreamModelId, 'org/model');
  assert.equal(routeInputSchema.safeParse({ ...input, modelCode: 'org/model' }).success, false);
});

test('持久化定义拒绝在 Provider 内混入密钥与头值', () => {
  const provider = { id: 'p', code: 'A', name: '甲', endpoint: 'https://example.test/v1', enabled: true, credentialRef: null, headerNames: [], hasCredentials: false };
  assert.equal(definitionsSchema.safeParse({ providers: [provider], routes: [] }).success, true);
  assert.equal(definitionsSchema.safeParse({ providers: [{ ...provider, apiKey: 'do-not-persist' }], routes: [] }).success, false);
  assert.deepEqual(publicProvider({ ...provider, protocol: 'chat', credentialRef: 'private-reference', hasCredentials: true }), { id: 'p', code: 'A', name: '甲', endpoint: 'https://example.test/v1', protocol: 'chat', enabled: true, headerNames: [], hasCredentials: true });
});
