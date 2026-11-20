import { capabilitiesSchema, capabilityFieldsSchema, codeSchema, providerInputSchema, providerUpdateSchema, routeInputSchema, type Capabilities, type CapabilityKey, type CapabilitySource, type CapabilitySources, type DiscoveredModel, type ModelRoute, type ProviderInput, type ProviderUpdate, type PublicProvider, type RouteInput, type Versions } from '@buddymux/contracts';
import { confirm } from './feedback';

export function versionState(versions: Versions) {
  const compare = (value: number | null) => value === null ? 'never' : value === versions.saved ? 'same' : 'different';
  return { applied: compare(versions.applied), synced: compare(versions.synced), aligned: versions.applied === versions.saved && versions.synced === versions.saved };
}

export function loadView(state: { providers: unknown[]; routes: unknown[] } | null, loading: boolean, error: string) {
  if (state) return state.providers.length ? 'ready' : 'empty';
  return loading ? 'loading' : error ? 'error' : 'loading';
}

export function suggestModelCode(id: string): string {
  return id.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[^A-Za-z0-9]+/, '').replace(/-+$/, '').slice(0, 128) || 'model';
}

export function parseModelIds(text: string): string[] {
  return [...new Set(text.split(/\r?\n/).map(value => value.trim()).filter(Boolean))];
}

export interface ModelMapping { upstreamModelId: string; modelCode: string }
type ProviderIdentity = Pick<PublicProvider, 'id' | 'endpoint'>;
export interface DiscoveryResponse { endpoint: string; models: DiscoveredModel[] }
export interface DiscoveryCache { providerId: string; endpoint: string; models: string[]; metadata: ReadonlyMap<string, DiscoveredModel> }

function discoveryMatches(cache: DiscoveryCache | null, provider: ProviderIdentity): cache is DiscoveryCache {
  return cache !== null && cache.providerId === provider.id && cache.endpoint === provider.endpoint;
}

export function cacheDiscoveryResponse(requested: ProviderIdentity, current: ProviderIdentity, response: DiscoveryResponse, previous: DiscoveryCache | null, selected: string[]): DiscoveryCache | null {
  if (current.id !== requested.id || current.endpoint !== requested.endpoint || response.endpoint !== requested.endpoint) return null;
  const metadata = new Map(response.models.map(model => [model.id, model]));
  const models = [...metadata.keys()].sort((a, b) => a.localeCompare(b));
  if (discoveryMatches(previous, requested)) {
    for (const id of selected) {
      const last = previous.metadata.get(id);
      if (last && !metadata.has(id)) metadata.set(id, last);
    }
  }
  return { providerId: requested.id, endpoint: response.endpoint, models, metadata };
}

export function buildModelRouteInput(provider: ProviderIdentity, row: ModelMapping, discovered?: DiscoveryCache | null) {
  const input = { providerId: provider.id, ...row, name: row.upstreamModelId, enabled: true };
  // Absence is deliberate hand entry; null means discovery mode without valid evidence.
  if (discovered === undefined) return input;
  if (!discoveryMatches(discovered, provider)) return null;
  const metadata = discovered.metadata.get(row.upstreamModelId);
  if (!metadata) return null;
  return { ...input, discoveryEndpoint: discovered.endpoint,
    ...(metadata.capabilities ? { capabilities: metadata.capabilities, capabilitySources: metadata.capabilitySources } : {}),
  };
}

export function pendingMappings(rows: ModelMapping[], existing: Pick<ModelRoute, 'upstreamModelId'>[], completed: string[]): ModelMapping[] {
  const saved = new Set([...existing.map(route => route.upstreamModelId), ...completed]);
  return rows.filter(row => !saved.has(row.upstreamModelId));
}

