import { randomUUID } from 'node:crypto';
import { capabilitiesSchema, credentialBundleSchema, providerInputSchema, providerUpdateSchema, providerSchema, publicProvider, resolveUserAgent, routeInputSchema, routeSchema, type CredentialBundle, type CredentialStore, type Definitions, type Provider, type RuntimeSnapshot } from '@buddymux/contracts';
import { Repository } from '@buddymux/core/repository';
import { AppError } from '@buddymux/core/errors';
import { buildSnapshot } from '@buddymux/core/routing';
import { createEntries } from '@buddymux/workbuddy-adapter';
import { TargetManager } from './targets.ts';
import { routePatchSchema, type Capabilities, type CapabilityKey, type CapabilitySources, type DiscoveredModel } from '@buddymux/contracts';
import { catalogCapabilities, mergeDiscoveredCapabilities, readOllamaShowFields, readUpstreamFields } from './model-capabilities.ts';

export type GatewayStatusView = { state: string; version: number | null; port: number; error: string | null };
export interface GatewayLike {
  start(snapshot: RuntimeSnapshot): Promise<unknown>;
  apply(snapshot: RuntimeSnapshot): Promise<unknown>;
  stop(): Promise<unknown>;
  status(): GatewayStatusView;
  /** 可选能力：注册网关状态变化监听；实现方缺省时监听注册为空操作（测试 mock 无事件）。 */
  setOnStateChange?(listener: ((status: GatewayStatusView) => void) | undefined): void;
}
function parse<T>(schema: { safeParse(input: unknown): { success: boolean; data?: T } }, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new AppError('INVALID_INPUT', '输入格式无效');
  return result.data as T;
}
function ollamaNativeBase(endpoint: string): string | null {
  try {
    const url = new URL(endpoint);
    if (url.protocol !== 'http:' || !['localhost', '127.0.0.1'].includes(url.hostname) || url.port !== '11434') return null;
    return url.origin;
  } catch { return null; }
}
function missing(kind: 'Provider' | '路由'): never { throw new AppError('NOT_FOUND', `${kind} 不存在`, 404); }
function conflict(): never { throw new AppError('DEFINITION_CONFLICT', 'ID、code 或完整 alias 已存在', 409); }
function safeFailure(error: unknown, code = 'OPERATION_FAILED', message = '操作失败，请重试'): AppError {
  return error instanceof AppError ? error : new AppError(code, message, 503);
}

export interface ManagementServiceOptions {
  crashRecovery?: { maxAttempts?: number; baseDelayMs?: number };
}
const DEFAULT_CRASH_ATTEMPTS = 3;
const DEFAULT_CRASH_DELAY_MS = 1_000;

