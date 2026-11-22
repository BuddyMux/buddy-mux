import { z } from 'zod';

export const codeSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/).max(128);
const nonemptyString = z.string().trim().min(1).max(512);
const headerValueSchema = z.string().max(16384).refine(value => !/[\r\n\0]/.test(value), '头值不能包含控制字符');
const forbiddenHeaders = new Set(['host', 'content-length', 'connection', 'cookie', 'set-cookie', 'proxy-authorization', 'proxy-authenticate', 'transfer-encoding', 'upgrade', 'keep-alive', 'te', 'trailer', 'authorization']);
export const headerNameSchema = z.string().regex(/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/).refine(value => !forbiddenHeaders.has(value.toLowerCase()), '不允许此请求头');
export const headersSchema = z.record(headerNameSchema, headerValueSchema).superRefine((headers, context) => {
  const names = new Set<string>();
  for (const name of Object.keys(headers)) {
    if (names.has(name.toLowerCase())) context.addIssue({ code: 'custom', message: '请求头名称不能重复', path: [name] });
    names.add(name.toLowerCase());
  }
});
export const endpointSchema = z.string().max(2048).refine(value => {
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password && !url.search && !url.hash && !value.includes('?') && !value.includes('#');
  } catch { return false; }
}, '需使用不含认证、查询或片段的 HTTP(S) 基础地址');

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
export type CapabilityKey = keyof Capabilities;
const capabilitySourceSchema = z.enum(['manual', 'upstream', 'catalog', 'unknown']);
export type CapabilitySource = z.infer<typeof capabilitySourceSchema>;
export const capabilitySourcesSchema = z.partialRecord(capabilityFieldsSchema.keyof(), capabilitySourceSchema);
export type CapabilitySources = z.infer<typeof capabilitySourcesSchema>;
export interface DiscoveredModel {
  id: string;
  capabilities?: Partial<Capabilities>;
  capabilitySources?: CapabilitySources;
}

export const apiKeySchema = z.string().max(16384, 'API Key 不能超过 16384 个字符')
  .refine(value => value === '' || !/\s|[\x00-\x1f\x7f]/.test(value), 'API Key 不能包含空白或控制字符');
export const credentialBundleSchema = z.strictObject({
  apiKey: headerValueSchema,
  headers: headersSchema,
});
export type CredentialBundle = z.infer<typeof credentialBundleSchema>;
export interface CredentialStore {
  get(ref: string): Promise<CredentialBundle | null>;
  set(ref: string, value: CredentialBundle): Promise<void>;
  delete(ref: string): Promise<void>;
}

export const providerProtocolSchema = z.enum(['chat', 'responses']);
export type ProviderProtocol = z.infer<typeof providerProtocolSchema>;

export const uaClientSchema = z.enum(['dsh', 'opencode', 'zcode', 'codex', 'claude', 'hermes', 'openminis', 'workbuddy', 'cursor']);
export type UaClientId = z.infer<typeof uaClientSchema>;
export const uaClients = {
  dsh: { label: 'DeepSeek Harness', prefix: 'deepseek-harness/' },
  opencode: { label: 'OpenCode', prefix: 'opencode/' },
  zcode: { label: 'ZCode', prefix: 'ZCode/' },
  codex: { label: 'Codex CLI', prefix: 'codex_cli_rs/' },
  claude: { label: 'Claude Code', prefix: 'claude-cli/' },
  hermes: { label: 'Hermes Agent', prefix: 'HermesAgent/', note: '仅部分内置路由发送' },
  openminis: { label: 'OpenMinis', prefix: 'Minis/' },
  workbuddy: { label: 'WorkBuddy', prefix: 'WorkBuddy/', note: '桌面版默认，有例外' },
  cursor: { label: 'Cursor', prefix: 'Cursor/', note: '桌面版自定义 API 实录' },
} as const satisfies Record<UaClientId, { label: string; prefix: string; note?: string }>;
const uaAllowlistSchema = z.array(uaClientSchema).max(uaClientSchema.options.length)
  .refine(ids => new Set(ids).size === ids.length, '客户端不能重复');
export const buddyMuxUserAgent = 'BuddyMux/0.1.0';

export function resolveUserAgent(provider: Pick<Provider, 'uaAllowlist'>, incoming?: string): string {
  if (!incoming?.trim()) return buddyMuxUserAgent;
  const allowed = provider.uaAllowlist;
  if (!allowed?.length) return incoming;
  const product = incoming.trimStart().split(/\s/, 1)[0].toLowerCase();
  return allowed.some(id => {
    const prefix = uaClients[id].prefix.toLowerCase();
    return product.length > prefix.length && product.startsWith(prefix);
  }) ? incoming : buddyMuxUserAgent;
}

const providerHeadersSchema = headersSchema.refine(headers => !Object.keys(headers).some(name => name.toLowerCase() === 'user-agent'), 'User-Agent 由 Provider 的客户端透传策略管理');
export const providerInputSchema = z.strictObject({
  code: codeSchema,
  name: nonemptyString,
  endpoint: endpointSchema,
  protocol: providerProtocolSchema.default('chat'),
  enabled: z.boolean().default(true),
  uaAllowlist: uaAllowlistSchema.optional(),
  apiKey: apiKeySchema.optional(),
  headers: providerHeadersSchema.optional(),
});
export type ProviderInput = z.infer<typeof providerInputSchema>;
export const providerUpdateSchema = providerInputSchema.omit({ code: true }).partial().extend({
  protocol: providerProtocolSchema.optional(),
  enabled: z.boolean().optional(),
});
export type ProviderUpdate = z.infer<typeof providerUpdateSchema>;

