import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { resolveRealPaths } from '../src/index.ts';

const run = promisify(execFile);
const entry = fileURLToPath(new URL('../src/index.ts', import.meta.url));

for (const args of [[], ['start', '--demo', '--real', '--port', 'invalid-private-value'], ['start', '--no-gateway'], ['service', 'install']]) {
  test(`旧 CLI 不再启动管理服务：${args.join(' ') || '无参数'}`, async () => {
    await assert.rejects(run(process.execPath, [...process.execArgv, entry, ...args], { timeout: 5_000 }), (error: Error & { code?: number; stdout?: string; stderr?: string }) => {
      assert.equal(error.code, 1);
      assert.equal(error.stdout, '');
      assert.match(error.stderr ?? '', /旧 Node 管理服务已停用.*pnpm dev（隔离开发）.*pnpm start（使用正式数据）/);
      assert.doesNotMatch(error.stderr ?? '', /一次性登录入口|网关已启动|invalid-private-value/);
      return true;
    });
  });
}

test('doctor 只报告环境和路径，帮助不列出已停用的命令', async () => {
  const { stdout } = await run(process.execPath, [...process.execArgv, entry, 'doctor'], { timeout: 5_000 });
  assert.match(stdout, /doctor 未读取配置或凭据/);
  const help = await run(process.execPath, [...process.execArgv, entry, '--help'], { timeout: 5_000 });
  assert.match(help.stdout, /doctor/);
  assert.doesNotMatch(help.stdout, /^\s+(?:start|service)\s/m);
});

test('建议路径按操作系统解析，不读取配置或凭据', () => {
  const mac = resolveRealPaths('darwin', '/home/example', {});
  assert.equal(mac.dataDir, '/home/example/Library/Application Support/BuddyMux');
  assert.equal(mac.workbuddyPath, '/home/example/.workbuddy/models.json');
  assert.equal(resolveRealPaths('linux', '/home/example', { XDG_DATA_HOME: '/data', WORKBUDDY_CONFIG_DIR: '/config' }).dataDir, '/data/BuddyMux');
  assert.equal(resolveRealPaths('linux', '/home/example', { WORKBUDDY_CONFIG_DIR: '/config' }).workbuddyPath, '/config/models.json');
  assert.equal(resolveRealPaths('win32', '/home/example', { APPDATA: '/roaming' }).dataDir, join('/roaming', 'BuddyMux'));
});