export function mappingErrors(rows: ModelMapping[], existing: ModelRoute[]): string[] {
  return rows.map(row => {
    if (!row.upstreamModelId || /[\r\n\0]/.test(row.upstreamModelId) || row.upstreamModelId.length > 512) return '上游模型 ID 无效';
    if (!codeSchema.safeParse(row.modelCode).success) return '请填写合法 modelCode：字母或数字开头，仅含字母、数字、点、下划线和短横线';
    if (existing.some(route => route.modelCode === row.modelCode)) return '此 modelCode 已存在，请修改映射';
    if (existing.some(route => route.upstreamModelId === row.upstreamModelId)) return '此上游模型已添加';
    if (rows.filter(item => item.modelCode === row.modelCode).length > 1) return '所选模型的 modelCode 重复，请修改';
    return '';
  });
}

export interface ProviderDraft { code: string; name: string; endpoint: string; protocol: 'chat' | 'responses'; enabled: boolean; apiKey: string; replaceHeaders: boolean; headers: { name: string; value: string }[] }
export function providerDraft(provider?: PublicProvider | null): ProviderDraft {
  return { code: provider?.code ?? '', name: provider?.name ?? '', endpoint: provider?.endpoint ?? '', protocol: provider?.protocol ?? 'chat', enabled: provider?.enabled ?? true, apiKey: '', replaceHeaders: false, headers: [] };
}

export function serializeProvider(draft: ProviderDraft, editing: boolean): ProviderInput | ProviderUpdate {
  const input: Record<string, unknown> = { name: draft.name.trim(), endpoint: draft.endpoint.trim(), protocol: draft.protocol, enabled: draft.enabled };
  if (!editing) input.code = draft.code;
  if (draft.apiKey) input.apiKey = draft.apiKey;
  if (draft.replaceHeaders) {
    const names = draft.headers.map(header => header.name.trim().toLowerCase());
    if (new Set(names).size !== names.length) throw new Error('请求头名称不能重复');
    input.headers = Object.fromEntries(draft.headers.map(header => [header.name.trim(), header.value]));
  }
  return editing ? providerUpdateSchema.parse(input) : providerInputSchema.parse(input);
}

export interface CapabilitiesDraft extends Omit<Capabilities, 'contextWindow' | 'maxOutputTokens'> { contextWindow: string; maxOutputTokens: string }
export function capabilitiesDraft(capabilities: Capabilities): CapabilitiesDraft {
  return { ...capabilities, contextWindow: capabilities.contextWindow?.toString() ?? '', maxOutputTokens: capabilities.maxOutputTokens?.toString() ?? '', inputModalities: [...capabilities.inputModalities], outputModalities: [...capabilities.outputModalities], reasoningEfforts: [...capabilities.reasoningEfforts] };
}

export function routeCapabilitySource(route: ModelRoute, key: CapabilityKey): CapabilitySource | 'legacy' {
  return route.capabilitySources === undefined ? 'legacy' : route.capabilitySources[key] ?? 'unknown';
}

export function canMakeCapabilityManual(key: CapabilityKey, source: CapabilitySource | 'legacy', reasoningEnabled: boolean): boolean {
  return (source === 'upstream' || source === 'catalog') &&
    (reasoningEnabled || (key !== 'reasoningEfforts' && key !== 'canDisableReasoning'));
}

export function capabilitySourceLabel(source: CapabilitySource | 'legacy' | undefined): string {
  return { manual: '手工', upstream: '上游声明', catalog: '模型默认', legacy: '历史记录', unknown: '未知' }[source ?? 'unknown'];
}

export function capabilityStatus(value: boolean, source: CapabilitySource | 'legacy' | undefined): string {
  if (source === undefined || source === 'unknown') return '未知';
  if (source === 'legacy') return `${value ? '已保存支持' : '未声明支持'}（历史记录）`;
  return `${value ? '支持' : '不支持'}（${capabilitySourceLabel(source)}）`;
}

export function routeCapabilitiesDraft(route: ModelRoute): CapabilitiesDraft {
  const { capabilities } = route;
  const known = (key: CapabilityKey) => routeCapabilitySource(route, key) !== 'unknown';
  return capabilitiesDraft({
    contextWindow: known('contextWindow') ? capabilities.contextWindow : null,
    maxOutputTokens: known('maxOutputTokens') ? capabilities.maxOutputTokens : null,
    inputModalities: known('inputModalities') ? capabilities.inputModalities : [],
    outputModalities: known('outputModalities') ? capabilities.outputModalities : [],
    tools: known('tools') && capabilities.tools,
    reasoning: known('reasoning') && capabilities.reasoning,
    reasoningEfforts: known('reasoningEfforts') ? capabilities.reasoningEfforts : [],
    canDisableReasoning: known('canDisableReasoning') && capabilities.canDisableReasoning,
  });
}