export const providerSchema = z.strictObject({
  id: nonemptyString,
  code: codeSchema,
  name: nonemptyString,
  endpoint: endpointSchema,
  protocol: providerProtocolSchema.default('chat'),
  enabled: z.boolean(),
  credentialRef: nonemptyString.nullable(),
  headerNames: z.array(headerNameSchema),
  hasCredentials: z.boolean(),
  uaAllowlist: uaAllowlistSchema.optional(),
});
export type Provider = z.infer<typeof providerSchema>;
export type PublicProvider = Omit<Provider, 'credentialRef'>;
export function publicProvider(provider: Provider): PublicProvider {
  const { credentialRef: _, ...safe } = providerSchema.parse(provider);
  return safe;
}

export const routeInputSchema = z.strictObject({
  providerId: nonemptyString,
  modelCode: codeSchema,
  upstreamModelId: z.string().min(1).max(512).refine(value => !/[\r\n\0]/.test(value)),
  name: nonemptyString,
  enabled: z.boolean().default(true),
  capabilities: capabilitiesSchema.default(defaultCapabilities),
  capabilitySources: capabilitySourcesSchema.optional(),
});
export type RouteInput = z.infer<typeof routeInputSchema>;
export const routePatchSchema = routeInputSchema.partial().extend({
  enabled: z.boolean().optional(),
  capabilities: capabilityFieldsSchema.optional(),
  discoveryEndpoint: endpointSchema.optional(),
});
export const routeSchema = routeInputSchema.extend({
  id: nonemptyString,
  alias: nonemptyString,
  capabilities: capabilityFieldsSchema.optional(),
}).superRefine(({ capabilities, capabilitySources }, context) => {
  for (const key of Object.keys(capabilitySources ?? {}) as CapabilityKey[]) {
    const source = capabilitySources?.[key];
    if (source !== undefined && source !== 'unknown' && capabilities?.[key] === undefined) {
      context.addIssue({ code: 'custom', path: ['capabilities', key], message: '已知来源必须提供对应能力值' });
    }
  }
}).transform(route => ({ ...route, capabilities: capabilitiesSchema.parse(route.capabilities ?? {}) }));
export type ModelRoute = z.infer<typeof routeSchema>;
export const definitionsSchema = z.strictObject({ providers: z.array(providerSchema), routes: z.array(routeSchema) }).superRefine((definitions, context) => {
  const providerIds = new Set<string>();
  const providerCodes = new Set<string>();
  const routeIds = new Set<string>();
  const aliases = new Set<string>();
  for (const provider of definitions.providers) {
    if (providerIds.has(provider.id) || providerCodes.has(provider.code)) context.addIssue({ code: 'custom', message: 'Provider ID 或 code 重复' });
    providerIds.add(provider.id);
    providerCodes.add(provider.code);
    if (provider.hasCredentials !== (provider.credentialRef !== null) || (!provider.credentialRef && provider.headerNames.length)) context.addIssue({ code: 'custom', message: '凭据元数据不一致' });
  }
  for (const route of definitions.routes) {
    const provider = definitions.providers.find(item => item.id === route.providerId);
    if (!provider || route.alias !== `${provider.code}/${route.modelCode}`) context.addIssue({ code: 'custom', message: '模型路由 Provider 或 alias 无效' });
    if (routeIds.has(route.id) || aliases.has(route.alias)) context.addIssue({ code: 'custom', message: '模型路由 ID 或 alias 重复' });
    routeIds.add(route.id);
    aliases.add(route.alias);
  }
});
export type Definitions = z.infer<typeof definitionsSchema>;
export interface Versions { saved: number; applied: number | null; synced: number | null }
export interface RuntimeSnapshot {
  version: number;
  token: string;
  providers: Array<Provider & { credentials: CredentialBundle }>;
  routes: ModelRoute[];
}

export const modelOwnershipConflictSchema = z.strictObject({
  kind: z.literal('model_ownership_conflict'),
  scope: z.enum(['duplicate_id', 'managed_history']),
  conflicts: z.array(z.strictObject({
    id: nonemptyString,
    reason: z.enum(['missing_owner', 'different_owner', 'invalid_owner']),
  })).min(1),
});
export type ModelOwnershipConflict = z.infer<typeof modelOwnershipConflictSchema>;

export const clientToolSchema = z.enum(['workbuddy', 'codebuddy-cn']);
export type ClientTool = z.infer<typeof clientToolSchema>;
export const targetSelectionSchema = z.strictObject({
  mode: z.enum(['all', 'selected']),
  routeIds: z.array(nonemptyString).default([]),
});
export type TargetSelection = z.infer<typeof targetSelectionSchema>;
export const targetReceiptSchema = z.strictObject({
  projectionHash: nonemptyString,
  models: z.array(z.strictObject({ id: nonemptyString, providerId: nonemptyString })),
  writtenAt: nonemptyString,
  backupPath: z.string().min(1).nullable(),
});
export type TargetReceipt = z.infer<typeof targetReceiptSchema>;
export const clientTargetInputSchema = z.strictObject({
  name: nonemptyString,
  tool: clientToolSchema,
  path: z.string().min(1),
  selection: targetSelectionSchema,
});
export type ClientTargetInput = z.infer<typeof clientTargetInputSchema>;
export const clientTargetUpdateSchema = clientTargetInputSchema.pick({ name: true, selection: true }).partial().extend({ expectedRevision: z.number().int().positive().optional() });
export type ClientTargetUpdate = z.infer<typeof clientTargetUpdateSchema>;
export const clientTargetSchema = clientTargetInputSchema.extend({
  id: nonemptyString,
  owner: nonemptyString,
  revision: z.number().int().positive(),
  receipt: targetReceiptSchema.nullable(),
  legacySyncedVersion: z.number().int().nonnegative().nullable(),
});
export type ClientTarget = z.infer<typeof clientTargetSchema>;