export class ManagementService {
  private tail: Promise<unknown> = Promise.resolve();
  private lastError: string | null = null;
  private lastBackup: string | null = null;
  private syncError: string | null = null;
  private configurationError: string | null = null;
  private recoverySuppressed = true;
  private recoveryAttempts = 0;
  private recoveryTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly crashRecovery: { maxAttempts: number; baseDelayMs: number };
  private readonly targets: TargetManager;
  constructor(
    private readonly repo: Repository,
    private readonly store: CredentialStore,
    private readonly gateway: GatewayLike,
    private readonly mode: 'demo' | 'real',
    private readonly workbuddyPath: string,
    private readonly token: string,
    private readonly mockEndpoint?: string,
    options?: ManagementServiceOptions,
  ) {
    if (mode === 'demo' && !mockEndpoint) throw new AppError('DEMO_ENDPOINT_REQUIRED', '演示模式必须使用本次 mock 服务');
    this.crashRecovery = { maxAttempts: options?.crashRecovery?.maxAttempts ?? DEFAULT_CRASH_ATTEMPTS, baseDelayMs: options?.crashRecovery?.baseDelayMs ?? DEFAULT_CRASH_DELAY_MS };
    this.targets = new TargetManager(repo, token, mode, workbuddyPath, () => gateway.status().port, async () => {
      if (this.gateway.status().state === 'running' && this.gateway.status().version !== this.repo.versions().saved) await this.applyLatest('apply');
    });
  }
  private queued<T>(operation: () => Promise<T> | T): Promise<T> {
    const result = this.tail.then(async () => {
      this.lastError = null;
      try { return await operation(); }
      catch (error) { const safe = safeFailure(error); this.lastError = safe.message; throw safe; }
    });
    this.tail = result.catch(() => {});
    return result;
  }
  private workbuddyEntries(definitions: Definitions, version: number, port: number) {
    const snapshot: RuntimeSnapshot = { version, token: this.token, routes: definitions.routes, providers: definitions.providers.map(provider => ({ ...provider, credentials: { apiKey: '', headers: {} } })) };
    return createEntries(snapshot, this.repo.installationId(), `http://127.0.0.1:${port}`);
  }
  private mutateDefinitions(operation: () => Promise<void> | void) {
    return this.queued(async () => {
      const before = this.repo.definitions();
      const versions = this.repo.versions();
      const port = this.gateway.status().port;
      await operation();
      const version = this.repo.versions().saved;
      // 已确认投影未变时延续同步水位，不代表写入过新的客户端文件。
      if (versions.saved === versions.synced && JSON.stringify(this.workbuddyEntries(before, versions.saved, port)) === JSON.stringify(this.workbuddyEntries(this.repo.definitions(), version, port))) {
        this.repo.markSynced(version);
      }
      if (this.gateway.status().state === 'running') {
        try { await this.applyLatest('apply'); }
        catch { /* 定义已持久化；应用错误由独立网关状态呈现。 */ }
      }
      return this.state();
    });
  }
  state() {
    const definitions = this.repo.definitions();
    const gateway = this.gateway.status();
    return {
      mode: this.mode, providers: definitions.providers.map(publicProvider), routes: definitions.routes,
      versions: this.repo.versions(), gateway: { ...gateway, error: gateway.error ? '网关操作失败，请重试' : null, configurationError: this.configurationError },
      workbuddy: { path: this.workbuddyPath, lastBackup: this.lastBackup, lastError: this.syncError, clientRefresh: 'unverified' as const },
      targets: this.targets.state(),
      lastError: this.lastError,
    };
  }
  // 本机网关 Bearer：仅在用户主动查看时返回，不进入 state/导出/诊断，避免每次写操作回执都携带它。
  gatewayToken(): { token: string } {
    return { token: this.token };
  }
  private checkEndpoint(endpoint: string) {
    if (this.mode === 'demo' && endpoint !== this.mockEndpoint) throw new AppError('DEMO_ENDPOINT_ONLY', '演示模式只能使用本次 mock 上游');
  }
  private async credentials(provider: Provider): Promise<CredentialBundle> {
    if (!provider.credentialRef) return { apiKey: '', headers: {} };
    try {
      const value = await this.store.get(provider.credentialRef);
      if (!value) throw new AppError('CREDENTIALS_MISSING', '已保存的凭据不可用，请重新配置', 409);
      return parse<CredentialBundle>(credentialBundleSchema, value);
    } catch (error) { throw safeFailure(error, 'CREDENTIAL_STORE_UNAVAILABLE', '凭据库不可用，旧配置未更改'); }
  }
  async providerApiKey(id: string): Promise<{ apiKey: string }> {
    const provider = this.repo.definitions().providers.find(item => item.id === id) ?? missing('Provider');
    const bundle = await this.credentials(provider);
    return { apiKey: bundle.apiKey };
  }
  private async cleanup(ref: string | null) {
    if (!ref) return;
    try { await this.store.delete(ref); }
    catch { this.lastError = '配置已保存，但旧凭据清理失败；请检查系统凭据库'; }
  }
  private async saveProvider(definitions: Definitions, provider: Provider, bundle?: CredentialBundle, previous?: Provider) {
    let newRef: string | null = null;
    if (bundle !== undefined) {
      const hasCredentials = !!bundle.apiKey || Object.keys(bundle.headers).length > 0;
      newRef = hasCredentials ? `provider:${randomUUID()}` : null;
      if (newRef) {
        try { await this.store.set(newRef, bundle); }
        catch { await this.cleanup(newRef); throw new AppError('CREDENTIAL_STORE_UNAVAILABLE', '凭据未保存，旧配置未更改', 503); }
      }
      provider = { ...provider, credentialRef: newRef, hasCredentials, headerNames: Object.keys(bundle.headers) };
    }
    const next = { ...definitions, providers: previous ? definitions.providers.map(item => item.id === provider.id ? provider : item) : [...definitions.providers, provider] };
    try { this.repo.replace(next); }
    catch (error) { if (newRef) await this.cleanup(newRef); throw error; }
    if (bundle !== undefined && previous?.credentialRef !== newRef) await this.cleanup(previous?.credentialRef ?? null);
  }
  createProvider(input: unknown) {
    return this.mutateDefinitions(async () => {
      const data = parse<ReturnType<typeof providerInputSchema.parse>>(providerInputSchema, input);
      this.checkEndpoint(data.endpoint);
      const definitions = this.repo.definitions();
      if (definitions.providers.some(item => item.code === data.code)) conflict();
      await this.saveProvider(definitions, { id: randomUUID(), code: data.code, name: data.name, endpoint: data.endpoint, protocol: data.protocol, enabled: data.enabled, credentialRef: null, headerNames: [], hasCredentials: false, uaAllowlist: data.uaAllowlist ?? [] }, { apiKey: data.apiKey ?? '', headers: data.headers ?? {} });
    });
  }
  updateProvider(id: string, input: unknown) {
    return this.mutateDefinitions(async () => {
      const data = parse<ReturnType<typeof providerUpdateSchema.parse>>(providerUpdateSchema, input);
      const definitions = this.repo.definitions();
      const previous = definitions.providers.find(item => item.id === id) ?? missing('Provider');
      this.checkEndpoint(data.endpoint ?? previous.endpoint);
      let bundle: CredentialBundle | undefined;
      if (data.apiKey !== undefined || data.headers !== undefined) {
        if (data.apiKey !== undefined && data.headers !== undefined) bundle = { apiKey: data.apiKey, headers: data.headers };
        else {
          const old = await this.credentials(previous);
          bundle = { apiKey: data.apiKey ?? old.apiKey, headers: data.headers ?? old.headers };
        }
      }
      const { apiKey: _, headers: __, ...fields } = data;
      await this.saveProvider(definitions, { ...previous, ...fields }, bundle, previous);
    });
  }
  deleteProvider(id: string) {
    return this.mutateDefinitions(async () => {
      const definitions = this.repo.definitions();
      const previous = definitions.providers.find(item => item.id === id) ?? missing('Provider');
      this.repo.replace({ providers: definitions.providers.filter(item => item.id !== id), routes: definitions.routes.filter(item => item.providerId !== id) });
      await this.cleanup(previous.credentialRef);
    });
  }
  createRoute(input: unknown) { return this.saveRoute(null, input); }
  updateRoute(id: string, input: unknown) { return this.saveRoute(id, input); }
  private saveRoute(id: string | null, input: unknown) {
    return this.mutateDefinitions(() => {
      if (!input || typeof input !== 'object' || Array.isArray(input)) throw new AppError('INVALID_INPUT', '路由输入必须是对象');
      const definitions = this.repo.definitions();
      const previous = id ? definitions.routes.find(item => item.id === id) ?? missing('路由') : null;
      const { id: _id, alias: _alias, capabilities: previousCapabilities, capabilitySources: previousSources, ...previousInput } = previous ?? {};
      const { capabilities: provided, capabilitySources: suppliedSources, discoveryEndpoint, ...changes } = parse<ReturnType<typeof routePatchSchema.parse>>(routePatchSchema, input);
      const supplied: Partial<Capabilities> = Object.fromEntries(Object.entries(provided ?? {}).filter(([key]) => suppliedSources?.[key as CapabilityKey] !== 'unknown'));
      const data = parse<ReturnType<typeof routeInputSchema.parse>>(routeInputSchema, { ...previousInput, ...changes });
      const provider = definitions.providers.find(item => item.id === data.providerId) ?? missing('Provider');
      if (discoveryEndpoint !== undefined && provider.endpoint !== discoveryEndpoint) {
        throw new AppError('DISCOVERY_ENDPOINT_CHANGED', 'Provider 端点已变化，请重新获取模型列表或改用手填模型 ID', 409);
      }
      const alias = `${provider.code}/${data.modelCode}`;
      if (definitions.routes.some(item => item.id !== id && item.alias === alias)) conflict();
      const sameIdentity = previous?.providerId === data.providerId && previous?.upstreamModelId === data.upstreamModelId;
      const baseCapabilities = sameIdentity ? previousCapabilities! : catalogCapabilities(data.upstreamModelId);
      let capabilitySources: CapabilitySources | undefined = sameIdentity ? previousSources :
        Object.fromEntries(Object.keys(baseCapabilities).map(key => [key, 'catalog']));
      const unknownKeys = Object.entries(suppliedSources ?? {}).filter(([, source]) => source === 'unknown').map(([key]) => key as CapabilityKey);
      if (capabilitySources === undefined && unknownKeys.length) {
        capabilitySources = {};
      }
      if (capabilitySources !== undefined) {
        capabilitySources = { ...capabilitySources };
        for (const key of unknownKeys) {
          if (previous && sameIdentity) capabilitySources[key] = 'unknown';
        }
        for (const key of Object.keys(supplied ?? {}) as CapabilityKey[]) {
          const source = suppliedSources?.[key];
          if (source === 'unknown') continue;
          const unchanged = sameIdentity && JSON.stringify(baseCapabilities[key]) === JSON.stringify(supplied?.[key]);
          if (unchanged && source !== 'manual') continue;
          capabilitySources[key] = !previous && source !== undefined ? source : 'manual';
        }
      }
      const capabilities = capabilitiesSchema.parse({ ...baseCapabilities, ...supplied });
      const route = { ...data, id: id ?? randomUUID(), alias, capabilities, ...(capabilitySources === undefined ? {} : { capabilitySources }) };
      this.repo.replace({ ...definitions, routes: id ? definitions.routes.map(item => item.id === id ? route : item) : [...definitions.routes, route] });
    });
  }
  deleteRoute(id: string) {
    return this.mutateDefinitions(() => {
      const definitions = this.repo.definitions();
      if (!definitions.routes.some(item => item.id === id)) missing('路由');
      this.repo.replace({ ...definitions, routes: definitions.routes.filter(item => item.id !== id) });
    });
  }
  async discoverModels(id: string, signal?: AbortSignal): Promise<{ endpoint: string; models: DiscoveredModel[] }> {
    let timeout: AbortSignal | undefined;
    try {
      const provider = this.repo.definitions().providers.find(item => item.id === id) ?? missing('Provider');
      this.checkEndpoint(provider.endpoint);
      const bundle = await this.credentials(provider);
      const userAgent = resolveUserAgent(provider);
      timeout = AbortSignal.timeout(10_000);
      const modelHeaders = new Headers(bundle.headers);
      modelHeaders.set('user-agent', userAgent);
      if (bundle.apiKey) modelHeaders.set('authorization', `Bearer ${bundle.apiKey}`);
      const response = await fetch(`${provider.endpoint.replace(/\/+$/, '')}/models`, {
        headers: modelHeaders,
        redirect: 'manual', signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
      if (!response.ok) {
        void response.body?.cancel().catch(() => {});
        const status = response.status;
        if ([301, 302, 303, 307, 308].includes(status)) throw new AppError('DISCOVERY_REDIRECT', `上游返回 HTTP ${status} 重定向。BuddyMux 未跟随跳转，请填写上游提供的直接 API 基础地址。`, 502);
        if (status === 401) throw new AppError('DISCOVERY_AUTH_FAILED', '上游返回 HTTP 401：请检查 Provider 的 API Key 或认证请求头。', 502);
        if (status === 403) throw new AppError('DISCOVERY_AUTH_FAILED', '上游返回 HTTP 403：请检查当前凭据的模型列表读取权限。', 502);
        if (status === 404) throw new AppError('DISCOVERY_LIST_UNAVAILABLE', '上游返回 HTTP 404：未找到 /models 接口。请检查 Provider 的 API 基础地址是否缺少路径（例如 Ollama 的 /v1）。', 502);
        if (status === 405) throw new AppError('DISCOVERY_LIST_UNAVAILABLE', '上游返回 HTTP 405：该地址不支持 GET /models。请检查 API 基础地址，或手填模型 ID。', 502);
        throw new AppError('DISCOVERY_FAILED', `上游模型列表接口返回 HTTP ${status}。请检查上游服务后重试。`, 502);
      }
      const value = await response.json().catch((error: unknown) => {
        if (!(error instanceof SyntaxError)) throw error;
        throw new AppError('INVALID_MODEL_LIST', '上游返回的模型列表不是有效的 JSON。请检查 API 基础地址。', 502);
      }) as any;
      if (!value || !Array.isArray(value.data) || value.data.some((item: any) => !item || typeof item.id !== 'string' || !item.id || item.id.length > 512 || /[\r\n\0]/.test(item.id))) throw new AppError('INVALID_MODEL_LIST', '无法读取模型列表，已有路由未受影响', 502);
      const grouped = new Map<string, Partial<Capabilities>>();
      for (const row of value.data as Array<{ id: string }>) {
        grouped.set(row.id, { ...readUpstreamFields(row), ...grouped.get(row.id) });
      }
      const ollamaBase = ollamaNativeBase(provider.endpoint);
      if (ollamaBase) {
        for (const modelId of grouped.keys()) {
          if (signal?.aborted) throw signal.reason;
          try {
            const detailHeaders = new Headers(bundle.headers);
            detailHeaders.set('user-agent', userAgent);
            detailHeaders.set('content-type', 'application/json');
            const detail = await fetch(`${ollamaBase}/api/show`, {
              method: 'POST',
              headers: detailHeaders,
              body: JSON.stringify({ model: modelId }),
              redirect: 'manual',
              signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
            });
            if (!detail.ok) { void detail.body?.cancel().catch(() => {}); continue; }
            const detailValue = await detail.json() as unknown;
            grouped.set(modelId, { ...grouped.get(modelId), ...readOllamaShowFields(detailValue) });
          } catch (error) {
            if (signal?.aborted || timeout?.aborted) throw error;
          }
        }
      }
      return { endpoint: provider.endpoint, models: [...grouped].map(([modelId, fields]) => mergeDiscoveredCapabilities(modelId, fields)) };
    } catch (error) {
      const message = signal?.aborted ? '本次模型列表请求已取消。'
        : timeout?.aborted ? '读取上游模型列表超时（10 秒）。请检查服务和网络后重试。'
        : '未能读取上游模型列表响应。请检查 API 基础地址、网络和上游服务是否正常。';
      throw safeFailure(error, 'DISCOVERY_FAILED', message);
    }
  }
  startGateway() {
    return this.queued(async () => {
      this.repo.setGatewayDesired('running');
      this.resetRecovery();
      // 显式启动是用户要求运行当前配置：停止期间保存的修改也必须生效。
      // 恢复点只供服务自动恢复/崩溃恢复使用，不覆盖用户显式启动意图。
      await this.applyLatest('start');
      return this.state();
    });
  }
  restoreGateway() {
    return this.queued(async () => {
      // 路线图 §2：用户主动停止网关后，服务重启或登录自启不得擅自恢复。
      if (this.repo.gatewayDesired() === 'stopped') return this.state();
      this.recoverySuppressed = false;
      const point = this.repo.restorePoint();
      if (!point || point.version > this.repo.versions().saved) {
        // 无恢复点时同样用当前保存配置启动，让 ./start 真正同时起管理服务与网关。
        await this.applyLatest('start');
        return this.state();
      }
      await this.restoreFrom(point);
      return this.state();
    });
  }
  /** 注册网关状态变化监听（透传控制器事件）；供桌面壳托盘等外部视图使用，替代轮询。 */
  setGatewayStatusListener(listener: ((status: GatewayStatusView) => void) | undefined): void {
    this.gateway.setOnStateChange?.(listener);
  }
  /** 网关进程运行中意外退出（由控制器回调）；按恢复点限次自动恢复。 */
  handleGatewayCrash() {
    if (this.recoverySuppressed) return;
    if (this.recoveryAttempts >= this.crashRecovery.maxAttempts) return;
    if (this.recoveryTimer !== null) return;
    const attempt = this.recoveryAttempts + 1;
    this.recoveryAttempts = attempt;
    const delay = this.crashRecovery.baseDelayMs * 2 ** (attempt - 1);
    this.recoveryTimer = setTimeout(() => {
      this.recoveryTimer = null;
      if (this.recoverySuppressed) return;
      if (this.gateway.status().state === 'running' || this.gateway.status().state === 'starting') return;
      void this.queued(async () => {
        if (this.recoverySuppressed) return;
        const point = this.repo.restorePoint();
        if (!point || this.gateway.status().state === 'running' || this.gateway.status().state === 'starting') return;
        try { await this.restoreFrom(point); }
        catch { /* 恢复失败原因已呈现为 configurationError；不再静默换配置。 */ }
      });
    }, delay);
  }
  private resetRecovery() {
    this.recoverySuppressed = false;
    this.recoveryAttempts = 0;
    if (this.recoveryTimer !== null) { clearTimeout(this.recoveryTimer); this.recoveryTimer = null; }
  }
  private async restoreFrom(point: { version: number; definitions: Definitions }) {
    try {
      for (const provider of point.definitions.providers) this.checkEndpoint(provider.endpoint);
      let snapshot: RuntimeSnapshot;
      try { snapshot = await buildSnapshot(point.definitions, point.version, this.token, this.store); }
      catch (error) { throw safeFailure(error, 'CREDENTIAL_STORE_UNAVAILABLE', '无法读取网关所需凭据'); }
      await this.gateway.start(snapshot);
      this.repo.saveRestorePoint(point.version, point.definitions);
      this.repo.markApplied(point.version);
      this.configurationError = null;
    } catch (error) {
      const safe = safeFailure(error, 'GATEWAY_CONFIGURATION_FAILED', '恢复上次应用的网关配置失败，请检查凭据与上游后重试或重新应用');
      this.configurationError = safe.message;
      throw safe;
    }
  }
  applyGateway() { return this.changeGateway('apply'); }
  private async applyLatest(method: 'start' | 'apply') {
    try {
      const definitions = this.repo.definitions();
      for (const provider of definitions.providers) this.checkEndpoint(provider.endpoint);
      const version = this.repo.versions().saved;
      let snapshot: RuntimeSnapshot;
      try { snapshot = await buildSnapshot(definitions, version, this.token, this.store); }
      catch (error) { throw safeFailure(error, 'CREDENTIAL_STORE_UNAVAILABLE', '无法读取网关所需凭据'); }
      await this.gateway[method](snapshot);
      this.repo.saveRestorePoint(version, definitions);
      this.repo.markApplied(version);
      this.configurationError = null;
    } catch (error) {
      const safe = safeFailure(error, 'GATEWAY_CONFIGURATION_FAILED', '网关配置未生效，请重试');
      this.configurationError = safe.message;
      throw safe;
    }
  }
  private changeGateway(method: 'start' | 'apply') {
    return this.queued(async () => {
      await this.applyLatest(method);
      return this.state();
    });
  }
  stopGateway(intent: 'user' | 'shutdown' = 'user') {
    return this.queued(async () => {
      // 关停整个服务不视为用户放弃网关；期望状态保留，下次启动按恢复点恢复。
      if (intent === 'user') this.repo.setGatewayDesired('stopped');
      this.recoverySuppressed = true;
      if (this.recoveryTimer !== null) { clearTimeout(this.recoveryTimer); this.recoveryTimer = null; }
      await this.gateway.stop();
      return this.state();
    });
  }
  targetPresets() { return this.targets.presets(); }
  detectTargets(input: unknown) { return this.queued(() => this.targets.detect(input)); }
  createTarget(input: unknown) { return this.queued(async () => { await this.targets.create(input); return this.state(); }); }
  updateTarget(id: string, input: unknown) { return this.queued(() => { this.targets.update(id, input); return this.state(); }); }
  removeTarget(id: string) { return this.queued(() => { this.targets.remove(id); return this.state(); }); }
  previewTarget(id: string, input: unknown) { return this.queued(() => this.targets.preview(id, input)); }
  commitTarget(id: string, input: unknown) { return this.queued(async () => { await this.targets.commit(id, input); return this.state(); }); }
  syncWorkBuddy(input?: unknown) {
    return this.queued(async () => {
      const legacy = this.repo.targets().find(target => target.id === 'workbuddy-default');
      if (!legacy) throw new AppError('NOT_FOUND', '原 WorkBuddy 目标已停止管理，请在工具接入中选择目标', 404);
      try {
        // Internal no-argument calls retain the original service contract; HTTP callers must approve a preview.
        const approval = input as { approvalId?: unknown; confirmEmpty?: unknown } | null;
        const preview = input === undefined ? await this.targets.preview(legacy.id, {}) : null;
        await this.targets.commit(legacy.id, preview ? { approvalId: preview.approvalId, confirmEmpty: true } : { approvalId: approval?.approvalId, confirmEmpty: approval?.confirmEmpty });
        this.lastBackup = this.repo.targets().find(target => target.id === legacy.id)?.receipt?.backupPath ?? null;
        this.syncError = null;
        return this.state();
      } catch (error) { const safe = safeFailure(error); this.syncError = safe.message; throw safe; }
    });
  }
  exportDefinitions() {
    const definitions = this.repo.definitions();
    return { providers: definitions.providers.map(provider => ({ ...publicProvider(provider), headerNames: [], hasCredentials: false })), routes: definitions.routes };
  }
  importDefinitions(input: unknown) {
    return this.mutateDefinitions(() => {
      if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => !['providers', 'routes'].includes(key))) throw new AppError('INVALID_INPUT', '导入格式无效');
      const value = input as { providers: unknown[]; routes: unknown[] };
      if (!Array.isArray(value.providers) || !Array.isArray(value.routes)) throw new AppError('INVALID_INPUT', '导入格式无效');
      const providers = value.providers.map(item => {
        if (!item || typeof item !== 'object' || Object.keys(item).some(key => !['id', 'code', 'name', 'endpoint', 'protocol', 'enabled', 'headerNames', 'hasCredentials', 'uaAllowlist'].includes(key))) throw new AppError('INVALID_INPUT', '导入不得包含凭据引用或秘密');
        const provider = parse<Provider>(providerSchema, { ...item, credentialRef: null, headerNames: [], hasCredentials: false });
        this.checkEndpoint(provider.endpoint); return provider;
      });
      const routes = value.routes.map(item => parse<ReturnType<typeof routeSchema.parse>>(routeSchema, item));
      const definitions = this.repo.definitions();
      const ids = new Set([...definitions.providers.map(item => item.id), ...definitions.routes.map(item => item.id)]);
      const codes = new Set(definitions.providers.map(item => item.code));
      const aliases = new Set(definitions.routes.map(item => item.alias));
      for (const provider of providers) { if (ids.has(provider.id) || codes.has(provider.code)) conflict(); ids.add(provider.id); codes.add(provider.code); }
      for (const route of routes) { if (ids.has(route.id) || aliases.has(route.alias)) conflict(); ids.add(route.id); aliases.add(route.alias); }
      this.repo.replace({ providers: [...definitions.providers, ...providers], routes: [...definitions.routes, ...routes] });
    });
  }
}
