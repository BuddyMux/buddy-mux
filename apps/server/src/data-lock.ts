import { closeSync, openSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { AppError } from '@buddymux/core/errors';

export function lockRealData(dataDir: string): () => void {
  // Use a separate file so a lifetime transaction does not block writes to state.db.
  // SQLite releases the OS lock on process exit; do not unlink the sidecar.
  const path = join(dataDir, 'instance-lock.db');
  let database: DatabaseSync | undefined;
  try {
    try { closeSync(openSync(path, 'wx', 0o600)); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
    database = new DatabaseSync(path);
    database.exec('PRAGMA busy_timeout=0; BEGIN IMMEDIATE');
    const lock = database;
    return () => lock.close();
  } catch (error) {
    database?.close();
    const sqliteCode = (error as { errcode?: number })?.errcode;
    // SQLITE_BUSY can carry an extended result code; its low byte is 5.
    if (sqliteCode !== undefined && (sqliteCode & 0xff) === 5) {
      throw new AppError('DATA_DIR_IN_USE', '真实数据目录已有 BuddyMux 实例在使用；并行开发请运行 pnpm dev', 409);
    }
    throw new AppError('DATA_DIR_LOCK_FAILED', '无法锁定真实数据目录，请检查目录权限', 503);
  }
}
