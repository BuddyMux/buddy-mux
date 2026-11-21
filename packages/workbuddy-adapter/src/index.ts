import type { Provider, RuntimeSnapshot } from '@buddymux/contracts';
import { AppError } from '@buddymux/core/errors';

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function configError(): never { throw new AppError('INVALID_CONFIG', 'WorkBuddy 配置格式无效'); }
const managedFields = new Set(['id', 'name', 'vendor', 'url', 'apiKey', 'api', 'buddyMuxOwner', 'maxInputTokens', 'maxOutputTokens', 'supportsToolCall', 'supportsImages', 'supportsReasoning', 'onlyReasoning', 'reasoning', 'thinkingLevelMap', 'buddyMuxCapabilities', 'contextWindow', 'inputModalities', 'outputModalities', 'tools', 'reasoningEfforts', 'canDisableReasoning']);
export type ProjectionSnapshot = Pick<RuntimeSnapshot, 'routes' | 'token'> & { providers: Provider[] };

export function projectConfig(input: unknown, entries: Record<string, unknown>[], owner: string): unknown {
  const arrayInput = Array.isArray(input);
  if (!arrayInput && !object(input)) configError();
  const source = arrayInput ? input : (input.models === undefined ? [] : input.models);
  if (!Array.isArray(source) || source.some(item => !object(item))) configError();
  if (!arrayInput && input.availableModels !== undefined && (!Array.isArray(input.availableModels) || input.availableModels.some(item => typeof item !== 'string'))) configError();
  if (!owner || entries.some(item => !object(item) || typeof item.id !== 'string' || !item.id)) configError();
  const ids = new Set<string>();
  for (const entry of entries) {
    if (ids.has(entry.id as string)) throw new AppError('CONFIG_CONFLICT', '模型条目 ID 冲突', 409);
    ids.add(entry.id as string);
  }
  const ownEntries = new Map<string, Record<string, unknown>>();
  const ownIds = new Set<string>();
  const models: Record<string, unknown>[] = [];
  for (const existing of source as Record<string, unknown>[]) {
    if (existing.buddyMuxOwner === owner) {
      if (typeof existing.id === 'string') {
        ownEntries.set(existing.id, existing);
        ownIds.add(existing.id);
      }
    } else {
      if (typeof existing.id === 'string' && ids.has(existing.id)) throw new AppError('CONFIG_CONFLICT', '同 ID 模型不属于当前安装实例', 409);
      models.push(structuredClone(existing));
    }
  }
  const foreignIds = new Set(models.map(model => model.id));
  for (const entry of entries) {
    const unknown = Object.fromEntries(Object.entries(ownEntries.get(entry.id as string) ?? {}).filter(([key]) => !managedFields.has(key)));
    models.push({ ...structuredClone(unknown), ...structuredClone(entry), buddyMuxOwner: owner });
  }
  if (arrayInput) return models;
  const result: Record<string, unknown> = { ...structuredClone(input), models };
  if (Array.isArray(input.availableModels) && input.availableModels.length > 0) {
    result.availableModels = [...new Set([...input.availableModels.filter(id => !ownIds.has(id) || foreignIds.has(id)), ...entries.map(entry => entry.id as string)])];
  }
  return result;
}

export function createEntries(snapshot: ProjectionSnapshot, owner: string, gatewayBaseUrl: string): Record<string, unknown>[] {
  let base: URL;
  try {
    base = new URL(gatewayBaseUrl);
    if (base.protocol !== 'http:' || base.hostname !== '127.0.0.1' || base.username || base.password || base.search || base.hash || !['', '/'].includes(base.pathname)) throw new Error();
  } catch { throw new AppError('INVALID_GATEWAY_URL', '网关地址必须是本机回环 HTTP 地址'); }
  return snapshot.routes.filter(route => route.enabled).map(route => {
    const provider = snapshot.providers.find(item => item.id === route.providerId);
    if (!provider) throw new AppError('INVALID_DEFINITIONS', '模型路由 Provider 不存在');
    const { capabilities, capabilitySources } = route;
    const known = (key: keyof typeof capabilities) => capabilitySources === undefined ||
      (capabilitySources[key] !== undefined && capabilitySources[key] !== 'unknown');
    const levels = ['low', 'medium', 'high', 'xhigh', 'max'];
    const effortsKnown = known('reasoningEfforts');
    const disableKnown = known('canDisableReasoning');
    const supportedEfforts = levels.filter(level => capabilities.reasoningEfforts.includes(level));
    const reasoning = known('reasoning') && capabilities.reasoning && (effortsKnown || disableKnown) ? {
      ...(effortsKnown ? { supportedEfforts, defaultEffort: supportedEfforts.includes('high') ? 'high' : (supportedEfforts.at(-1) ?? null) } : {}),
      ...(disableKnown ? { canDisableThinking: capabilities.canDisableReasoning } : {}),
    } : undefined;
    return {
      id: route.alias,
      name: route.alias,
      vendor: provider.name,
      url: `${base.origin}/v1/chat/completions`,
      apiKey: snapshot.token,
      ...(known('contextWindow') && capabilities.contextWindow !== null ? { maxInputTokens: capabilities.contextWindow } : {}),
      ...(known('maxOutputTokens') && capabilities.maxOutputTokens !== null ? { maxOutputTokens: capabilities.maxOutputTokens } : {}),
      ...(known('tools') ? { supportsToolCall: capabilities.tools } : {}),
      ...(known('inputModalities') ? { supportsImages: capabilities.inputModalities.includes('image') } : {}),
      ...(known('reasoning') ? { supportsReasoning: capabilities.reasoning } : {}),
      // WorkBuddy defaults switchable models to off; this is a client policy, not an upstream capability.
      ...(known('reasoning') && capabilities.reasoning ? { onlyReasoning: true } : {}),
      ...(reasoning ? {
        reasoning,
        thinkingLevelMap: {
          ...(effortsKnown ? { minimal: null, ...Object.fromEntries(levels.map(level => [level, supportedEfforts.includes(level) ? level : null])) } : {}),
          ...(disableKnown ? { off: capabilities.canDisableReasoning ? 'none' : null } : {}),
        },
      } : {}),
      buddyMuxCapabilities: structuredClone(Object.fromEntries(Object.entries(capabilities).filter(([key]) => known(key as keyof typeof capabilities)))),
      buddyMuxOwner: owner,
    };
  });
}

export { syncConfig } from './sync.ts';
