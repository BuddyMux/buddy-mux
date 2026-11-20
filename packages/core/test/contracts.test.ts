import assert from 'node:assert/strict';
import test from 'node:test';
import { capabilitiesSchema, credentialBundleSchema, definitionsSchema, providerInputSchema, publicProvider, routeInputSchema } from '../../contracts/src/index.ts';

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
