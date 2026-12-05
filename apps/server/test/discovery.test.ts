import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { Repository } from '@buddymux/core/repository';
import { MemoryCredentialStore } from '@buddymux/core/credentials';
import { ManagementService } from '../src/service.ts';
import { readOllamaShowFields } from '../src/model-capabilities.ts';

const gateway = {
  status: () => ({ state: 'stopped', version: null, port: 12322, error: null }),
  start: async () => {}, apply: async () => {}, stop: async () => {},
};

test('发现区分列表路径错误、鉴权拒绝和无效 JSON，不回显上游正文', async t => {
  const paths: string[] = [];
  const agents: Array<string | undefined> = [];
  const server = createServer((request, response) => {
    paths.push(request.url ?? '');
    agents.push(request.headers['user-agent']);
    switch (request.url) {
      case '/v1/models': response.end(JSON.stringify({ data: [{ id: 'qwen3:8b' }] })); return;
      case '/auth/models': response.writeHead(401); break;
      case '/denied/models': response.writeHead(403); break;
      case '/unsupported/models': response.writeHead(405); break;
      case '/other/models': response.writeHead(503); break;
      case '/bad/models': response.writeHead(200); break;
      case '/disconnected/models': request.socket.destroy(); return;
      default: response.writeHead(404);
    }
    response.end('private upstream response');
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const base = `http://127.0.0.1:${address.port}`;
  const repo = new Repository(':memory:');
  t.after(async () => { repo.close(); await new Promise<void>(resolve => server.close(() => resolve())); });
  const service = new ManagementService(repo, new MemoryCredentialStore(), gateway, 'real', '/tmp/unused-models.json', 'fixture-token');
  const saved = await service.createProvider({ name: '本机服务', code: 'local', endpoint: base, uaAllowlist: ['workbuddy'] });
  const id = saved.providers[0].id;

  await t.test('基础地址缺兼容路径时，明确报告 404 和修正方向，不试探其他路径', async () => {
    await assert.rejects(service.discoverModels(id), { code: 'DISCOVERY_LIST_UNAVAILABLE', message: /404.*\/v1/ });
    assert.deepEqual(paths, ['/models']);
  });
  await t.test('填写完整 API 基础地址后，保留带标签的精确模型 ID', async () => {
    await service.updateProvider(id, { endpoint: `${base}/v1` });
    assert.deepEqual(await service.discoverModels(id), { endpoint: `${base}/v1`, models: [{ id: 'qwen3:8b' }] });
    assert.equal(paths.at(-1), '/v1/models');
    assert.equal(agents.at(-1), 'WorkBuddy/5.11.3');
  });
  for (const [label, prefix, code, message] of [
    ['凭据拒绝', '/auth', 'DISCOVERY_AUTH_FAILED', /401.*API Key/],
    ['权限不足', '/denied', 'DISCOVERY_AUTH_FAILED', /403.*权限/],
    ['列表接口不支持', '/unsupported', 'DISCOVERY_LIST_UNAVAILABLE', /405.*手填模型 ID/],
    ['其它 HTTP 失败', '/other', 'DISCOVERY_FAILED', /503/],
    ['响应不是 JSON', '/bad', 'INVALID_MODEL_LIST', /JSON/],
    ['连接未收到 HTTP 响应', '/disconnected', 'DISCOVERY_FAILED', /未能读取.*响应/],
  ] as const) {
    await t.test(`${label}有单独提示，不回显上游正文`, async () => {
      await service.updateProvider(id, { endpoint: `${base}${prefix}` });
      await assert.rejects(service.discoverModels(id), (error: unknown) => {
        assert.ok(error instanceof Error && 'code' in error);
        assert.equal(error.code, code);
        assert.match(error.message, message);
        assert.doesNotMatch(error.message, /private upstream response/);
        return true;
      });
    });
  }
});

test('模型发现逐字段返回白名单声明并以精确目录补缺', async t => {
  let mode = 'ok'; let redirected = 0;
  const server = createServer((request, response) => {
    if (request.url === '/escape') { redirected++; response.end('{}'); return; }
    if (mode === 'redirect') { response.writeHead(302, { location: '/escape' }); response.end(); return; }
    if (mode === 'invalid') { response.end(JSON.stringify({ data: [{ id: 42, secret: 'upstream-secret' }] })); return; }
    response.end(JSON.stringify({ data: [
      { id: 'gpt-4o', capabilities: { tools: false, reasoning: 'false', inputModalities: null } },
      { id: 'gpt-4o', supports_tools: true, max_output_tokens: 12 },
      { id: 'gpt-4o-mini', input_modalities: [] },
      { id: 'openrouter/model', context_length: 1000, top_provider: { max_completion_tokens: 200 }, architecture: { input_modalities: ['Text', 'image', 'PDF', 'pdf'], output_modalities: ['text'] }, supported_parameters: ['tools'] },
      { id: 'models.dev/model', limit: { context: 1200, output: 230 }, modalities: { input: ['text', 'pdf'], output: ['text', 'audio'] }, tool_call: false },
      { id: 'custom/model', context: 999999, context_length: Number.MAX_SAFE_INTEGER + 1, max_tokens: 56, multimodal: true, supported_parameters: ['stream'], secret: 'upstream-secret' },
      { id: 'GPT-4o' }, { id: 'org/gpt-4o' }, { id: 'gpt-4o-unknown' },
      { id: 'generic-limit', limit: { context: 999, output: 23 }, modalities: { input: ['unsupported'] }, tool_call: 'false' },
      { id: 'partial-modalities', modalities: { input: ['text', 'image'], output: 'unknown' } },
      { id: 'partial-structured', limit: { context: 300, output: 'not-a-number' }, modalities: { input: ['image'] } },
    ] }));
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as any;
  const endpoint = `http://127.0.0.1:${address.port}/v1`;
  const repo = new Repository(':memory:');
  const service = new ManagementService(repo, new MemoryCredentialStore(), gateway, 'demo', '/tmp/unused-models.json', 'local-token', endpoint);
  t.after(async () => { repo.close(); await new Promise<void>(resolve => server.close(() => resolve())); });
  await service.createProvider({ code: 'A', name: '演示', endpoint, apiKey: 'secret' });
  const id = service.state().providers[0].id;
  const found = await service.discoverModels(id);
  await t.test('发现响应标明实际查询的已保存端点', () => {
    assert.equal(found.endpoint, endpoint);
  });
  await t.test('目录只补缺并保留重复 ID 的首个有效声明', () => {
    assert.deepEqual(found.models.slice(0, 2), [
      { id: 'gpt-4o', capabilities: { inputModalities: ['text', 'image'], outputModalities: ['text'], tools: false, maxOutputTokens: 12 }, capabilitySources: { inputModalities: 'catalog', outputModalities: 'catalog', tools: 'upstream', maxOutputTokens: 'upstream' } },
      { id: 'gpt-4o-mini', capabilities: { inputModalities: [], outputModalities: ['text'] }, capabilitySources: { inputModalities: 'upstream', outputModalities: 'catalog' } },
    ]);
  });
  await t.test('识别 OpenRouter 明确字段和 PDF 输入', () => {
    assert.deepEqual(found.models[2], { id: 'openrouter/model', capabilities: { contextWindow: 1000, maxOutputTokens: 200, inputModalities: ['text', 'image', 'pdf'], outputModalities: ['text'], tools: true }, capabilitySources: { contextWindow: 'upstream', maxOutputTokens: 'upstream', inputModalities: 'upstream', outputModalities: 'upstream', tools: 'upstream' } });
  });
  await t.test('识别 models.dev 明确字段和工具的显式否定', () => {
    assert.deepEqual(found.models[3], { id: 'models.dev/model', capabilities: { contextWindow: 1200, maxOutputTokens: 230, inputModalities: ['text', 'pdf'], outputModalities: ['text', 'audio'], tools: false }, capabilitySources: { contextWindow: 'upstream', maxOutputTokens: 'upstream', inputModalities: 'upstream', outputModalities: 'upstream', tools: 'upstream' } });
  });
  await t.test('不猜测能力或回显原始元数据', () => {
    assert.deepEqual(found.models.slice(4, 8), ['custom/model', 'GPT-4o', 'org/gpt-4o', 'gpt-4o-unknown'].map(id => ({ id })));
    assert.equal(JSON.stringify(found).includes('upstream-secret'), false);
  });
  await t.test('普通 limit 或单个模态字段不足以识别结构化能力；确认格式后只取有效字段', () => {
    assert.deepEqual(found.models.slice(8), [
      { id: 'generic-limit' },
      { id: 'partial-modalities' },
      { id: 'partial-structured', capabilities: { contextWindow: 300, inputModalities: ['image'] }, capabilitySources: { contextWindow: 'upstream', inputModalities: 'upstream' } },
    ]);
  });
  await t.test('拒绝重定向和无效列表，支持取消', async () => {
    mode = 'redirect';
    await assert.rejects(service.discoverModels(id), (error: unknown) => {
      assert.ok(error instanceof Error && 'code' in error);
      assert.equal(error.code, 'DISCOVERY_REDIRECT');
      assert.match(error.message, /302.*重定向/);
      assert.doesNotMatch(error.message, /\/escape/);
      return true;
    });
    assert.equal(redirected, 0);
    mode = 'invalid';
    await assert.rejects(service.discoverModels(id), { code: 'INVALID_MODEL_LIST' });
    const abort = new AbortController(); abort.abort();
    await assert.rejects(service.discoverModels(id, abort.signal));
  });
});

test('Ollama /api/show 的显式能力字段可安全转换为上游声明', () => {
  assert.deepEqual(readOllamaShowFields({
    capabilities: ['completion', 'vision', 'tools', 'thinking'],
    thinking: { values: [false, true], default: true },
    model_info: { 'qwen35.context_length': 262144, 'qwen35.embedding_length': 4096 },
  }), {
    contextWindow: 262144,
    inputModalities: ['text', 'image'],
    tools: true,
    reasoning: true,
    canDisableReasoning: true,
  });
  assert.deepEqual(readOllamaShowFields({
    capabilities: ['completion'],
    model_info: { 'qwen3.context_length': 'bad', 'other.context_length': 1 },
  }), {
    contextWindow: 1,
    inputModalities: ['text'],
    tools: false,
    reasoning: false,
  });
  assert.deepEqual(readOllamaShowFields({ model_info: { 'x.context_length': 999 } }), {});
});
