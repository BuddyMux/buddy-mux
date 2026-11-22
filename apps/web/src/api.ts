import { clientTargetSchema, modelOwnershipConflictSchema, providerSchema, routeSchema, type ModelOwnershipConflict, type ModelRoute, type PublicProvider, type Versions } from '@buddymux/contracts';
import type { PublicTarget } from './tool-model';

export interface AppState {
  mode: 'demo' | 'real';
  providers: PublicProvider[];
  routes: ModelRoute[];
  versions: Versions;
  gateway: { state: 'stopped' | 'starting' | 'running' | 'stopping' | 'error'; version: number | null; port: number; error: string | null; configurationError?: string | null };
  workbuddy: { path: string; lastBackup: string | null; lastError: string | null; clientRefresh: 'unverified' };
  targets?: PublicTarget[];
  lastError: string | null;
}

export function parseAppState(value: unknown): AppState {
  const state = value as AppState | null;
  const textOrNull = (item: unknown) => item === null || typeof item === 'string';
  const version = (item: unknown) => Number.isSafeInteger(item) && Number(item) >= 0;
  const optionalVersion = (item: unknown) => item === null || version(item);
  const publicProviderSchema = providerSchema.omit({ credentialRef: true });
  const routes = Array.isArray(state?.routes) ? state.routes.map(route => routeSchema.safeParse(route)) : null;
  if (!state || !['demo', 'real'].includes(state.mode) || !Array.isArray(state.providers) || state.providers.some(provider => !publicProviderSchema.safeParse(provider).success) || !routes?.every(route => route.success) || !state.versions || !version(state.versions.saved) || !optionalVersion(state.versions.applied) || !optionalVersion(state.versions.synced) || !state.gateway || !['stopped', 'starting', 'running', 'stopping', 'error'].includes(state.gateway.state) || !optionalVersion(state.gateway.version) || !Number.isSafeInteger(state.gateway.port) || state.gateway.port < 0 || state.gateway.port > 65535 || !textOrNull(state.gateway.error) || (state.gateway.configurationError !== undefined && !textOrNull(state.gateway.configurationError)) || !state.workbuddy || typeof state.workbuddy.path !== 'string' || !textOrNull(state.workbuddy.lastBackup) || !textOrNull(state.workbuddy.lastError) || state.workbuddy.clientRefresh !== 'unverified' || !textOrNull(state.lastError)) throw new Error('本地服务状态响应格式不完整，已保留最后确认状态，请重试');
  if (state.targets !== undefined && (!Array.isArray(state.targets) || state.targets.some(target => {
    const core = { id: target?.id, name: target?.name, tool: target?.tool, path: target?.path, owner: 'redacted', revision: target?.revision, selection: target?.selection, receipt: target?.receipt, legacySyncedVersion: target?.legacySyncedVersion };
    return !clientTargetSchema.safeParse(core).success || !Array.isArray(target.desiredModels) || target.desiredModels.some(model => typeof model?.id !== 'string' || typeof model.providerId !== 'string') || typeof target.needsUpdate !== 'boolean' || !textOrNull(target.lastError) || target.clientRefresh !== 'unverified';
  }))) throw new Error('工具接入状态响应格式无效，已保留最后确认状态');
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
    super(`${message} [${code || `HTTP ${status}`}]`);
    this.name = 'ApiError';
    const parsed = code === 'CONFIG_CONFLICT' ? modelOwnershipConflictSchema.safeParse(details) : null;
    if (parsed?.success) this.details = parsed.data;
  }
}

export class ApiClient {
  private csrfToken = '';
  private mutationTail: Promise<void> = Promise.resolve();
  private mutationObserver: MutationObserver | undefined;
  constructor(private transport: typeof fetch = fetch) {}

  observeMutations(observer: MutationObserver): () => void {
    this.mutationObserver = observer;
    return () => { if (this.mutationObserver === observer) this.mutationObserver = undefined; };
  }

  async session(href: string, replace: (url: string) => void, signal?: AbortSignal): Promise<void> {
    const url = new URL(href);
    const bootstrap = url.searchParams.get('bootstrap');
    const path = bootstrap ? `/api/session?bootstrap=${encodeURIComponent(bootstrap)}` : '/api/session';
    try {
      const session = await this.request<{ csrfToken: string }>(path, { signal });
      if (!session.csrfToken) throw new Error('会话响应无效，请从 CLI 重新打开管理页');
      this.csrfToken = session.csrfToken;
    } finally {
      if (url.searchParams.has('bootstrap')) {
        url.searchParams.delete('bootstrap');
        replace(`${url.pathname}${url.search}${url.hash}`);
      }
    }
  }

  async request<T>(path: string, options: RequestInit = {}): Promise<T> {
    const method = (options.method ?? 'GET').toUpperCase();
    const mutation = method !== 'GET' && method !== 'HEAD' && /^(?:\/api\/providers(?:\/[^/]+)?|\/api\/routes(?:\/[^/]+)?|\/api\/gateway\/(?:start|stop|apply)|\/api\/workbuddy\/sync|\/api\/targets(?:\/[^/]+(?:\/commit)?)?|\/api\/import)$/.test(path) && path !== '/api/targets/detect';
    if (!mutation) return this.send<T>(path, options);
    const observer = this.mutationObserver;
    observer?.start();
    const operation = this.mutationTail.then(async () => {
      const payload = await this.send<T>(path, options);
      if (observer && this.mutationObserver === observer) observer.commit(parseAppState(payload));
      return payload;
    });
    this.mutationTail = operation.then(() => {}, () => {});
    try { return await operation; }
    finally { observer?.finish(); }
  }

  private async send<T>(path: string, options: RequestInit = {}): Promise<T> {
    const headers = new Headers(options.headers);
    const method = options.method ?? 'GET';
    if (method !== 'GET' && method !== 'HEAD') {
      if (!this.csrfToken) throw new Error('会话尚未建立，请重新读取配置或从 CLI 打开新的登录链接');
      headers.set('x-csrf-token', this.csrfToken);
      if (options.body) headers.set('content-type', 'application/json');
    }
    let response: Response;
    const transport = this.transport;
    try { response = await transport(path, { ...options, method, headers, credentials: 'same-origin', cache: 'no-store' }); }
    catch (error) {
      if (options.signal?.aborted) throw error;
      throw new Error('无法连接本地管理服务。请确认 CLI 仍在运行，然后重试。');
    }
    let payload: any;
    try { payload = await response.json(); }
    catch { throw new Error(`本地服务返回了无法读取的响应（HTTP ${response.status}），请确认管理服务仍在运行`); }
    if (!response.ok) throw new ApiError(
      typeof payload?.error?.code === 'string' ? payload.error.code : '',
      typeof payload?.error?.message === 'string' ? payload.error.message : '操作未完成',
      response.status, payload?.error?.details,
    );
    return payload as T;
  }

  post<T>(path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
    return this.request<T>(path, { method: 'POST', ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal });
  }
}

export const api = new ApiClient();
