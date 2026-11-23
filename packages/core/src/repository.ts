import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { chmodSync, copyFileSync, existsSync, mkdirSync, openSync, closeSync, statSync } from 'node:fs';
import { dirname } from 'node:path';
import { clientTargetSchema, definitionsSchema, type ClientTarget, type Definitions, type ModelRoute, type Versions } from '@buddymux/contracts';
import { AppError } from './errors.ts';

interface StateRow { saved: number; applied: number | null; synced: number | null; installation_id: string; gateway_desired: string | null }
interface ProviderRow {
  id: string; code: string; name: string; endpoint: string; protocol: string; enabled: number;
  credential_ref: string | null; header_names: string; has_credentials: number;
  ua_allowlist: string;
}
interface RouteRow {
  id: string; provider_id: string; model_code: string; upstream_model_id: string;
  name: string; alias: string; enabled: number; capabilities: string;
}
function encodeRouteCapabilities(route: ModelRoute): string {
  const { capabilities, capabilitySources } = route;
  return JSON.stringify(capabilitySources === undefined ? capabilities : { capabilities, capabilitySources });
}
function decodeRouteCapabilities(raw: string): { capabilities: unknown; capabilitySources?: unknown } {
  const parsed: unknown = JSON.parse(raw);
  if (typeof parsed === 'object' && parsed !== null && 'capabilities' in parsed) {
    return { capabilities: parsed.capabilities, ...('capabilitySources' in parsed ? { capabilitySources: parsed.capabilitySources } : {}) };
  }
  return { capabilities: parsed };
}
export class Repository {
  private readonly database: DatabaseSync;
  constructor(path: string) {
    const existingDatabase = path !== ':memory:' && existsSync(path) && statSync(path).size > 0;
    if (path !== ':memory:') {
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
      closeSync(openSync(path, 'a', 0o600));
    }
    this.database = new DatabaseSync(path);
    if (path !== ':memory:') chmodSync(path, 0o600);
    const stateColumns = this.database.prepare('PRAGMA table_info(state)').all();
    if (stateColumns.some(column => column.name === 'definitions')) {
      this.database.close();
      throw new AppError('UNSUPPORTED_DATABASE_FORMAT', '此开发数据库格式已过期，请使用新的隔离数据目录');
    }
    const hasDesired = !stateColumns.length || stateColumns.some(column => column.name === 'gateway_desired');
    const routeColumns = this.database.prepare('PRAGMA table_info(routes)').all();
    const providerColumns = this.database.prepare('PRAGMA table_info(providers)').all();
    const hasPublished = routeColumns.some(column => column.name === 'published');
    const hasProtocol = !providerColumns.length || providerColumns.some(column => column.name === 'protocol');
    const hasUaAllowlist = !providerColumns.length || providerColumns.some(column => column.name === 'ua_allowlist');
    const targetTables = this.database.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('client_targets','client_target_meta')").all();
    if (existingDatabase && (hasPublished || !hasProtocol || !hasUaAllowlist || targetTables.length !== 2)) {
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const backup = `${path}.backup-${stamp}-${randomUUID()}`;
      copyFileSync(path, backup);
      chmodSync(backup, 0o600);
    }
    this.database.exec('PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON; BEGIN IMMEDIATE');
    try {
      this.database.exec(`
        CREATE TABLE IF NOT EXISTS state (
          id INTEGER PRIMARY KEY CHECK(id=1), saved INTEGER NOT NULL,
          applied INTEGER, synced INTEGER, installation_id TEXT NOT NULL,
          gateway_desired TEXT CHECK(gateway_desired IN ('running','stopped'))
        );
        CREATE TABLE IF NOT EXISTS providers (
          id TEXT PRIMARY KEY NOT NULL, code TEXT NOT NULL UNIQUE,
          name TEXT NOT NULL, endpoint TEXT NOT NULL,
          protocol TEXT NOT NULL DEFAULT 'chat' CHECK(protocol IN ('chat','responses')),
          enabled INTEGER NOT NULL CHECK(enabled IN (0,1)), credential_ref TEXT,
          header_names TEXT NOT NULL CHECK(json_valid(header_names)),
          has_credentials INTEGER NOT NULL CHECK(has_credentials IN (0,1)),
          position INTEGER NOT NULL,
          ua_allowlist TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(ua_allowlist))
        );
        CREATE TABLE IF NOT EXISTS routes (
          id TEXT PRIMARY KEY NOT NULL, provider_id TEXT NOT NULL REFERENCES providers(id),
          model_code TEXT NOT NULL, upstream_model_id TEXT NOT NULL, name TEXT NOT NULL,
          alias TEXT NOT NULL UNIQUE, enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
          capabilities TEXT NOT NULL CHECK(json_valid(capabilities)), position INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS client_targets (
          id TEXT PRIMARY KEY NOT NULL, payload TEXT NOT NULL CHECK(json_valid(payload))
        );
        CREATE TABLE IF NOT EXISTS client_target_meta (
          key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS restore_point (
          id INTEGER PRIMARY KEY CHECK(id=1), version INTEGER NOT NULL,
          definitions TEXT NOT NULL CHECK(json_valid(definitions))
        );
      `);
      if (hasPublished) this.database.exec('ALTER TABLE routes DROP COLUMN published');
      if (!hasProtocol) this.database.exec("ALTER TABLE providers ADD COLUMN protocol TEXT NOT NULL DEFAULT 'chat'");
      if (!hasUaAllowlist) this.database.exec("ALTER TABLE providers ADD COLUMN ua_allowlist TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(ua_allowlist))");
      if (!hasDesired) this.database.exec("ALTER TABLE state ADD COLUMN gateway_desired TEXT CHECK(gateway_desired IN ('running','stopped'))");
      this.database.prepare('INSERT OR IGNORE INTO state(id,saved,installation_id) VALUES(1,0,?)').run(randomUUID());
      this.database.exec('COMMIT');
    } catch (error) {
      this.database.exec('ROLLBACK');
      this.database.close();
      throw error;
    }
  }
  private state(): StateRow {
    return this.database.prepare('SELECT saved,applied,synced,installation_id,gateway_desired FROM state WHERE id=1').get() as unknown as StateRow;
  }
  definitions(): Definitions {
    const providers = this.database.prepare('SELECT * FROM providers ORDER BY position').all() as unknown as ProviderRow[];
    const routes = this.database.prepare('SELECT * FROM routes ORDER BY position').all() as unknown as RouteRow[];
    return definitionsSchema.parse({
      providers: providers.map(row => ({
        id: row.id, code: row.code, name: row.name, endpoint: row.endpoint,
        protocol: row.protocol, enabled: row.enabled === 1, credentialRef: row.credential_ref,
        headerNames: JSON.parse(row.header_names), hasCredentials: row.has_credentials === 1,
        uaAllowlist: JSON.parse(row.ua_allowlist),
      })),
      routes: routes.map(row => ({
        id: row.id, providerId: row.provider_id, modelCode: row.model_code,
        upstreamModelId: row.upstream_model_id, name: row.name, alias: row.alias,
        enabled: row.enabled === 1,
        ...decodeRouteCapabilities(row.capabilities),
      })),
    });
  }
  versions(): Versions {
    const { saved, applied, synced } = this.state();
    return { saved, applied, synced };
  }
  initializeLegacyTarget(path: string): void {
    this.database.exec('BEGIN IMMEDIATE');
    try {
      const initialized = this.database.prepare("SELECT value FROM client_target_meta WHERE key='legacy_initialized'").get();
      if (!initialized) {
        this.saveTarget({
          id: 'workbuddy-default', name: 'WorkBuddy', tool: 'workbuddy', path,
          owner: this.installationId(), revision: 1, selection: { mode: 'all', routeIds: [] },
          receipt: null, legacySyncedVersion: this.versions().synced,
        });
        this.database.prepare("INSERT INTO client_target_meta(key,value) VALUES('legacy_initialized','1')").run();
      }
      this.database.exec('COMMIT');
    } catch (error) {
      this.database.exec('ROLLBACK');
      throw error;
    }
  }
  targets(): ClientTarget[] {
    const rows = this.database.prepare('SELECT payload FROM client_targets ORDER BY rowid').all();
    return rows.map(row => clientTargetSchema.parse(JSON.parse(row.payload as string)));
  }
  saveTarget(target: ClientTarget): void {
    const parsed = clientTargetSchema.parse(target);
    this.database.prepare('INSERT INTO client_targets(id,payload) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload').run(parsed.id, JSON.stringify(parsed));
  }
  deleteTarget(id: string): void {
    this.database.prepare('DELETE FROM client_targets WHERE id=?').run(id);
  }
  replace(definitions: Definitions): number {
    const parsed = definitionsSchema.safeParse(definitions);
    if (!parsed.success) throw new AppError('INVALID_DEFINITIONS', '配置定义无效');
    this.database.exec('BEGIN IMMEDIATE');
    try {
      const previous = this.definitions();
      for (const provider of parsed.data.providers) {
        const old = previous.providers.find(item => item.id === provider.id);
        if (old && old.code !== provider.code) throw new AppError('PROVIDER_CODE_IMMUTABLE', 'Provider code 创建后不可修改');
      }
      this.database.exec('DELETE FROM routes; DELETE FROM providers;');
      const insertProvider = this.database.prepare('INSERT INTO providers(id,code,name,endpoint,protocol,enabled,credential_ref,header_names,has_credentials,position,ua_allowlist) VALUES(?,?,?,?,?,?,?,?,?,?,?)');
      parsed.data.providers.forEach((provider, position) => {
        insertProvider.run(provider.id, provider.code, provider.name, provider.endpoint, provider.protocol, Number(provider.enabled), provider.credentialRef, JSON.stringify(provider.headerNames), Number(provider.hasCredentials), position, JSON.stringify(provider.uaAllowlist ?? []));
      });
      const insertRoute = this.database.prepare('INSERT INTO routes(id,provider_id,model_code,upstream_model_id,name,alias,enabled,capabilities,position) VALUES(?,?,?,?,?,?,?,?,?)');
      parsed.data.routes.forEach((route, position) => {
        insertRoute.run(route.id, route.providerId, route.modelCode, route.upstreamModelId, route.name, route.alias, Number(route.enabled), encodeRouteCapabilities(route), position);
      });
      const routeIds = new Set(parsed.data.routes.map(route => route.id));
      const deletedRouteIds = new Set(previous.routes.filter(route => !routeIds.has(route.id)).map(route => route.id));
      for (const target of this.targets()) {
        const selected = target.selection.routeIds.filter(id => !deletedRouteIds.has(id));
        if (selected.length !== target.selection.routeIds.length) {
          this.saveTarget({ ...target, selection: { ...target.selection, routeIds: selected }, revision: target.revision + 1 });
        }
      }
      this.database.prepare('UPDATE state SET saved=saved+1 WHERE id=1').run();
      const version = this.versions().saved;
      this.database.exec('COMMIT');
      return version;
    } catch (error) {
      this.database.exec('ROLLBACK');
      throw error;
    }
  }
  private mark(field: 'applied' | 'synced', version: number): void {
    if (!Number.isSafeInteger(version) || version < 0 || version > this.versions().saved) throw new AppError('INVALID_VERSION', '配置版本无效');
    this.database.prepare(`UPDATE state SET ${field}=? WHERE id=1`).run(version);
  }
  markApplied(version: number): void { this.mark('applied', version); }
  markSynced(version: number): void { this.mark('synced', version); }
  saveRestorePoint(version: number, definitions: Definitions): void {
    const parsed = definitionsSchema.safeParse(definitions);
    if (!parsed.success || parsed.data === undefined) throw new AppError('INVALID_DEFINITIONS', '配置定义无效');
    this.database.prepare('INSERT INTO restore_point(id,version,definitions) VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET version=excluded.version, definitions=excluded.definitions').run(version, JSON.stringify(parsed.data));
  }
  restorePoint(): { version: number; definitions: Definitions } | null {
    const row = this.database.prepare('SELECT version,definitions FROM restore_point WHERE id=1').get() as { version: number; definitions: string } | undefined;
    if (!row) return null;
    try {
      const parsed = definitionsSchema.safeParse(JSON.parse(row.definitions));
      return parsed.success && parsed.data ? { version: row.version, definitions: parsed.data } : null;
    } catch { return null; }
  }
  installationId(): string { return this.state().installation_id; }
  gatewayDesired(): 'running' | 'stopped' | null {
    const desired = this.state().gateway_desired;
    return desired === 'running' || desired === 'stopped' ? desired : null;
  }
  setGatewayDesired(desired: 'running' | 'stopped'): void {
    this.database.prepare('UPDATE state SET gateway_desired=? WHERE id=1').run(desired);
  }
  close(): void { this.database.close(); }
}
