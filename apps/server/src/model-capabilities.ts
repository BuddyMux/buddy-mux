import { capabilityFieldsSchema, type Capabilities, type CapabilityKey, type CapabilitySources, type DiscoveredModel } from '@buddymux/contracts';

const aliases = {
  contextWindow: ['context_window', 'context_length'],
  maxOutputTokens: ['max_output_tokens'],
  inputModalities: ['input_modalities'],
  outputModalities: ['output_modalities'],
  tools: ['supports_tool_call', 'supports_tools', 'tool_call'],
  reasoning: ['supports_reasoning'],
  reasoningEfforts: ['reasoning_efforts'],
  canDisableReasoning: ['can_disable_reasoning'],
} satisfies Record<CapabilityKey, string[]>;
const modalities = new Set(['text', 'image', 'audio', 'video', 'file', 'pdf']);
const efforts = new Set(['low', 'medium', 'high', 'xhigh', 'max']);

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function normalize(key: CapabilityKey, value: unknown) {
  if (value == null) return undefined;
  let candidate = value;
  if ((key === 'inputModalities' || key === 'outputModalities') && Array.isArray(value)) {
    if (!value.every((item): item is string => typeof item === 'string' && modalities.has(item.trim().toLowerCase()))) return undefined;
    candidate = [...new Set(value.map(item => item.trim().toLowerCase()))];
  }
  if (key === 'reasoningEfforts' && Array.isArray(value) && !value.every(item => efforts.has(item))) return undefined;
  const parsed = capabilityFieldsSchema.shape[key].safeParse(candidate);
  return parsed.success ? parsed.data : undefined;
}

export function readUpstreamFields(row: unknown): Partial<Capabilities> {
  const top = record(row);
  const nested = record(top.capabilities);
  const architecture = record(top.architecture);
  const modalitiesBlock = record(top.modalities);
  const limit = record(top.limit);
  const context = normalize('contextWindow', limit.context);
  const output = normalize('maxOutputTokens', limit.output);
  const inputModalities = normalize('inputModalities', modalitiesBlock.input);
  const outputModalities = normalize('outputModalities', modalitiesBlock.output);
  const hasLimit = context !== undefined || output !== undefined;
  const hasModalities = inputModalities !== undefined || outputModalities !== undefined;
  // The generic `limit` and `modalities` keys alone do not identify this format.
  const structuredModel = (hasLimit && hasModalities)
    || (inputModalities !== undefined && outputModalities !== undefined)
    || (typeof top.tool_call === 'boolean' && (hasLimit || hasModalities));
  // Missing `tools` in a supported-parameter list is not a negative declaration.
  const parameters = top.supported_parameters;
  const structured: Partial<Record<CapabilityKey, unknown[]>> = {
    contextWindow: [structuredModel ? context : undefined],
    maxOutputTokens: [record(top.top_provider).max_completion_tokens, structuredModel ? output : undefined],
    inputModalities: [architecture.input_modalities, structuredModel ? inputModalities : undefined],
    outputModalities: [architecture.output_modalities, structuredModel ? outputModalities : undefined],
    tools: [Array.isArray(parameters) && parameters.every(value => typeof value === 'string') && parameters.includes('tools') ? true : undefined],
  };
  const result: [CapabilityKey, unknown][] = [];
  for (const key of Object.keys(aliases) as CapabilityKey[]) {
    const candidates = [nested[key], top[key], ...aliases[key].flatMap(alias => [nested[alias], top[alias]]), ...(structured[key] ?? [])];
    const valid = candidates.map(value => normalize(key, value)).find(value => value !== undefined);
    if (valid !== undefined) result.push([key, valid]);
    else if (key === 'inputModalities') {
      const images = [nested.supportsImages, top.supportsImages, nested.supports_images, top.supports_images].find(value => typeof value === 'boolean');
      if (typeof images === 'boolean') result.push([key, images ? ['text', 'image'] : ['text']]);
    }
  }
  return Object.fromEntries(result);
}

const catalog = new Map<string, { capabilities: Partial<Capabilities>; reference: string }>([
  ['gpt-4o', { capabilities: { inputModalities: ['text', 'image'], outputModalities: ['text'] }, reference: 'https://developers.openai.com/api/docs/models/gpt-4o' }],
  ['gpt-4o-mini', { capabilities: { inputModalities: ['text', 'image'], outputModalities: ['text'] }, reference: 'https://developers.openai.com/api/docs/models/gpt-4o-mini' }],
]);

export function catalogCapabilities(id: string): Partial<Capabilities> {
  return structuredClone(catalog.get(id)?.capabilities ?? {});
}

export function readOllamaShowFields(value: unknown): Partial<Capabilities> {
  const row = record(value);
  const rawCapabilities = Array.isArray(row.capabilities) ? row.capabilities.filter((item): item is string => typeof item === 'string') : [];
  if (!rawCapabilities.length) return {};
  const declared = new Set(rawCapabilities.map(item => item.trim().toLowerCase()));
  const result: Partial<Capabilities> = {};

  const context = Object.entries(record(row.model_info)).find(([key, item]) => key.endsWith('.context_length') && Number.isSafeInteger(Number(item)) && Number(item) > 0);
  if (context) result.contextWindow = Number(context[1]);

  result.inputModalities = declared.has('vision') ? ['text', 'image'] : ['text'];
  result.tools = declared.has('tools');
  result.reasoning = declared.has('thinking');

  if (result.reasoning) {
    const thinking = record(row.thinking);
    const values = Array.isArray(thinking.values) ? thinking.values : [];
    const supportedEfforts = values.filter((item): item is string => typeof item === 'string' && efforts.has(item));
    if (supportedEfforts.length) result.reasoningEfforts = [...new Set(supportedEfforts)];
    const hasTrue = values.includes(true);
    const hasFalse = values.includes(false);
    if (hasTrue && hasFalse) result.canDisableReasoning = true;
    else if (hasTrue && !hasFalse) result.canDisableReasoning = false;
    else if (hasFalse && !hasTrue) {
      result.reasoning = false;
      result.canDisableReasoning = false;
    }
  }
  return result;
}

export function mergeDiscoveredCapabilities(id: string, upstream: Partial<Capabilities>): DiscoveredModel {
  const capabilities = { ...catalogCapabilities(id), ...upstream };
  const keys = Object.keys(capabilities) as CapabilityKey[];
  if (!keys.length) return { id };
  const capabilitySources: CapabilitySources = Object.fromEntries(keys.map(key => [key, Object.hasOwn(upstream, key) ? 'upstream' : 'catalog']));
  return { id, capabilities, capabilitySources };
}
