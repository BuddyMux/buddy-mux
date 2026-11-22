import { createHash, randomUUID } from 'node:crypto';
import { lstat, open, readFile, rename, unlink } from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import { dirname } from 'node:path';
import { AppError } from '@buddymux/core/errors';
import { assertModelOwnership, projectConfig } from './index.ts';

export type TargetPreview = {
  baselineHash: string | null;
  outputHash: string;
  exists: boolean;
  added: string[];
  removed: string[];
  updated: string[];
  unchanged: string[];
  changed: boolean;
};

function code(error: unknown): string | undefined {
  return (error as NodeJS.ErrnoException)?.code;
}

function digest(value: Buffer | string | null): string | null {
  return value === null ? null : createHash('sha256').update(value).digest('hex');
}

async function readOptional(path: string): Promise<Buffer | null> {
  try { return await readFile(path); }
  catch (error) {
    if (code(error) === 'ENOENT') return null;
    throw error;
  }
}

function parseConfig(original: Buffer | null): unknown {
  if (original === null) return { models: [] };
  const text = original.toString('utf8').replace(/^\uFEFF/, '').trim();
  if (!text) return { models: [] };
  try { return JSON.parse(text); }
  catch { throw new AppError('INVALID_CONFIG', 'WorkBuddy 配置不是有效 JSON'); }
}

function jsonText(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(Object.entries(value).sort(([left], [right]) => left.localeCompare(right)).map(([key, item]) => [key, canonical(item)]));
}

function deepEqual(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left) && Array.isArray(right) && left.length === right.length && left.every((item, index) => deepEqual(item, right[index]));
  }
  if (typeof left !== 'object' || left === null || typeof right !== 'object' || right === null) return false;
  const leftObject = left as Record<string, unknown>;
  const rightObject = right as Record<string, unknown>;
  const leftKeys = Object.keys(leftObject).sort();
  const rightKeys = Object.keys(rightObject).sort();
  return leftKeys.length === rightKeys.length && leftKeys.every((key, index) => key === rightKeys[index] && deepEqual(leftObject[key], rightObject[key]));
}

function inspectBuffer(original: Buffer | null, entries: Record<string, unknown>[], owner: string): { result: TargetPreview; output: string } {
  const projected = projectConfig(parseConfig(original), entries, owner);
  const originalModels = parseConfig(original);
  const sourceModels = Array.isArray(originalModels) ? originalModels : ((originalModels as Record<string, unknown>).models ?? []) as Record<string, unknown>[];
  const ownBefore = new Map<string, Record<string, unknown>>();
  for (const model of sourceModels) {
    if (model && model.buddyMuxOwner === owner && typeof model.id === 'string') ownBefore.set(model.id, model);
  }
  const additions: string[] = [];
  const updates: string[] = [];
  const unchanged: string[] = [];
  for (const entry of entries) {
    const id = entry.id as string;
    const prior = ownBefore.get(id);
    if (!prior) additions.push(id);
    else {
      const unknown = Object.fromEntries(Object.entries(prior).filter(([key]) => !managedKeys.has(key)));
      const projectedOwn = { ...unknown, ...entry, buddyMuxOwner: owner };
      (deepEqual(projectedOwn, prior) ? unchanged : updates).push(id);
    }
  }
  const wantedIds = new Set(entries.map(entry => entry.id));
  const removed = [...ownBefore.keys()].filter(id => !wantedIds.has(id));
  const output = jsonText(projected);
  const canonicalOutput = JSON.stringify(canonical(projected));
  const result: TargetPreview = {
    baselineHash: digest(original),
    outputHash: digest(canonicalOutput)!,
    exists: original !== null,
    added: additions,
    removed,
    updated: updates,
    unchanged,
    changed: JSON.stringify(canonical(projected)) !== JSON.stringify(canonical(originalModels)),
  };
  return { result, output };
}

const managedKeys = new Set([
  'id', 'name', 'vendor', 'url', 'apiKey', 'api', 'buddyMuxOwner', 'maxInputTokens', 'maxOutputTokens',
  'supportsToolCall', 'supportsImages', 'supportsReasoning', 'reasoning', 'thinkingLevelMap', 'buddyMuxCapabilities',
  'contextWindow', 'inputModalities', 'outputModalities', 'tools', 'reasoningEfforts', 'canDisableReasoning',
]);

