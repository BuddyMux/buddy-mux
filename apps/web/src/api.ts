import { clientTargetSchema, modelOwnershipConflictSchema, providerSchema, routeSchema, type ModelOwnershipConflict, type ModelRoute, type PublicProvider, type Versions } from '@buddymux/contracts';
import type { PublicTarget } from './tool-model';

export interface AppState {
  mode: 'demo' | 'real';
  providers: PublicProvider[];
  routes: ModelRoute[];
  versions: Versions;
  gateway: { state: 'stopped' | 'starting' | 'running' | 'stopping' | 'error'; version: number | null; port: number; error: string | null; configurationError?: string | null };
  workbuddy: { path: string; lastBackup: string | null; lastError: string | null; clientRefresh: 'unverified' };
  targets: PublicTarget[];
  lastError: string | null;
}

export function parseAppState(value: unknown): AppState {
  const state = value as AppState | null;
  const textOrNull = (item: unknown) => item === null || typeof item === 'string';
  const version = (item: unknown) => Number.isSafeInteger(item) && Number(item) >= 0;
  const optionalVersion = (item: unknown) => item === null || version(item);
  const publicProviderSchema = providerSchema.omit({ credentialRef: true });
  const routes = Array.isArray(state?.routes) ? state.routes.map(route => routeSchema.safeParse(route)) : null;
  if (!state || !['demo', 'real'].includes(state.mode) || !Array.isArray(state.providers) || state.providers.some(provider => !publicProviderSchema.safeParse(provider).success) || !routes?.every(route => route.success) || !state.versions || !version(state.versions.saved) || !optionalVersion(state.versions.applied) || !optionalVersion(state.versions.synced) || !state.gateway || !['stopped', 'starting', 'running', 'stopping', 'error'].includes(state.gateway.state) || !optionalVersion(state.gateway.version) || !Number.isSafeInteger(state.gateway.port) || state.gateway.port < 0 || state.gateway.port > 65535 || !textOrNull(state.gateway.error) || (state.gateway.configurationError !== undefined && !textOrNull(state.gateway.configurationError)) || !state.workbuddy || typeof state.workbuddy.path !== 'string' || !textOrNull(state.workbuddy.lastBackup) || !textOrNull(state.workbuddy.lastError) || state.workbuddy.clientRefresh !== 'unverified' || !textOrNull(state.lastError)) throw new Error('本地内核状态响应格式不完整，已保留最后确认状态，请重试');
  if (!Array.isArray(state.targets) || state.targets.some(target => {
    const core = { id: target?.id, name: target?.name, tool: target?.tool, path: target?.path, owner: 'redacted', revision: target?.revision, selection: target?.selection, receipt: target?.receipt, legacySyncedVersion: target?.legacySyncedVersion };
    return !clientTargetSchema.safeParse(core).success || !Array.isArray(target.desiredModels) || target.desiredModels.some(model => typeof model?.id !== 'string' || typeof model.providerId !== 'string') || typeof target.needsUpdate !== 'boolean' || !textOrNull(target.lastError) || target.clientRefresh !== 'unverified';
  })) throw new Error('工具接入状态响应格式无效，已保留最后确认状态');
  return { ...state, routes: routes.map(route => route.data) };
}

export interface MutationObserver {
  start: () => void;
  commit: (state: AppState) => void;
  finish: () => void;
}

export class ApiError extends Error {
  readonly details?: ModelOwnershipConflict;
  constructor(readonly code: string, message: string, readonly status: number, details?: unknown) {
    super(`${message} [${code || `内核错误 ${status}`}]`);
    this.name = 'ApiError';
    const parsed = code === 'CONFIG_CONFLICT' ? modelOwnershipConflictSchema.safeParse(details) : null;
    if (parsed?.success) this.details = parsed.data;
  }
}

/** Tauri IPC 调用器（替代原 fetch 传输层，不走任何 HTTP 管理页服务） */
export type IpcInvoker = (command: string, args?: Record<string, unknown>) => Promise<unknown>;

function defaultInvoker(): IpcInvoker {
  // 动态加载：Node 测试环境无 Tauri 包时也能 import 本模块（测试注入自己的 invoker）。
  return async (command, args) => {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke(command, args);
  };
}

/** HTTP 路径 → Tauri command 的映射（保留旧调用点，零改动组件代码） */
const COMMAND_MAP: Record<string, string> = {
  '/api/state': 'get_state',
  '/api/gateway/token': 'gateway_token',
  '/api/gateway/start': 'start_gateway',
  '/api/gateway/stop': 'stop_gateway',
  '/api/gateway/apply': 'apply_gateway',
  '/api/providers': 'create_provider',
  '/api/routes': 'create_route',
  '/api/targets/presets': 'target_presets',
  '/api/targets/detect': 'detect_targets',
  '/api/targets': 'create_target',
  '/api/export': 'export_definitions',
  '/api/import': 'import_definitions',
};

/** 每条路径允许的 method（避免错误 method 误映射） */
const COMMAND_METHODS: Record<string, Array<'GET' | 'POST'>> = {
  '/api/state': ['GET'],
  '/api/gateway/token': ['GET'],
  '/api/gateway/start': ['POST'],
  '/api/gateway/stop': ['POST'],
  '/api/gateway/apply': ['POST'],
  '/api/providers': ['POST'],
  '/api/routes': ['POST'],
  '/api/targets/presets': ['GET'],
  '/api/targets/detect': ['POST'],
  '/api/targets': ['POST'],
  '/api/export': ['GET'],
  '/api/import': ['POST'],
};