export const effortOptions = ['low', 'medium', 'high', 'xhigh', 'max'];
function positiveInteger(value: string, label: string) {
  if (!value.trim()) return null;
  const number = Number(value);
  if (!/^\d+$/.test(value.trim()) || !Number.isSafeInteger(number) || number <= 0) throw new Error(`${label}须为正整数，或留空表示未配置`);
  return number;
}

export function manualCapabilityPatch(draft: CapabilitiesDraft, touched: Iterable<CapabilityKey>): { capabilities: Partial<Capabilities>; capabilitySources: CapabilitySources } {
  const keys = [...new Set(touched)];
  const capabilities = capabilityFieldsSchema.parse(Object.fromEntries(keys.map(key => [key,
    key === 'contextWindow' ? positiveInteger(draft[key], '上下文上限') :
    key === 'maxOutputTokens' ? positiveInteger(draft[key], '最大输出') : draft[key],
  ])));
  return { capabilities, capabilitySources: Object.fromEntries(keys.map(key => [key, 'manual'])) };
}

export function serializeCapabilities(draft: CapabilitiesDraft): Capabilities {
  return capabilitiesSchema.parse({ ...draft, contextWindow: positiveInteger(draft.contextWindow, '上下文上限'), maxOutputTokens: positiveInteger(draft.maxOutputTokens, '最大输出'), reasoningEfforts: draft.reasoning ? [...new Set(draft.reasoningEfforts)].sort((a, b) => effortOptions.indexOf(a) - effortOptions.indexOf(b)) : [], canDisableReasoning: draft.reasoning && draft.canDisableReasoning });
}

export function deriveDefaultEffort(efforts: string[]): string | null {
  return efforts.includes('high') ? 'high' : efforts.at(-1) ?? null;
}

export function routeInput(route: ModelRoute, patch: Partial<RouteInput> = {}): RouteInput {
  const { providerId, modelCode, upstreamModelId, name, enabled, capabilities } = route;
  return routeInputSchema.parse({ providerId, modelCode, upstreamModelId, name, enabled, capabilities, ...patch });
}

export function filterRoutes(routes: ModelRoute[], filter: { providerId: string; query: string; status: string }): ModelRoute[] {
  const query = filter.query.trim().toLocaleLowerCase();
  return routes.filter(route => (!filter.providerId || route.providerId === filter.providerId) && (!query || `${route.alias} ${route.upstreamModelId}`.toLocaleLowerCase().includes(query)) && (filter.status === 'enabled' ? route.enabled : filter.status === 'disabled' ? !route.enabled : true)).sort((a, b) => a.alias.localeCompare(b.alias));
}

export function definitionChanged(original: unknown, latest: unknown): boolean {
  const stable = (value: unknown): unknown => Array.isArray(value) ? value.map(stable) : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [key, stable(item)])) : value;
  return JSON.stringify(stable(original)) !== JSON.stringify(stable(latest));
}

export function formatTokens(value: number | null): string {
  return value === null ? '未配置' : value >= 1000 ? `${Number((value / 1000).toFixed(1))}k` : String(value);
}

export function errorMessage(error: unknown): string {
  if (error && typeof error === 'object' && 'issues' in error && Array.isArray(error.issues)) return error.issues.map((issue: { message: string }) => issue.message).join('；');
  return error instanceof Error ? error.message : '操作未完成，请重试';
}

export async function confirmDiscard(dirty: boolean): Promise<boolean> {
  if (!dirty) return true;
  return confirm({
    title: '放弃未保存的更改？',
    message: '输入不会被保存，当前窗口会关闭。网关应用与 WorkBuddy 同步状态不受影响。',
    confirmLabel: '放弃更改',
    cancelLabel: '继续编辑',
    tone: 'danger',
  });
}
