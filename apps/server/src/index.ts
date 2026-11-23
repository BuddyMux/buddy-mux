import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CredentialStore } from '@buddymux/contracts';
import { Repository } from '@buddymux/core/repository';
import { MemoryCredentialStore, SystemCredentialStore } from '@buddymux/core/credentials';
import { AppError } from '@buddymux/core/errors';
import { GatewayController } from '../../gateway/src/controller.ts';
import { createManagementApp } from './app.ts';
import { ManagementService } from './service.ts';
import { createMockUpstream } from './mock.ts';
import { lockRealData } from './data-lock.ts';

export { createManagementApp } from './app.ts';
export { ManagementService } from './service.ts';
export { createMockUpstream } from './mock.ts';

export interface RuntimeOptions {
  mode: 'demo' | 'real';
  gatewayPort: number;
  dataDir?: string;
  workbuddyPath?: string;
}
export async function loadLocalToken(store: CredentialStore, installationId: string): Promise<string> {
  const ref = `local-gateway-token:${installationId}`;
  try {
    const existing = await store.get(ref);
    if (existing) {
      if (!/^[A-Za-z0-9_-]{43,}$/.test(existing.apiKey)) throw new Error();
      return existing.apiKey;
    }
    const token = randomBytes(32).toString('base64url');
    await store.set(ref, { apiKey: token, headers: {} });
    return token;
  } catch { throw new AppError('CREDENTIAL_STORE_UNAVAILABLE', '无法读取或保存本机网关凭据；真实模式不会明文降级', 503); }
}

export async function createRuntime(options: RuntimeOptions) {
  if (!Number.isInteger(options.gatewayPort) || options.gatewayPort < 1 || options.gatewayPort > 65535) throw new AppError('INVALID_PORT', '网关端口无效');
  if (options.mode === 'demo' && (options.workbuddyPath || options.dataDir)) throw new AppError('DEMO_PATH_OVERRIDE', '演示模式不可覆盖真实配置或数据路径');
  if (options.mode === 'real' && (!options.dataDir || !options.workbuddyPath)) throw new AppError('REAL_PATH_REQUIRED', '真实模式需要明确的数据与配置路径');
  const dataDir = options.mode === 'demo' ? await mkdtemp(join(tmpdir(), 'buddymux-demo-')) : resolve(options.dataDir!);
  let repo: Repository | undefined;
  let mock: Awaited<ReturnType<typeof createMockUpstream>> | undefined;
  let gateway: GatewayController | undefined;
  let unlock: (() => void) | undefined;
  async function closeData() {
    try { repo?.close(); }
    finally {
      unlock?.();
      if (options.mode === 'demo') await rm(dataDir, { recursive: true, force: true });
    }
  }
  try {
    if (options.mode === 'real') {
      await mkdir(dataDir, { recursive: true, mode: 0o700 });
      unlock = lockRealData(await realpath(dataDir));
    }
    repo = new Repository(join(dataDir, 'state.db'));
    const store = options.mode === 'demo' ? new MemoryCredentialStore() : new SystemCredentialStore();
    const token = options.mode === 'demo' ? randomBytes(32).toString('base64url') : await loadLocalToken(store, repo.installationId());
    if (options.mode === 'demo') mock = await createMockUpstream();
    let crashForward: (() => void) | undefined;
    gateway = new GatewayController({ port: options.gatewayPort, onCrash: () => crashForward?.() });
    const service = new ManagementService(repo, store, gateway, options.mode, options.mode === 'demo' ? join(dataDir, 'models.json') : options.workbuddyPath!, token, mock?.endpoint);
    crashForward = () => service.handleGatewayCrash();
    if (mock) {
      for (const code of ['A', 'B']) {
        await service.createProvider({ code, name: `演示 Provider ${code}`, endpoint: mock.endpoint, apiKey: `demo-only-${code}` });
        const provider = service.state().providers.find(provider => provider.code === code)!;
        await service.createRoute({ providerId: provider.id, modelCode: 'gpt-6.2-sol', upstreamModelId: 'gpt-6.2-sol', name: `演示 ${code} · 能力仅为样例`, enabled: true });
      }
    }
    let closing: Promise<void> | undefined;
    return {
      dataDir, service,
      close() {
        closing ??= (async () => {
          try { await service.stopGateway('shutdown'); }
          finally {
            try { await mock?.close(); }
            finally { await closeData(); }
          }
        })();
        return closing;
      },
    };
  } catch (error) {
    await gateway?.stop().catch(() => {});
    await mock?.close().catch(() => {});
    await closeData();
    throw error;
  }
}
export async function startManagement(options: RuntimeOptions & { port: number; production?: boolean; autoStartGateway?: boolean }) {
  if (!Number.isInteger(options.port) || options.port < 1 || options.port > 65535 || options.port === options.gatewayPort) throw new AppError('INVALID_PORT', '管理和网关端口必须是不同的合法整数');
  const runtime = await createRuntime(options);
  const origin = `http://127.0.0.1:${options.port}`;
  const bootstrapToken = randomBytes(32).toString('base64url');
  const webRoot = fileURLToPath(new URL('../../web/', import.meta.url));
  let app: Awaited<ReturnType<typeof createManagementApp>> | undefined;
  try {
    const url = `${origin}/?bootstrap=${encodeURIComponent(bootstrapToken)}`;
    app = await createManagementApp({ service: runtime.service, origin, bootstrapToken, webRoot: options.production ? resolve(webRoot, 'dist') : webRoot, development: !options.production });
    await app.listen({ port: options.port, host: '127.0.0.1' });
    // 后台托管（launchd）没有终端；登录链接写入数据目录供 service status 读取，0600 权限，干净退出时移除。
    const loginFile = join(runtime.dataDir, 'login-url.txt');
    await writeFile(loginFile, `${url}\n`, { mode: 0o600 }).catch(() => {});
    if (options.autoStartGateway !== false) {
      // 启动即拉起网关：有恢复点按恢复点恢复，无恢复点用当前保存配置直接启动（见 ARCHITECTURE ADR-008）。
      // 失败原因保留在 configurationError；管理页仍可用，以便修复配置后重新启动网关。
      await runtime.service.restoreGateway().catch(() => {});
    }
    let closing: Promise<void> | undefined;
    return {
      url,
      service: runtime.service,
      close() {
        closing ??= (async () => { try { await app!.close(); } finally { await rm(loginFile, { force: true }).catch(() => {}); await runtime.close(); } })();
        return closing;
      },
    };
  } catch (error) { try { await app?.close(); } finally { await runtime.close(); } throw error; }
}