/** 带路径参数的 command 映射（id 从路径解析） */
const PARAM_COMMAND: Array<{ pattern: RegExp; methods: Array<'GET' | 'POST' | 'PUT' | 'DELETE'>; command: (id: string, method: string) => string }> = [
  { pattern: /^\/api\/providers\/([^/]+)\/api-key$/, methods: ['GET'], command: () => 'provider_api_key' },
  { pattern: /^\/api\/providers\/([^/]+)\/discover$/, methods: ['POST'], command: () => 'discover_models' },
  { pattern: /^\/api\/providers\/([^/]+)$/, methods: ['PUT', 'DELETE'], command: (_, m) => m === 'PUT' ? 'update_provider' : 'delete_provider' },
  { pattern: /^\/api\/routes\/([^/]+)$/, methods: ['PUT', 'DELETE'], command: (_, m) => m === 'PUT' ? 'update_route' : 'delete_route' },
  { pattern: /^\/api\/targets\/([^/]+)\/preview$/, methods: ['POST'], command: () => 'preview_target' },
  { pattern: /^\/api\/targets\/([^/]+)\/commit$/, methods: ['POST'], command: () => 'commit_target' },
  { pattern: /^\/api\/targets\/([^/]+)$/, methods: ['PUT', 'DELETE'], command: (_, m) => m === 'PUT' ? 'update_target' : 'remove_target' },
];

interface ResolvedCommand { command: string; args: Record<string, unknown> }

function resolveCommand(path: string, method: string, body: unknown): ResolvedCommand {
  const upper = method.toUpperCase();
  const args: Record<string, unknown> = {};
  if (body !== undefined) {
    // 单参数命令用 input，id 命令用 id + input，与 Rust 命令签名一致。
    args.input = body;
  }
  const exact = COMMAND_MAP[path];
  if (exact) {
    if (!COMMAND_METHODS[path]?.includes(upper as 'GET' | 'POST')) throw new Error(`内核命令方法无效：${upper} ${path}`);
    return { command: exact, args };
  }
  for (const { pattern, methods, command } of PARAM_COMMAND) {
    const match = pattern.exec(path);
    if (match) {
      if (!methods.includes(upper as 'GET' | 'POST' | 'PUT' | 'DELETE')) throw new Error(`内核命令方法无效：${upper} ${path}`);
      const argsWithId = { ...args, id: decodeURIComponent(match[1]!) };
      return { command: command(argsWithId.id as string, upper), args: argsWithId };
    }
  }
  throw new Error(`未知的内核命令：${upper} ${path}`);
}

export class ApiClient {
  private mutationTail: Promise<void> = Promise.resolve();
  private mutationObserver: MutationObserver | undefined;
  constructor(private invoker: IpcInvoker = defaultInvoker()) {}

  /** writeClipboardText（写入系统剪贴板）：text 为完整原值，等待桌面写入回执，不依赖浏览器权限。 */
  async writeClipboardText(text: string): Promise<void> {
    try { await this.invoker('write_clipboard_text', { text }); }
    catch { throw new Error('无法写入系统剪贴板，请重试。'); }
  }

  observeMutations(observer: MutationObserver): () => void {
    this.mutationObserver = observer;
    return () => { if (this.mutationObserver === observer) this.mutationObserver = undefined; };
  }

  async request<T>(path: string, options: { method?: string; body?: string; signal?: AbortSignal } = {}): Promise<T> {
    const method = (options.method ?? 'GET').toUpperCase();
    const mutation = method !== 'GET' && method !== 'HEAD' && /^(?:\/api\/providers(?:\/[^/]+)?|\/api\/routes(?:\/[^/]+)?|\/api\/gateway\/(?:start|stop|apply)|\/api\/targets(?:\/[^/]+(?:\/commit)?)?|\/api\/import)$/.test(path) && path !== '/api/targets/detect';
    if (!mutation) return this.send<T>(path, method, options.body);
    const observer = this.mutationObserver;
    observer?.start();
    const operation = this.mutationTail.then(async () => {
      const payload = await this.send<T>(path, method, options.body);
      if (observer && this.mutationObserver === observer) observer.commit(parseAppState(payload));
      return payload;
    });
    this.mutationTail = operation.then(() => {}, () => {});
    try { return await operation; }
    finally { observer?.finish(); }
  }

  private async send<T>(path: string, method: string, body?: string): Promise<T> {
    const parsedBody = body === undefined ? undefined : JSON.parse(body);
    const { command, args } = resolveCommand(path, method, parsedBody);
    let payload: unknown;
    try {
      payload = await this.invoker(command, args);
    } catch (error) {
      throw normalizeIpcError(error);
    }
    return payload as T;
  }

  post<T>(path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
    return this.request<T>(path, { method: 'POST', ...(body === undefined ? {} : { body: JSON.stringify(body) }), ...(signal ? { signal } : {}) });
  }
}

/** 把 Rust 公开的 JSON 错误载荷还原成 ApiError（保留 CONFIG_CONFLICT 白名单详情） */
function normalizeIpcError(error: unknown): Error {
  if (typeof error !== 'string') return new Error('内核调用失败，请重试');
  try {
    const payload = JSON.parse(error);
    if (typeof payload?.code === 'string' && typeof payload?.message === 'string') {
      return new ApiError(payload.code, payload.message, 500, payload?.details);
    }
  } catch { /* 非 JSON 错误按通用失败处理 */ }
  return new Error(error);
}

export const api = new ApiClient();
