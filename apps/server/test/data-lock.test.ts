import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { lockRealData } from '../src/data-lock.ts';

async function fixture(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'buddymux-data-lock-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test('真实目录锁拒绝第二个持有者，关闭后可重新申请', async t => {
  const dir = await fixture(t);
  const release = lockRealData(dir);
  try { assert.throws(() => lockRealData(dir), { code: 'DATA_DIR_IN_USE' }); }
  finally { release(); }
  lockRealData(dir)();
});

test('目录锁跨进程生效，持有进程被终止后不需删除文件即可接管', { timeout: 10000 }, async t => {
  const dir = await fixture(t);
  const moduleUrl = new URL('../src/data-lock.ts', import.meta.url).href;
  const child = spawn(process.execPath, [...process.execArgv, '--input-type=module', '-e', `
    import { lockRealData } from ${JSON.stringify(moduleUrl)};
    lockRealData(process.argv[1]);
    process.stdout.write('locked');
    process.stdin.resume();
  `, dir], { stdio: ['pipe', 'pipe', 'ignore'] });
  const closed = once(child, 'close');
  try {
    await Promise.race([
      once(child.stdout, 'data'),
      closed.then(() => { throw new Error('锁测试子进程未就绪'); }),
    ]);
    assert.throws(() => lockRealData(dir), { code: 'DATA_DIR_IN_USE' });
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    await closed;
  }
  lockRealData(dir)();
});
