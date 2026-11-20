import { credentialBundleSchema, definitionsSchema, type CredentialStore, type Definitions, type ModelRoute, type RuntimeSnapshot } from '@buddymux/contracts';
import { AppError } from './errors.ts';

export async function buildSnapshot(defs: Definitions, version: number, token: string, store: CredentialStore): Promise<RuntimeSnapshot> {
  const parsed = definitionsSchema.safeParse(defs);
  if (!parsed.success) throw new AppError('INVALID_DEFINITIONS', '配置定义无效');
  if (!Number.isSafeInteger(version) || version < 0) throw new AppError('INVALID_VERSION', '配置版本无效');
  if (!token || /\s/.test(token)) throw new AppError('INVALID_GATEWAY_TOKEN', '本机网关凭据无效');
  const providers: RuntimeSnapshot['providers'] = [];
  for (const provider of parsed.data.providers) {
    const bundle = provider.enabled && provider.credentialRef ? await store.get(provider.credentialRef) : { apiKey: '', headers: {} };
    if (!bundle) throw new AppError('CREDENTIALS_MISSING', 'Provider 凭据缺失', 409);
    const credentials = credentialBundleSchema.safeParse(bundle);
    if (!credentials.success) throw new AppError('CREDENTIALS_INVALID', 'Provider 凭据无效', 409);
    providers.push({ ...provider, credentials: credentials.data });
  }
  return { version, token, providers, routes: parsed.data.routes };
}

export function resolveRoute(snapshot: RuntimeSnapshot, alias: string): { provider: RuntimeSnapshot['providers'][number]; route: ModelRoute } {
  const route = snapshot.routes.find(item => item.alias === alias);
  if (!route) throw new AppError('ROUTE_NOT_FOUND', '模型路由不存在', 404);
  if (!route.enabled) throw new AppError('ROUTE_DISABLED', '模型路由已停用', 503);
  const provider = snapshot.providers.find(item => item.id === route.providerId);
  if (!provider) throw new AppError('PROVIDER_NOT_FOUND', 'Provider 不存在', 503);
  if (!provider.enabled) throw new AppError('PROVIDER_DISABLED', 'Provider 已停用', 503);
  return { provider, route };
}