export async function inspectTargetConfig(path: string, entries: Record<string, unknown>[], owner: string, previousIds: string[] = []): Promise<TargetPreview> {
  try {
    const original = await readOptional(path);
    if (previousIds.length) {
      const input = parseConfig(original);
      const models = Array.isArray(input) ? input : input && typeof input === 'object' ? (input as Record<string, unknown>).models : undefined;
      if (Array.isArray(models)) assertModelOwnership(models.filter(model => model && typeof model === 'object' && !Array.isArray(model)), new Set(previousIds), owner, 'managed_history');
    }
    return inspectBuffer(original, entries, owner).result;
  }
  catch (error) {
    if (error instanceof AppError) throw error;
    if (code(error) === 'EACCES' || code(error) === 'EPERM') throw new AppError('CONFIG_PERMISSION_DENIED', '没有读取目标配置的权限', 403);
    throw new AppError('CONFIG_IO_ERROR', '无法读取目标配置', 500);
  }
}

async function writeExclusive(path: string, data: string | Buffer): Promise<void> {
  const handle = await open(path, 'wx', 0o600);
  try { await handle.writeFile(data); await handle.sync(); }
  catch (error) {
    await handle.close().catch(() => {});
    await unlink(path).catch(() => {});
    throw error;
  }
  await handle.close();
}

async function assertSafeTarget(path: string): Promise<void> {
  try {
    const info = await lstat(path);
    if (info.isSymbolicLink() || !info.isFile() || info.nlink > 1) throw new AppError('CONFIG_PATH_UNSAFE', '目标配置路径必须是无别名的普通文件', 400);
  } catch (error) {
    if (error instanceof AppError) throw error;
    if (code(error) !== 'ENOENT') throw error;
  }
}

export async function commitTargetConfig(path: string, entries: Record<string, unknown>[], owner: string, baselineHash: string | null): Promise<{ backupPath: string | null; count: number }> {
  const lockPath = `${path}.lock`;
  let lock: FileHandle;
  try { lock = await open(lockPath, 'wx', 0o600); }
  catch (error) {
    if (code(error) === 'EEXIST') throw new AppError('CONFIG_LOCKED', '目标配置已被锁定，请稍后重试', 409);
    if (code(error) === 'ENOENT') {
      try { await lstat(dirname(path)); }
      catch (directoryError) {
        if (code(directoryError) === 'ENOENT') throw new AppError('CONFIG_DIRECTORY_MISSING', '目标配置目录不存在', 400);
      }
    }
    throw new AppError('CONFIG_IO_ERROR', '无法锁定目标配置', 500);
  }
  let temporaryPath: string | null = null;
  let backupPath: string | null = null;
  try {
    await assertSafeTarget(path);
    const original = await readOptional(path);
    if (original === null && entries.length === 0) throw new AppError('EMPTY_PROJECTION', '空投影不能创建目标配置', 400);
    if (digest(original) !== baselineHash) throw new AppError('CONFIG_CHANGED', '目标配置已被外部修改，请重新预览', 409);
    const { result, output } = inspectBuffer(original, entries, owner);
    if (!result.changed) return { backupPath: null, count: entries.length };
    backupPath = original === null ? null : `${path}.backup-${Date.now()}-${randomUUID()}`;
    if (backupPath !== null) await writeExclusive(backupPath, original!);
    temporaryPath = `${path}.${randomUUID()}.tmp`;
    await writeExclusive(temporaryPath, output);
    if (digest(await readOptional(path)) !== digest(original)) throw new AppError('CONFIG_CHANGED', '目标配置已被外部修改，请重新预览', 409);
    await assertSafeTarget(path);
    await rename(temporaryPath, path);
    temporaryPath = null;
    return { backupPath, count: entries.length };
  } catch (error) {
    throw error instanceof AppError ? error : new AppError('CONFIG_IO_ERROR', '目标配置提交失败', 500);
  } finally {
    if (temporaryPath !== null) await unlink(temporaryPath).catch(() => {});
    await lock.close().catch(() => {});
    await unlink(lockPath).catch(() => {});
  }
}
