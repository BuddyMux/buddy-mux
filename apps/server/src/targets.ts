import { createHash, randomUUID } from 'node:crypto';
import { lstat, realpath } from 'node:fs/promises';
import { dirname, isAbsolute, join, normalize, relative, resolve, sep } from 'node:path';
import { homedir } from 'node:os';
import { clientTargetInputSchema, clientTargetUpdateSchema, type ClientTarget, type Definitions } from '@buddymux/contracts';
import type { Repository } from '@buddymux/core/repository';
import { AppError } from '@buddymux/core/errors';
import { createToolEntries, inspectTargetConfig, commitTargetConfig } from '@buddymux/workbuddy-adapter';

const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const errorCode = (error: unknown) => (error as NodeJS.ErrnoException)?.code;
// Conservative on commonly case-insensitive desktop filesystems; never change the actual write path.
const pathIdentity = (path: string) => process.platform === 'darwin' || process.platform === 'win32' ? path.normalize('NFC').toLowerCase() : path;
function invalid(): never { throw new AppError('INVALID_INPUT', '工具接入输入格式无效'); }
interface Approval {
  targetId: string; revision: number; path: string; canonicalPath: string; projectionHash: string;
  baselineHash: string | null; clear: boolean; expires: number; empty: boolean; removed: string[];
}

// Resolve only the requested path and its ancestors, never enumerate user directories.
export async function canonicalTargetPath(input: string): Promise<string> {
  if (!isAbsolute(input) || /[\x00-\x1f\x7f]/.test(input) || !input.endsWith('.json')) throw new AppError('CONFIG_PATH_UNSAFE', '请填写绝对 JSON 配置文件路径');
  const path = normalize(input);
  try {
    const stat = await lstat(path);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink > 1) throw new AppError('CONFIG_PATH_UNSAFE', '配置位置必须是普通文件，不能是链接或目录');
    return await realpath(path);
  } catch (error) { if (errorCode(error) !== 'ENOENT') throw error; }
  let ancestor = dirname(path);
  const suffix = [path.slice(ancestor.length + (ancestor.endsWith(sep) ? 0 : 1))];
  while (true) {
    try { return join(await realpath(ancestor), ...suffix); }
    catch (error) {
      if (errorCode(error) !== 'ENOENT') throw new AppError('CONFIG_PATH_UNSAFE', '无法检查配置位置的目录');
      const parent = dirname(ancestor);
      if (parent === ancestor) throw new AppError('CONFIG_PATH_UNSAFE', '配置位置无效');
      suffix.unshift(ancestor.slice(parent.length + (parent.endsWith(sep) ? 0 : 1)));
      ancestor = parent;
    }
  }
}

