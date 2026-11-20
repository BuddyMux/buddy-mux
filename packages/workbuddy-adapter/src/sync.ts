import { createHash, randomUUID } from 'node:crypto';
import { open, readFile, rename, unlink } from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import { AppError } from '@buddymux/core/errors';
import { projectConfig } from './index.ts';

function code(error: unknown): string | undefined { return (error as NodeJS.ErrnoException)?.code; }
async function readOptional(path: string): Promise<Buffer | null> {
  try { return await readFile(path); }
  catch (error) { if (code(error) === 'ENOENT') return null; throw error; }
}
function digest(value: Buffer | null): string | null {
  return value === null ? null : createHash('sha256').update(value).digest('hex');
}
async function writeExclusive(path: string, data: string | Buffer): Promise<void> {
  const handle = await open(path, 'wx', 0o600);
  try { await handle.writeFile(data); await handle.sync(); }
  catch (error) {
    await handle.close();
    await unlink(path).catch(() => {});
    throw error;
  }
  await handle.close();
}

export async function syncConfig(path: string, entries: Record<string, unknown>[], owner: string): Promise<{ backupPath: string | null; count: number }> {
  const lockPath = `${path}.lock`;
  let lock: FileHandle;
  try { lock = await open(lockPath, 'wx', 0o600); }
  catch (error) {
    if (code(error) === 'EEXIST') throw new AppError('CONFIG_LOCKED', 'WorkBuddy 配置已被锁定，请稍后重试', 409);
    throw new AppError('CONFIG_IO_ERROR', '无法锁定 WorkBuddy 配置', 500);
  }
  const temporaryPath = `${path}.${randomUUID()}.tmp`;
  let temporaryCreated = false;
  try {
    const original = await readOptional(path);
    let input: unknown = { models: [] };
    if (original !== null) {
      try {
        const text = original.toString('utf8').replace(/^\uFEFF/, '').trim();
        input = text ? JSON.parse(text) : { models: [] };
      }
      catch { throw new AppError('INVALID_CONFIG', 'WorkBuddy 配置不是有效 JSON'); }
    }
    const projected = projectConfig(input, entries, owner);
    const backupPath = original === null ? null : `${path}.backup-${Date.now()}-${randomUUID()}`;
    if (backupPath !== null) await writeExclusive(backupPath, original!);
    await writeExclusive(temporaryPath, `${JSON.stringify(projected, null, 2)}\n`);
    temporaryCreated = true;
    if (digest(await readOptional(path)) !== digest(original)) throw new AppError('CONFIG_CHANGED', 'WorkBuddy 配置已被外部修改，请重新同步', 409);
    await rename(temporaryPath, path);
    temporaryCreated = false;
    return { backupPath, count: entries.length };
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError('CONFIG_IO_ERROR', 'WorkBuddy 配置同步失败', 500);
  } finally {
    if (temporaryCreated) await unlink(temporaryPath).catch(() => {});
    await lock.close();
    await unlink(lockPath);
  }
}
