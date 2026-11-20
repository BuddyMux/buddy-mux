# BuddyMux 模型能力识别增量 实施计划

**目标：** 让添加路由时逐字段采用有效上游能力与精确目录默认，保留未知和手工修改，并安全同步已知能力。

**架构：** 管理服务从已保存 Provider 的 `/models` 读取元数据，按明确字段白名单解析，与本地只读目录逐字段合并。新增可选来源信息以兼容既有能力 JSON；Web 保存和 WorkBuddy 投影区分真实 `false` 与未知，网关继续原样转发。

**技术栈：** TypeScript、Zod、Node 22.13+、node:test、SQLite、Fastify、Vue 3、Element Plus。

---

> **执行方式：** 使用 `superpowers:subagent-driven-development`（推荐）或 `superpowers:executing-plans`，按 Task 1 → Task 2 → Task 3 → Task 4 执行与审查；以复选框追踪步骤。已有用户继续授权，不重复询问批准。此计划是契约和验证蓝图，不是构建或实机报告。

## 全局约束

- 只在 `/Users/mac/WorkBuddy/BuddyMux` 工作；Teld 不读、不写、不运行任何命令。安装由用户完成；缺有效依赖即记录阻塞，不自动安装或绕过。不执行 Git、clone/worktree、部署。
- 本计划所有测试文件在 BuddyMux；仅内存或隔离的临时夹具和回环 mock。本设计阶段不访问真实 WorkBuddy。之后若验证真实 WorkBuddy 客户端，只做本轮明确授权的测试项：使用隔离 BuddyMux 数据目录生成的专用 owner、唯一测试 alias、无真实凭据的本机回环 mock；首选隔离客户端配置。不触碰现有 owner/条目，不使用真实上游，不尝试恢复覆盖，不得改变任何原有内容。无法保证不变则改用合成配置或隔离副本并报告真实客户端未实测。
- 只有已保存 Provider 的显式 `GET /models`，无推理探测、重定向、远程目录或秘密外传。保持 Host/Origin/会话/CSRF 及回环约束。不得将原始上游 JSON、密钥、请求头值或本机 token 导入状态/日志。
- 默认继续不自动启动网关、不自动同步；saved/applied/synced 独立。既有路由只有用户保存才变化；发现、重启、重新应用不刷新其能力。保留历史数据和非 BuddyMux WorkBuddy 项。
- 下述测试均从绝对项目路径调用既有 `scripts/test.mjs`；脚本将子进程 cwd 固定在 BuddyMux 根。只有用户安装完所需依赖且工具可用时才执行命令。每个任务先观察指定业务断言失败，再执行该任务的最小实现和复验；缺模块/依赖不算有效 RED。由于现行禁止 Git，每个检查点只在 `docs/PROGRESS.md` 记录而不提交。

## 共享契约

```ts
export type CapabilityKey = keyof Capabilities;
export type CapabilitySource = 'manual' | 'upstream' | 'catalog' | 'unknown';
export type CapabilitySources = Partial<Record<CapabilityKey, CapabilitySource>>;
export interface DiscoveredModel {
  id: string;
  capabilities?: Partial<Capabilities>;
  capabilitySources?: CapabilitySources;
}
```