export class TargetManager {
  private readonly approvals = new Map<string, Approval>();
  private readonly errors = new Map<string, string>();
  constructor(private readonly repo: Repository, private readonly token: string, private readonly mode: 'demo' | 'real', private readonly legacyPath: string, private readonly port: () => number, private readonly ensureGateway: () => Promise<void>) {
    repo.initializeLegacyTarget(legacyPath);
  }
  entries(target: ClientTarget, definitions: Definitions = this.repo.definitions()) {
    const routes = target.selection.mode === 'all' ? definitions.routes : definitions.routes.filter(route => target.selection.routeIds.includes(route.id));
    return createToolEntries(target.tool, { token: this.token, providers: definitions.providers, routes }, target.owner, `http://127.0.0.1:${this.port()}`);
  }
  models(target: ClientTarget, definitions: Definitions = this.repo.definitions()) {
    const ids = new Set(this.entries(target, definitions).map(entry => entry.id));
    return definitions.routes.filter(route => ids.has(route.alias)).map(route => ({ id: route.alias, providerId: route.providerId }));
  }
  state() {
    return this.repo.targets().map(target => ({ ...target, desiredModels: this.models(target), needsUpdate: !target.receipt || target.receipt.projectionHash !== digest(this.entries(target)), lastError: this.errors.get(target.id) ?? null, clientRefresh: 'unverified' as const }));
  }
  private target(id: string): ClientTarget {
    const target = this.repo.targets().find(item => item.id === id);
    if (!target) throw new AppError('NOT_FOUND', '工具接入目标不存在', 404);
    return target;
  }
  private selectionValid(selection: ClientTarget['selection']) {
    const known = new Set(this.repo.definitions().routes.map(route => route.id));
    if (selection.routeIds.some(id => !known.has(id))) throw new AppError('INVALID_SELECTION', '所选模型已变化，请重新选择', 409);
  }
  private async checkedPath(path: string, exceptId?: string) {
    const canonical = await canonicalTargetPath(path);
    if (this.mode === 'demo') {
      const root = await realpath(dirname(resolve(this.legacyPath)));
      const rel = relative(root, canonical);
      if (!rel || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) throw new AppError('DEMO_PATH_OVERRIDE', '演示模式只能使用本次隔离目录内的配置');
    }
    for (const other of this.repo.targets()) {
      if (other.id === exceptId) continue;
      // Stored paths remain reserved even if an unrelated client file later becomes invalid.
      let otherCanonical = resolve(other.path);
      if (otherCanonical !== canonical) {
        try { otherCanonical = await canonicalTargetPath(otherCanonical); }
        catch { /* An unsafe sibling target must not prevent this independent target from updating. */ }
      }
      if (pathIdentity(otherCanonical) === pathIdentity(canonical)) throw new AppError('TARGET_PATH_CONFLICT', '此配置文件已由另一个目标管理', 409);
    }
    return canonical;
  }
  async create(input: unknown) {
    const result = clientTargetInputSchema.safeParse(input);
    if (!result.success) invalid();
    const data = result.data;
    this.selectionValid(data.selection);
    const path = await this.checkedPath(data.path);
    this.repo.saveTarget({ ...data, path, id: randomUUID(), owner: this.repo.installationId(), revision: 1, receipt: null, legacySyncedVersion: null });
  }
  update(id: string, input: unknown) {
    const parsed = clientTargetUpdateSchema.safeParse(input);
    if (!parsed.success) invalid();
    const target = this.target(id);
    const { expectedRevision, ...fields } = parsed.data;
    if (expectedRevision !== undefined && expectedRevision !== target.revision) throw new AppError('TARGET_CHANGED', '接入设置已被修改，请重新读取后保存', 409);
    const next = { ...target, ...fields, revision: target.revision + 1 };
    this.selectionValid(next.selection);
    this.repo.saveTarget(next);
  }
  remove(id: string) { this.target(id); this.repo.deleteTarget(id); this.errors.delete(id); }
  presets() {
    const home = this.mode === 'demo' ? dirname(resolve(this.legacyPath)) : homedir();
    return { presets: [
      { tool: 'workbuddy' as const, name: 'WorkBuddy', path: this.mode === 'demo' ? this.legacyPath : join(process.env.WORKBUDDY_CONFIG_DIR || join(home, '.workbuddy'), 'models.json'), compatibility: '既有字段映射；客户端刷新未验证' },
      { tool: 'codebuddy-cn' as const, name: 'CodeBuddy 国内版', path: this.mode === 'demo' ? join(home, 'codebuddy-models.json') : join(home, '.codebuddy', 'models.json'), compatibility: '本机 CodeBuddy 国内版 4.12.4 已实机验证可用；不代表仅支持此版本' },
    ] };
  }
  async detect(input: unknown) {
    const tool = (input as { tool?: unknown } | null)?.tool;
    const preset = this.presets().presets.find(item => item.tool === tool);
    if (!preset) invalid();
    let exists = false;
    let format: 'valid' | 'missing' | 'invalid' | 'denied' = 'missing';
    try {
      await canonicalTargetPath(preset.path);
      // Reuse strict format validation without claiming or writing entries.
      const inspected = await inspectTargetConfig(preset.path, [], '__buddymux_readonly_probe__');
      exists = inspected.exists;
      format = exists ? 'valid' : 'missing';
    } catch (error) {
      const code = errorCode(error);
      if (code === 'ENOENT') format = 'missing';
      else if (code === 'EACCES' || code === 'EPERM' || code === 'CONFIG_PERMISSION_DENIED') format = 'denied';
      else format = 'invalid';
    }
    return { candidates: [{ path: preset.path, exists, format }] };
  }
  async preview(id: string, input: unknown) {
    const clear = (input as { clear?: unknown } | null)?.clear === true;
    const target = this.target(id);
    const canonicalPath = await this.checkedPath(resolve(target.path), id);
    const entries = clear ? [] : this.entries(target);
    const diff = await inspectTargetConfig(canonicalPath, entries, target.owner, target.receipt?.models.map(model => model.id) ?? []);
    if (clear && !target.receipt && diff.removed.length === 0) throw new AppError('NO_MANAGED_ENTRIES', '没有可证明归属的历史条目；可选择仅停止管理', 409);
    for (const [key, approval] of this.approvals) if (approval.expires < Date.now()) this.approvals.delete(key);
    if (this.approvals.size >= 64) this.approvals.delete(this.approvals.keys().next().value!);
    const approvalId = randomUUID();
    this.approvals.set(approvalId, { targetId: id, revision: target.revision, path: target.path, canonicalPath, projectionHash: digest(entries), baselineHash: diff.baselineHash, clear, expires: Date.now() + 300_000, empty: entries.length === 0, removed: diff.removed });
    this.errors.delete(id);
    return { approvalId, targetId: id, path: target.path, added: diff.added, removed: diff.removed, updated: diff.updated, unchanged: diff.unchanged, changed: diff.changed, exists: diff.exists, empty: entries.length === 0, clear };
  }
  async commit(id: string, input: unknown) {
    const value = input as { approvalId?: unknown; confirmEmpty?: unknown } | null;
    const key = typeof value?.approvalId === 'string' ? value.approvalId : '';
    const approval = this.approvals.get(key);
    this.approvals.delete(key);
    try {
      const target = this.target(id);
      if (!approval || approval.targetId !== id || approval.revision !== target.revision || approval.path !== target.path || approval.expires < Date.now()) throw new AppError('PREVIEW_EXPIRED', '预览已失效，请重新预览后确认', 409);
      const canonical = await this.checkedPath(resolve(target.path), id);
      const entries = approval.clear ? [] : this.entries(target);
      if (canonical !== approval.canonicalPath || digest(entries) !== approval.projectionHash) throw new AppError('PREVIEW_EXPIRED', '目标或模型已变化，请重新预览', 409);
      if (approval.empty && approval.removed.length > 0 && value?.confirmEmpty !== true) throw new AppError('EMPTY_CONFIRMATION_REQUIRED', '请明确确认移除本工具的全部模型条目', 409);
      if (!approval.clear) await this.ensureGateway();
      // Gateway IPC can wait; revalidate the physical destination after that await, before any file writes.
      if (await this.checkedPath(resolve(target.path), id) !== approval.canonicalPath) throw new AppError('PREVIEW_EXPIRED', '配置目录已变化，请重新预览', 409);
      const result = await commitTargetConfig(canonical, entries, target.owner, approval.baselineHash);
      try {
        if (approval.clear) this.repo.deleteTarget(id);
        else {
          this.repo.saveTarget({ ...target, receipt: { projectionHash: digest(entries), models: this.models(target), writtenAt: new Date().toISOString(), backupPath: result.backupPath } });
          if (id === 'workbuddy-default') this.repo.markSynced(this.repo.versions().saved);
        }
      } catch { throw new AppError('RECEIPT_SAVE_FAILED', '文件写入已完成，但记录保存失败；请重新检查文件，不要直接重复覆盖', 500); }
      this.errors.delete(id);
    } catch (error) {
      const safe = error instanceof AppError ? error : new AppError('TARGET_UPDATE_FAILED', '工具配置更新未获确认，请重新预览', 503);
      this.errors.set(id, safe.message);
      throw safe;
    }
  }
}
