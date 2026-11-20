import { credentialBundleSchema, type CredentialBundle, type CredentialStore } from '@buddymux/contracts';
import { AppError } from './errors.ts';

export class MemoryCredentialStore implements CredentialStore {
  readonly mode = 'demo';
  private readonly values = new Map<string, CredentialBundle>();
  async get(ref: string): Promise<CredentialBundle | null> {
    const value = this.values.get(ref);
    return value ? structuredClone(value) : null;
  }
  async set(ref: string, value: CredentialBundle): Promise<void> {
    this.values.set(ref, credentialBundleSchema.parse(value));
  }
  async delete(ref: string): Promise<void> {
    this.values.delete(ref);
  }
}

type KeyringModule = Pick<typeof import('@napi-rs/keyring'), 'Entry'>;
interface SystemCredentialStoreOptions {
  service?: string;
  load?: () => Promise<KeyringModule>;
  platform?: NodeJS.Platform;
}
export class SystemCredentialStore implements CredentialStore {
  readonly mode = 'real';
  private readonly service: string;
  private readonly load: () => Promise<KeyringModule>;
  private readonly platform: NodeJS.Platform;
  constructor(options: SystemCredentialStoreOptions = {}) {
    this.service = options.service ?? 'BuddyMux';
    this.load = options.load ?? (() => import('@napi-rs/keyring'));
    this.platform = options.platform ?? process.platform;
  }
  private async entry(ref: string) {
    const { Entry } = await this.load();
    return new Entry(this.service, ref, this.platform === 'linux' ? { linux: { store: 'secret-service' } } : undefined);
  }
  async get(ref: string): Promise<CredentialBundle | null> {
    try {
      const serialized = (await this.entry(ref)).getPassword();
      return serialized === null ? null : credentialBundleSchema.parse(JSON.parse(serialized));
    } catch { throw new AppError('CREDENTIAL_STORE_UNAVAILABLE', '系统凭据库不可用', 503); }
  }
  async set(ref: string, value: CredentialBundle): Promise<void> {
    const bundle = credentialBundleSchema.parse(value);
    try { (await this.entry(ref)).setPassword(JSON.stringify(bundle)); }
    catch { throw new AppError('CREDENTIAL_STORE_UNAVAILABLE', '系统凭据库不可用', 503); }
  }
  async delete(ref: string): Promise<void> {
    try { (await this.entry(ref)).deletePassword(); }
    catch { throw new AppError('CREDENTIAL_STORE_UNAVAILABLE', '系统凭据库不可用', 503); }
  }
}