- 发现路径、顶层 `models: DiscoveredModel[]` 以及各项精确 `id` 均不变；响应另带 `endpoint`（本次实际查询的已保存端点）。Web 将结果与 Provider ID、端点绑定；发现式创建随请求发送 `discoveryEndpoint`，保存事务在写入前核对当前端点，否则返回 `DISCOVERY_ENDPOINT_CHANGED`。此字段不持久化，手填不发送。允许上游模型列表只有基本身份字段；只有 `id` 参与模型匹配，其余普通列表元信息不作为能力。能力名和 `capabilities` 扩展只按下面的白名单解释，不要求所有 OpenAI 兼容端点实现这些扩展。未知模型允许只返回 `{id}`。可选 `capabilities` 只包含已解析字段；可选 `capabilitySources` 标记已解析字段的来源。留空、缺失及 `null` 不等于 `false`。
- 路由延续完整 `Capabilities`，新增可选同名 `capabilitySources`。历史记录没有来源时保留原值和原投影；不在例行保存时推断其来源。设置已有历史路由的能力时仍保持旧形态和值语义，不要求自动迁移；新记录带来源时，缺键或 `unknown` 都表示未声明。兼容字段中的默认 `false`、`['text']`、`[]`、`null` 在未知时不是事实；由 UI 以及投影层按来源判定。API、持久化、状态、无密钥导出和导入共同读懂可选来源。
- 原 `POST /api/routes` / `PUT /api/routes/:id` 路径不改。创建时支持部分 `capabilities`，且可携带本次发现返回的 `capabilitySources`；没有来源的显式能力值标为 `manual`，无值回落本地目录。手填时无发现体，也匹配同一目录，不发网络请求。编辑时仅提交修改字段作为 `capabilities` 对象；服务端按字段合并，保留未编辑值及来源，自动以 `manual` 标记明确修改；只更新启用/发布时完全不发能力。对于旧客户端提交全量能力，已有来源且值未变的键沿用原来源，以免旧客户端把所有自动值变成手工值；若新客户端需要把同值标记为手工，需对该键一并明确提交 `manual`。新路由需要保留原始 ID 与 route 的 `modelCode` 解耦。
- 上游读取独立的可选字段模式，不给缺失字段填充旧 defaults。优先读 `capabilities` 下同名八字段，再读同名顶层字段和明确语义的别名。数值接受正的安全整数；布尔只认 `true`/`false`；列表校验元素类型与白名单，不强制字符串含义不明的字段。有效 `[]` 表示显式空列表，空值/畸形字段独立忽略。模态允许规范化小写并去重，不根据名称文本猜测。冲突时同字段取第一个合法候选值，显式 `false`、`[]` 不被 fallback 吞掉。
- 建议兼容明确等价的 `context_window`、`max_output_tokens`、`input_modalities`、`output_modalities`、`supports_tool_call`/`supports_tools`、`supports_reasoning`、`reasoning_efforts`、`can_disable_reasoning`。`supportsImages: true/false` 或 `supports_images: true/false` 只直接描述图像输入；若没有完整模态列表，则用受限文本+图像或文本表示已声明的图像能力，不将该指示扩展为图像输出。`context`、`max_tokens` 和笼统 `multimodal` 语义不可靠，不映射。重复 ID 保留首条的冲突字段并只从后续项补缺；本地目录在整组上游声明处理完成后才填空。
- 目录只起始收录已核实的 `gpt-4o`（[OpenAI 模型页](https://developers.openai.com/api/docs/models/gpt-4o)）与 `gpt-4o-mini`（[OpenAI 模型页](https://developers.openai.com/api/docs/models/gpt-4o-mini)），最低只需给 `inputModalities: ['text','image']`、`outputModalities: ['text']`。源码每条保留公开链接和精确 ID；若补其他字段应有可复核依据。`GPT-4o`、`org/gpt-4o`、`gpt-4o-unknown` 不是同一 ID。不得凭营销名称或匹配前缀推断私有代理能力；目录描述原模型默认，不保证所配上游兼容。

### Task 1: 识别列表中的模型能力

**涉及文件：**
- 新建：`apps/server/src/model-capabilities.ts`
- 修改：`packages/contracts/src/index.ts:22-33`、`apps/server/src/service.ts:155-169`
- 测试：`apps/server/test/discovery.test.ts:8-31`、`packages/core/test/contracts.test.ts`

**接口：** `readUpstreamFields(row: unknown): Partial<Capabilities>`；`catalogCapabilities(id: string): Partial<Capabilities>`；`mergeDiscoveredCapabilities(id: string, upstream: Partial<Capabilities>): DiscoveredModel`；`ManagementService.discoverModels(id: string, signal?: AbortSignal): Promise<{endpoint: string; models: DiscoveredModel[]}>`。

- [ ] **Step 1：写失败测试。** 将既有 mock 成功分支替换为下面的 body；保留 redirect、无效列表与取消用例。用明确断言保证 null 和字符串 false 不掩盖视觉默认，显式布尔 false 保留，未知只带 ID。

```ts
const body = { data: [
  { id: 'gpt-4o', capabilities: { tools: false, reasoning: 'false', inputModalities: null }, secret: 'upstream-secret' },
  { id: 'gpt-4o', max_output_tokens: 12 },
  { id: 'org/model', context: 999999, secret: 'upstream-secret' },
  { id: 'gpt-4o-unknown' },
] };
response.end(JSON.stringify(body));
```

```ts
const found = await service.discoverModels(id);
const vision = found.models.find((model: { id: string }) => model.id === 'gpt-4o');
assert.deepEqual(vision?.capabilities?.inputModalities, ['text', 'image']);
assert.deepEqual(vision?.capabilities?.outputModalities, ['text']);
assert.equal(vision?.capabilities?.tools, false);
assert.equal(vision?.capabilities?.reasoning, undefined);
assert.equal(vision?.capabilities?.maxOutputTokens, 12);
assert.equal(vision?.capabilitySources?.tools, 'upstream');
assert.equal(vision?.capabilitySources?.inputModalities, 'catalog');
assert.deepEqual(found.models.find((model: { id: string }) => model.id === 'gpt-4o-unknown'), { id: 'gpt-4o-unknown' });
assert.equal(JSON.stringify(found).includes('upstream-secret'), false);
```

- [ ] **Step 2：运行确认失败。** `node /Users/mac/WorkBuddy/BuddyMux/scripts/test.mjs apps/server/test/discovery.test.ts packages/core/test/contracts.test.ts`。预期 FAIL：模型仅返回 ID，`vision.capabilities?.inputModalities` 是 `undefined` 而非 `['text','image']`。

- [ ] **Step 3：写最小实现。** 在 `packages/contracts/src/index.ts` 替换原能力 schema 块，在 `defaultCapabilities` 后加入本计划共享契约中的四个类型定义。保留原具体默认，另导出无默认部分值 schema。

```ts
const capabilityFields = {
  contextWindow: z.number().int().positive().nullable(),
  maxOutputTokens: z.number().int().positive().nullable(),
  inputModalities: z.array(nonemptyString),
  outputModalities: z.array(nonemptyString),
  tools: z.boolean(),
  reasoning: z.boolean(),
  reasoningEfforts: z.array(nonemptyString),
  canDisableReasoning: z.boolean(),
};
export const capabilityFieldsSchema = z.strictObject(capabilityFields).partial();
export const capabilitiesSchema = z.strictObject({
  contextWindow: capabilityFields.contextWindow.default(null),
  maxOutputTokens: capabilityFields.maxOutputTokens.default(null),
  inputModalities: capabilityFields.inputModalities.default(['text']),
  outputModalities: capabilityFields.outputModalities.default(['text']),
  tools: capabilityFields.tools.default(false),
  reasoning: capabilityFields.reasoning.default(false),
  reasoningEfforts: capabilityFields.reasoningEfforts.default([]),
  canDisableReasoning: capabilityFields.canDisableReasoning.default(false),
});
export type Capabilities = z.infer<typeof capabilitiesSchema>;
export const defaultCapabilities: Capabilities = capabilitiesSchema.parse({});
```

写入 `apps/server/src/model-capabilities.ts`。`readUpstreamFields` 独立校验每个候选字段，不能对整个来源对象一次 parse 而丢掉合法邻字段。

```ts
import { capabilityFieldsSchema } from '@buddymux/contracts';
import type { Capabilities, CapabilityKey, CapabilitySources, DiscoveredModel } from '@buddymux/contracts';

const names = {
  contextWindow: ['context_window'], maxOutputTokens: ['max_output_tokens'],
  inputModalities: ['input_modalities'], outputModalities: ['output_modalities'],
  tools: ['supports_tool_call', 'supports_tools'], reasoning: ['supports_reasoning'],
  reasoningEfforts: ['reasoning_efforts'], canDisableReasoning: ['can_disable_reasoning'],
} satisfies Record<CapabilityKey, string[]>;
function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : {};
}
export function readUpstreamFields(row: unknown): Partial<Capabilities> {
  const top = record(row);
  const nested = record(top.capabilities);
  const pairs: [CapabilityKey, unknown][] = [];
  for (const key of Object.keys(names) as CapabilityKey[]) {
    const schema = capabilityFieldsSchema.shape[key];
    const candidates = [nested[key], top[key], ...names[key].flatMap(alias => [nested[alias], top[alias]])];
    const valid = candidates.map(value => {
      if (value == null) return undefined;
      let candidate = value;
      if ((key === 'inputModalities' || key === 'outputModalities') && Array.isArray(value)) {
        const allowed = ['text', 'image', 'audio', 'video', 'file'];
        if (!value.every((item): item is string => typeof item === 'string' && allowed.includes(item.trim().toLowerCase()))) return undefined;
        candidate = [...new Set(value.map(item => item.trim().toLowerCase()))];
      }
      if (key === 'reasoningEfforts' && Array.isArray(value) && !value.every(item => ['low', 'medium', 'high', 'xhigh', 'max'].includes(item))) return undefined;
      const parsed = schema.safeParse(candidate);
      return parsed.success ? parsed.data : undefined;
    }).find(value => value !== undefined);
    if (valid !== undefined) pairs.push([key, valid]);
    else if (key === 'inputModalities') {
      const images = [nested.supportsImages, top.supportsImages, nested.supports_images, top.supports_images].find(value => typeof value === 'boolean');
      if (typeof images === 'boolean') pairs.push([key, images ? ['text', 'image'] : ['text']]);
    }
  }
  return Object.fromEntries(pairs) as Partial<Capabilities>;
}
const catalog = new Map<string, { capabilities: Partial<Capabilities>; reference: string }>([
  ['gpt-4o', { capabilities: { inputModalities: ['text', 'image'], outputModalities: ['text'] }, reference: 'https://developers.openai.com/api/docs/models/gpt-4o' }],
  ['gpt-4o-mini', { capabilities: { inputModalities: ['text', 'image'], outputModalities: ['text'] }, reference: 'https://developers.openai.com/api/docs/models/gpt-4o-mini' }],
]);
export function catalogCapabilities(id: string): Partial<Capabilities> {
  return structuredClone(catalog.get(id)?.capabilities ?? {});
}
export function mergeDiscoveredCapabilities(id: string, upstream: Partial<Capabilities>): DiscoveredModel {
  const defaults = catalogCapabilities(id);
  const capabilities = { ...defaults, ...upstream };
  const capabilitySources: CapabilitySources = {};
  for (const key of Object.keys(capabilities) as CapabilityKey[]) {
    capabilitySources[key] = Object.hasOwn(upstream, key) ? 'upstream' : 'catalog';
  }
  return Object.keys(capabilities).length ? { id, capabilities, capabilitySources } : { id };
}
```

在 `service.ts` 加入 `mergeDiscoveredCapabilities` / `readUpstreamFields` 导入，并从 contracts 导入 `type Capabilities`。列表 ID 校验之后替换原 `return`，保持超时、可取消、禁止跳转和脱敏：

```ts
const grouped = new Map<string, Partial<Capabilities>>();
for (const item of value.data as Array<{ id: string }>) {
  grouped.set(item.id, { ...readUpstreamFields(item), ...grouped.get(item.id) });
}
return { models: [...grouped].map(([id, fields]) => mergeDiscoveredCapabilities(id, fields)) };
```

- [ ] **Step 4：运行确认通过。** `node /Users/mac/WorkBuddy/BuddyMux/scripts/test.mjs apps/server/test/discovery.test.ts packages/core/test/contracts.test.ts`。预期 PASS、退出 0；上游元数据显式 false、回落目录、坏字段隔离、上下文模糊别名忽略、重复精确 ID 和既有网络约束均被覆盖。

- [ ] **Step 5：整理。** 检查列表和保存逻辑引用同一 `capabilityFieldsSchema`，避免在服务里复制字段表。若整理改变文件，跑 Step 4 同一命令并保留输出。
- [ ] **Step 6：记录检查点。** 将 RED/GREEN 实际结果归入 `docs/PROGRESS.md`；按本轮门禁不提交 Git。

### Task 2: 持久化逐字段能力

**涉及文件：**
- 修改：`packages/contracts/src/index.ts:75-86`、`packages/core/src/repository.ts:68-73,95-98`、`apps/server/src/service.ts:130-145,199-220`
- 测试：`packages/core/test/core.test.ts`、`apps/server/test/service.test.ts`

**接口：** `ModelRoute.capabilitySources?: CapabilitySources`；`ManagementService.createRoute(input: unknown)`、`ManagementService.updateRoute(id: string, input: unknown)` 签名不改，输入新增部分 `capabilities` 与可选 `capabilitySources`。

- [ ] **Step 1：写失败测试。** 在已有创建路由且无需真实文件的 service 夹具中，使用以下断言；补 SQLite 关闭重开后 `definitions()` 值相同的测试。另从原扁平 JSON 的 fixture（不带来源）读取并断言路由值/版本未改变。

```ts
test('保存能力尊重显式否定和局部手工覆盖，并保留来源', async t => {
  const { service, dir } = await setup(t);
  await service.createProvider(provider);
  const providerId = service.state().providers[0].id;
  const added = await service.createRoute({ providerId, modelCode: 'gpt-4o', upstreamModelId: 'gpt-4o', name: 'Vision', capabilities: { tools: false }, capabilitySources: { tools: 'upstream' } });
  const created = added.routes[0];
  assert.deepEqual(created.capabilities.inputModalities, ['text', 'image']);
  assert.equal(created.capabilitySources?.tools, 'upstream');
  assert.equal(created.capabilitySources?.inputModalities, 'catalog');
  const edited = await service.updateRoute(created.id, { capabilities: { contextWindow: 1234 } });
  const route = edited.routes[0];
  assert.equal(route.capabilities.tools, false);
  assert.equal(route.capabilitySources?.tools, 'upstream');
  assert.equal(route.capabilities.contextWindow, 1234);
  assert.equal(route.capabilitySources?.contextWindow, 'manual');
  const toggled = await service.updateRoute(created.id, { enabled: false });
  assert.deepEqual(toggled.routes[0].capabilitySources, route.capabilitySources);
  const exported = await service.exportDefinitions();
  const reopened = new Repository(join(dir, 'state.db'));
  try { assert.deepEqual(reopened.definitions().routes, exported.routes); }
  finally { reopened.close(); }
  await service.deleteProvider(providerId);
  await service.importDefinitions(exported);
  assert.deepEqual(service.state().routes, exported.routes);
});
```

- [ ] **Step 2：运行确认失败。** `node /Users/mac/WorkBuddy/BuddyMux/scripts/test.mjs packages/core/test/core.test.ts apps/server/test/service.test.ts`。预期 FAIL：原始 strict route schema 拒绝 `capabilitySources`，或断言收不到默认视觉与字段级来源。

- [ ] **Step 3：写最小实现。** 在 `packages/contracts/src/index.ts` 的 `capabilitiesSchema` 后导出 `capabilitySourcesSchema`；读取 schema 的路由字段仍保留完整能力，写入专门用 `routePatchSchema`。新增 `capabilitySources` 时不要把已有 routeSchema 的 id/alias 纳入可写入字段。

```ts
const capabilitySourceSchema = z.enum(['manual', 'upstream', 'catalog', 'unknown']);
export const capabilitySourcesSchema = z.partialRecord(capabilityFieldsSchema.keyof(), capabilitySourceSchema);
```

在 `routeInputSchema` 的 `capabilities` 下增加 `capabilitySources: capabilitySourcesSchema.optional()`，让定义/导入/导出可读写；在 `routeSchema` 定义之前添加：

```ts
export const routePatchSchema = routeInputSchema.partial().extend({
  capabilities: capabilityFieldsSchema.optional(),
  capabilitySources: capabilitySourcesSchema.optional(),
});
```

在 `service.ts` 导入新 schema 及 `CapabilityKey` / `CapabilitySources`，另导入 `catalogCapabilities`。用下列代码替换 `saveRoute` 中从 `previousInput` 解构到 `const route = …` 的部分，保留 `repo.replace()` 及返回状态：

```ts
const { id: _id, alias: _alias, ...previousInput } = previous ?? {};
const parsed = parse<ReturnType<typeof routePatchSchema.parse>>(routePatchSchema, input);
const { capabilities: supplied, capabilitySources: suppliedSources, ...changes } = parsed;
const data = parse<ReturnType<typeof routeInputSchema.parse>>(routeInputSchema, { ...previousInput, ...changes });
const provider = definitions.providers.find(item => item.id === data.providerId) ?? missing('Provider');
const alias = `${provider.code}/${data.modelCode}`;
if (definitions.routes.some(item => item.id !== id && item.alias === alias)) conflict();
const sameIdentity = previous?.providerId === data.providerId && previous?.upstreamModelId === data.upstreamModelId;
const defaults = sameIdentity && previous ? previous.capabilities : catalogCapabilities(data.upstreamModelId);
const capabilities = capabilitiesSchema.parse({ ...defaults, ...supplied });
let capabilitySources: CapabilitySources | undefined;
if (!sameIdentity || previous?.capabilitySources !== undefined) {
  capabilitySources = sameIdentity ? { ...previous?.capabilitySources } :
    Object.fromEntries(Object.keys(defaults).map(key => [key, 'catalog']));
  for (const key of Object.keys(supplied ?? {}) as CapabilityKey[]) {
    const unchanged = sameIdentity && JSON.stringify(defaults[key]) === JSON.stringify(supplied?.[key]);
    const source = suppliedSources?.[key];
    if (sameIdentity && unchanged && source !== 'manual') continue;
    capabilitySources[key] = !previous && (source === 'upstream' || source === 'catalog') ? source : 'manual';
  }
}
const route = { ...data, id: id ?? randomUUID(), alias, capabilities, capabilitySources };
```

使用不带默认的 `capabilityFieldsSchema` 保证局部补丁不会引入默认字段。人为清空 token 上限仍允许 `null`，投影源保持手工且无已知数字。来源仅作提示，不是授权信息；输入缺少字段时不能只通过提交来源将其变成已知。

数据库不加列；在现有 JSON 列内使用两种形态（全量能力没有 `capabilities` 键，故可无歧义识别）：

```ts
function encodeRouteCapabilities(route: ModelRoute): string {
  return JSON.stringify(route.capabilitySources === undefined ? route.capabilities : {
    capabilities: route.capabilities,
    capabilitySources: route.capabilitySources,
  });
}
function decodeRouteCapabilities(raw: string): { capabilities: unknown; capabilitySources?: unknown } {
  const parsed: unknown = JSON.parse(raw);
  if (typeof parsed === 'object' && parsed !== null && 'capabilities' in parsed) {
    return { capabilities: parsed.capabilities, capabilitySources: 'capabilitySources' in parsed ? parsed.capabilitySources : undefined };
  }
  return { capabilities: parsed };
}
```

在 `repository.ts` 导入 `type ModelRoute`，读取路由时 `...decodeRouteCapabilities(row.capabilities)`，写入 `encodeRouteCapabilities(route)`；两个路径继续经 `definitionsSchema` 严格校验。导出路由仍来自 `repo.definitions()`，导入使用扩展后的 `routeSchema`，不推断或清除旧备份里的值。若 route 所属 Provider 或精确 `upstreamModelId` 被改为不同对象，不继承旧对象的自动来源；未变更 identity 的例行编辑不重新查上游。

- [ ] **Step 4：运行确认通过。** `node /Users/mac/WorkBuddy/BuddyMux/scripts/test.mjs packages/core/test/core.test.ts apps/server/test/service.test.ts`。预期 PASS、退出 0。显式 false/未知、逐字段修改、目录影响新路由但不追改旧路由、历史数据和来源持久化都成立。

- [ ] **Step 5：整理。** 确保 route 模式没有重复字段表，Repository 只在 JSON 编解码处增加分支；重跑 Step 4。
- [ ] **Step 6：记录检查点。** 汇总隔离 fixture 的创建、重开、导入导出、启用与发布用例；不访问真实 SQLite，不提交 Git。

### Task 3: 编辑带来源的能力

**涉及文件：**
- 修改：`apps/web/src/components/DiscoverDialog.vue:1-84,90-118`、`apps/web/src/components/RouteDrawer.vue:1-58,61-74`、`apps/web/src/components/RouteList.vue:1-21`、`apps/web/src/model.ts:55-77`、`apps/web/src/App.vue:130-141`
- 测试：`apps/web/test/discovery.test.ts`、`apps/web/test/model.test.ts`、`apps/web/test/state.test.ts`、`apps/web/test/mutation.test.ts`

**接口：** 读取发现 `DiscoveredModel` 与路由 `ModelRoute`；`capabilityStatus(value: boolean, source: CapabilitySource | 'legacy' | undefined): string`；原始 ID/合法映射、取消、刷新和保存失败保持已有组件机制。

- [ ] **Step 1：写失败测试。** 在 `apps/web/test/model.test.ts` 加 `import * as capabilityApi from '../src/model.ts';` 和下面两个用例（`capabilitiesDraft` 已在该文件导入）。命名空间加载保留测试执行；找不到新增行为时应由自定义断言报错而不是 ESM 链接失败。

```ts
test('工具能力文案区分未知和确知否定', () => {
  const { capabilityStatus } = capabilityApi as unknown as { capabilityStatus?: (value: boolean, source: string) => string };
  assert.equal(typeof capabilityStatus, 'function', '界面必须能区分未知与明确否定');
  assert.equal(capabilityStatus!(false, 'unknown'), '未知');
  assert.equal(capabilityStatus(false, 'upstream'), '不支持（上游声明）');
  assert.equal(capabilityStatus(true, 'manual'), '支持（手工）');
  assert.equal(capabilityStatus(true, 'catalog'), '支持（模型默认）');
});
test('触摸未知布尔字段后明确选 false 仍发手工覆盖', () => {
  const { manualCapabilityPatch } = capabilityApi as unknown as { manualCapabilityPatch?: (draft: ReturnType<typeof capabilitiesDraft>, touched: string[]) => unknown };
  assert.equal(typeof manualCapabilityPatch, 'function', '表单必须用局部覆写保留其他来源');
  const draft = capabilitiesDraft({
    contextWindow: null, maxOutputTokens: null, inputModalities: ['text', 'image'],
    outputModalities: ['text'], tools: false, reasoning: true,
    reasoningEfforts: ['high'], canDisableReasoning: true,
  });
  assert.deepEqual(manualCapabilityPatch(draft, ['tools']), {
    capabilities: { tools: false }, capabilitySources: { tools: 'manual' },
  });
});
```

- [ ] **Step 2：运行确认失败。** `node /Users/mac/WorkBuddy/BuddyMux/scripts/test.mjs apps/web/test/discovery.test.ts apps/web/test/model.test.ts apps/web/test/state.test.ts apps/web/test/mutation.test.ts`。预期 FAIL：`capabilityStatus` 导出未定义，或知识缺失时旧稿仍显示“未声明支持”；表单仍提交全量默认。

- [ ] **Step 3：写最小实现。** 在 `model.ts` 加展示纯函数：

```ts
export function capabilityStatus(value: boolean, source: CapabilitySource | 'legacy' | undefined): string {
  if (source === undefined || source === 'unknown') return '未知';
  if (source === 'legacy') return value ? '已保存支持' : '未声明支持';
  const text = { manual: '手工', upstream: '上游声明', catalog: '模型默认' }[source];
  return `${value ? '支持' : '不支持'}（${text}）`;
}
```

从共享 contracts 导入 `CapabilitySource`、`CapabilityKey`、`CapabilitySources` 和 `DiscoveredModel`。在 `model.ts` 紧随 `serializeCapabilities` 定义保存补丁帮助函数。布尔控件由三态选择取代开关，`unknown` 仅展示为当前状态，不选择时不发对应字段，明确选择 `false` 必须计入 `touched`，即使兼容值已经是 `false`。

```ts
export function manualCapabilityPatch(draft: CapabilitiesDraft, touched: Iterable<CapabilityKey>): { capabilities: Partial<Capabilities>; capabilitySources: CapabilitySources } {
  const complete = serializeCapabilities(draft);
  const keys = [...new Set(touched)];
  return {
    capabilities: Object.fromEntries(keys.map(key => [key, complete[key]])),
    capabilitySources: Object.fromEntries(keys.map(key => [key, 'manual'])),
  };
}
```

在 `DiscoverDialog.vue` 删除 `defaultCapabilities` 导入，改导入 `type DiscoveredModel`；在 `models` 定义后增加 `const metadata = ref(new Map<string, DiscoveredModel>());`。在 `discover()` 令 `api.post<{models: DiscoveredModel[]}>` 使用共享类型，保留原响应形态校验及错误处理；在 `models.value` 成功赋值之后增加 `metadata.value = new Map(response.models.map(model => [model.id, model]));`。用下列代码代替 `save()` 内原 `parseAppState(await api.post(...))`：

```ts
const meta = manualMode.value ? undefined : metadata.value.get(row.upstreamModelId);
parseAppState(await api.post('/api/routes', {
  providerId: props.provider.id, modelCode: row.modelCode, upstreamModelId: row.upstreamModelId,
  name: row.upstreamModelId, enabled: true,
  ...(meta?.capabilities ? { capabilities: meta.capabilities, capabilitySources: meta.capabilitySources } : {}),
}));
```

`App.vue:138` 将更新 body 替换成 `JSON.stringify({ [field]: value })`，如 `routeInput` 无其他使用点就移除其导入。在 `RouteDrawer.vue` 增加 `const touched = reactive(new Set<CapabilityKey>());`，给两个数值输入、两个模态选择、工具/思考选择、强度与能否关闭思考选择的 `@change` 分别绑定 `touched.add('contextWindow')`、`maxOutputTokens`、`inputModalities`、`outputModalities`、`tools`、`reasoning`、`reasoningEfforts`、`canDisableReasoning`；用 `touched.size > 0` 识别草稿，重新读取后调用 `touched.clear()`。在 `save()` 将 `JSON.stringify(routeInput(baseline.value, { capabilities }))` 替换为 `JSON.stringify(manualCapabilityPatch(draft, touched))`，删除局部 `capabilities` 和无用导入。不得主动清掉未编辑的思考相关字段。工具、思考及允许关闭思考在原生 `select` 用 `value="true"`、`value="false"`，并在变更时转换成布尔值；未知用空值展示，不把未知写成明确否定。存量路由没有来源时仍展示已保存值，来源文案为历史声明，不展示成上游事实。

在 `RouteList.vue` 增加函数以统一桌面和移动摘要。桌面能力列原工具/思考三元表达式改用 `summary(row, 'tools')` 与 `summary(row, 'reasoning')`，另加 `summary(row, 'inputModalities')` 显示视觉输入；移动能力段同样替换，给视觉另加标签。说明文案更新为 `UI.md` 6、7 节，不口头宣称实测。

```ts
function summary(route: ModelRoute, key: 'tools' | 'reasoning' | 'inputModalities'): string {
  const value = key === 'inputModalities' ? route.capabilities.inputModalities.includes('image') : route.capabilities[key];
  return capabilityStatus(value, route.capabilitySources === undefined ? 'legacy' : route.capabilitySources[key]);
}
```

- [ ] **Step 4：运行确认通过。** `node /Users/mac/WorkBuddy/BuddyMux/scripts/test.mjs apps/web/test/discovery.test.ts apps/web/test/model.test.ts apps/web/test/state.test.ts apps/web/test/mutation.test.ts`。预期 PASS、退出 0。任务交付若获准启动隔离 demo，人工检查一个显式 false、一个已知视觉默认、一个自定义 unknown 路由，再修改单字段确认其他来源保留；未启动则标未实测。

- [ ] **Step 5：整理。** 保证桌面和窄屏复用 `summary`，三态和来源复用 `capabilityStatus`；重跑 Step 4，不改变既有焦点和冲突处理。
- [ ] **Step 6：记录检查点。** 区分行为测试和是否实际在隔离 demo 验证；本轮不提交 Git。

### Task 4: 同步只投影确知值

**涉及文件：**
- 修改：`packages/workbuddy-adapter/src/index.ts:56-84`
- 测试：`packages/workbuddy-adapter/test/adapter.test.ts`、`apps/server/test/runtime.test.ts`

**接口：** `createEntries(snapshot: ProjectionSnapshot, owner: string, gatewayBaseUrl: string): Record<string, unknown>[]` 和 `projectConfig` 的签名不变，只调整新路由的能力投影。

- [ ] **Step 1：写失败测试。** 从既有 `createEntries` 夹具取得发布路由，在该路由携带新来源时代入下列断言；另在旧来源缺失的夹具复核原输出，并用 `projectConfig` 检查非自有条目对象、未知顶层字段以及老的自有 `supportsReasoning` 键得到正确保留/清理。

```ts
test('新投影保留明确 false，但不声明未知能力', () => {
  const source = snapshot();
  const route = source.routes[0];
  route.capabilities = { ...route.capabilities, tools: false, inputModalities: ['text', 'image'] };
  route.capabilitySources = { tools: 'upstream', inputModalities: 'catalog' };
  const [projected] = createEntries(source, owner, 'http://127.0.0.1:18081');
  assert.equal(projected?.supportsToolCall, false);
  assert.equal(projected?.supportsImages, true);
  assert.equal(Object.hasOwn(projected ?? {}, 'supportsReasoning'), false);
  const foreign = { id: 'external/model', supportsReasoning: false };
  const config = { future: { keep: true }, models: [foreign, { ...entry, supportsReasoning: true }] };
  const replaced = projectConfig(config, [projected], owner) as { future: unknown; models: Array<Record<string, unknown>> };
  assert.deepEqual(replaced.future, config.future);
  assert.deepEqual(replaced.models[0], foreign);
  assert.equal(Object.hasOwn(replaced.models[1], 'supportsReasoning'), false);
});
```

- [ ] **Step 2：运行确认失败。** `node /Users/mac/WorkBuddy/BuddyMux/scripts/test.mjs packages/workbuddy-adapter/test/adapter.test.ts apps/server/test/runtime.test.ts`。预期 FAIL：旧 adapter 仍写 `supportsReasoning: false`，`Object.hasOwn(...)` 是 `true`。

- [ ] **Step 3：写最小实现。** 在路由投影回调中定义已知判断；显式 false 应投影，未知不写可选支持标记。输入图像识别由已知 `inputModalities` 决定；`reasoning` 对象/映射仍只在明确支持思考时输出，依赖项也区分已知和未知。`buddyMuxCapabilities` 对新格式只放已知字段，对旧格式保留原全量。不要把来源或目录链接投影给 WorkBuddy，不改变 `managedFields` 的清除策略，避免旧自有能力布尔残留。

```ts
const known = (key: keyof typeof capabilities): boolean => {
  if (route.capabilitySources === undefined) return true;
  const source = route.capabilitySources[key];
  return source !== undefined && source !== 'unknown';
};
const projectedCapabilities = Object.fromEntries(Object.entries(capabilities).filter(([key]) => known(key as keyof typeof capabilities)));
const supportFields = {
  ...(known('tools') ? { supportsToolCall: capabilities.tools } : {}),
  ...(known('inputModalities') ? { supportsImages: capabilities.inputModalities.includes('image') } : {}),
  ...(known('reasoning') ? { supportsReasoning: capabilities.reasoning } : {}),
};
```

在 `createEntries` 的 `snapshot.routes.filter(...).map(...)` 回调中，保留 Provider 查找、`const capabilities = route.capabilities;`，接上上段代码；用下段替换原 `const levels` 至 `return` 结束。`projectConfig` 不改，避免改变 owner 合并、冲突拒绝、锁和备份的既有行为。

```ts
const levels = ['low', 'medium', 'high', 'xhigh', 'max'];
const effortsKnown = known('reasoningEfforts');
const disableKnown = known('canDisableReasoning');
const supportedEfforts = effortsKnown ? levels.filter(level => capabilities.reasoningEfforts.includes(level)) : [];
const reasoning = known('reasoning') && capabilities.reasoning && (effortsKnown || disableKnown) ? {
  ...(effortsKnown ? {
    supportedEfforts,
    defaultEffort: supportedEfforts.includes('high') ? 'high' : (supportedEfforts.at(-1) ?? null),
  } : {}),
  ...(disableKnown ? { canDisableThinking: capabilities.canDisableReasoning } : {}),
} : undefined;
const thinkingLevelMap = reasoning ? {
  ...(effortsKnown ? { minimal: null, ...Object.fromEntries(levels.map(level => [level, supportedEfforts.includes(level) ? level : null])) } : {}),
  ...(disableKnown ? { off: capabilities.canDisableReasoning ? 'none' : null } : {}),
} : undefined;
return {
  id: route.alias,
  name: route.name,
  vendor: provider.name,
  url: `${base.origin}/v1/chat/completions`,
  apiKey: snapshot.token,
  ...(known('contextWindow') && capabilities.contextWindow !== null ? { maxInputTokens: capabilities.contextWindow } : {}),
  ...(known('maxOutputTokens') && capabilities.maxOutputTokens !== null ? { maxOutputTokens: capabilities.maxOutputTokens } : {}),
  ...supportFields,
  ...(reasoning ? { reasoning, thinkingLevelMap } : {}),
  buddyMuxCapabilities: structuredClone(projectedCapabilities),
  buddyMuxOwner: owner,
};
```

- [ ] **Step 4：运行确认通过。** `node /Users/mac/WorkBuddy/BuddyMux/scripts/test.mjs packages/workbuddy-adapter/test/adapter.test.ts apps/server/test/runtime.test.ts`。预期 PASS、退出 0。若用户已完成依赖安装并授权实际 BuddyMux 验证，则在本项目再运行 `node /Users/mac/WorkBuddy/BuddyMux/scripts/test.mjs` 全套。用于类型检查和构建的项目入口详见根 `package.json`/`tsconfig.json`；不用会触发自动安装的 pnpm 入口。可在 BuddyMux 内直接运行已存在的本地 TypeScript CLI `./node_modules/.bin/tsc --noEmit -p tsconfig.json` 与 Web workspace 的已存在 Vite CLI `node_modules/.bin/vite build`（从 BuddyMux `apps/web` 内运行）。Vue SFC 运行验证不等同 TypeScript 编译通过。无可用本地工具就报告阻塞；不得触碰其他项目。

- [ ] **Step 5：整理。** 检查 `known` 同时控制独立标记和嵌套思考字段，避免投影 `defaultCapabilities` 的兼容占位值。重跑 Step 4 的聚焦测试。
- [ ] **Step 6：记录检查点。** 在 `docs/PROGRESS.md` 区分 Node 用例、类型检查、构建、隔离实际运行和真实 WorkBuddy 测试结果。每条分别记“未运行 / 阻塞 / 通过 / 失败”，不靠外推发布成功。不提交 Git。

## 执行交接

- **同会话子代理驱动（推荐）**：按四任务顺序接通，先锁定共享类型和本地字段解析，每个任务用独立审查确认其测试与变更；共享文件只在上一步接口明确后交给下一任务。另由独立验证者汇总 BuddyMux 隔离环境证据。
- **独立会话分批执行**：新会话先读根 `AGENTS.md`，先做 Task 1–2 锁定公共接口和存储，审查后做 Task 3–4，记录每批运行和阻塞。适合需要分段交付或重新建立上下文时。

当前项目已经获准继续，不需要为上述两条执行路径再次请求功能授权。
