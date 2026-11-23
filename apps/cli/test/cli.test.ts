import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
import { createServer, type AddressInfo } from 'node:net';
const loaded = await import('../src/index.ts').catch(() => ({})) as any;

test('CLI 日常启动默认允许用户 Provider，生产参数不切换运行模式', () => {
  assert.deepEqual(loaded.parseStartOptions({}), { mode: 'real', port: 12321, gatewayPort: 12322, production: false, autoStartGateway: true });
  assert.equal(loaded.parseStartOptions({ gateway: false }).autoStartGateway, false);
  assert.equal(loaded.parseStartOptions({ production: true }).mode, 'real');
  assert.equal(loaded.parseStartOptions({ real: true }).mode, 'real');
  assert.equal(loaded.parseStartOptions({ workbuddyPath: '/explicit/models.json' }).workbuddyPath, '/explicit/models.json');
});

test('CLI 仅显式开启隔离演示，演示不可设置真实同步目标或与真实模式混用', () => {
  assert.deepEqual(loaded.parseStartOptions({ demo: true, production: true }), { mode: 'demo', port: 12321, gatewayPort: 12322, production: true, autoStartGateway: true });
  assert.throws(() => loaded.parseStartOptions({ demo: true, workbuddyPath: '/real/models.json' }));
  assert.throws(() => loaded.parseStartOptions({ demo: true, real: true }));
});

test('CLI 端口必须是合法且不同的整数', () => {
  for (const options of [{ port: '0' }, { port: '12321.5' }, { port: '65536' }, { port: '12322' }, { gatewayPort: '12321' }]) {
    assert.throws(() => loaded.parseStartOptions(options));
  }
});

test('CLI 识别显式演示，冲突参数在启动前退出', async () => {
  const child = spawn(process.execPath, [...process.execArgv, fileURLToPath(new URL('../src/index.ts', import.meta.url)), 'start', '--demo', '--real', '--port', '0'], { stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  child.stdout.on('data', value => { output += value; }); child.stderr.on('data', value => { output += value; });
  const code = await new Promise(resolve => child.once('close', resolve));
  assert.equal(code, 1);
  assert.match(output, /--demo.*--real.*不能同时/);
});

test('CLI 端口错误给出具体中文指导而不泄露输入', async () => {
  const child = spawn(process.execPath, [...process.execArgv, fileURLToPath(new URL('../src/index.ts', import.meta.url)), 'start', '--port', 'invalid-private-value'], { stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  child.stdout.on('data', value => { output += value; }); child.stderr.on('data', value => { output += value; });
  const code = await new Promise(resolve => child.once('exit', resolve));
  assert.equal(code, 1);
  assert.match(output, /端口必须是/);
  assert.ok(!output.includes('invalid-private-value'));
});

test('CLI 对旧格式数据库给出明确启动指导', () => {
  const message = loaded.startupErrorMessage({ code: 'UNSUPPORTED_DATABASE_FORMAT' });
  assert.match(message, /state\.db.*旧格式/);
  assert.match(message, /无法自动迁移/);
  assert.match(message, /原文件已保留/);
  assert.ok(!message.includes('请检查端口'));
  assert.match(loaded.startupErrorMessage(new Error('other')), /BuddyMux 启动失败/);
});

test('真实路径按操作系统解析，不读取配置或凭据', () => {
  assert.equal(typeof loaded.resolveRealPaths, 'function');
  const mac = loaded.resolveRealPaths('darwin', '/home/example', {});
  assert.equal(mac.dataDir, '/home/example/Library/Application Support/BuddyMux');
  assert.equal(mac.workbuddyPath, '/home/example/.workbuddy/models.json');
  assert.equal(loaded.resolveRealPaths('linux', '/home/example', { XDG_DATA_HOME: '/data', WORKBUDDY_CONFIG_DIR: '/config' }).dataDir, '/data/BuddyMux');
  assert.equal(loaded.resolveRealPaths('linux', '/home/example', { WORKBUDDY_CONFIG_DIR: '/config' }).workbuddyPath, '/config/models.json');
  assert.equal(loaded.resolveRealPaths('win32', '/home/example', { APPDATA: '/roaming' }).dataDir, join('/roaming', 'BuddyMux'));
});

async function reservePort() {
  const server = createServer();
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return { port: (server.address() as AddressInfo).port, close: () => new Promise<void>(resolve => server.close(() => resolve())) };
}

for (const mode of ['default', 'disabled', 'occupied'] as const) {
  test(`隔离 CLI 启动与退出：${mode}`, { timeout: 15000 }, async t => {
    const management = await reservePort();
    const gateway = await reservePort();
    await management.close();
    if (mode === 'occupied') t.after(gateway.close);
    else await gateway.close();
    const grouped = process.platform !== 'win32';
    const child = spawn(process.execPath, ['--import', 'tsx', 'apps/cli/src/index.ts', 'start', '--demo', '--port', String(management.port), '--gateway-port', String(gateway.port), ...(mode === 'disabled' ? ['--no-gateway'] : [])], {
      cwd: fileURLToPath(new URL('../../../', import.meta.url)), detached: grouped, stdio: ['ignore', 'pipe', 'pipe'],
    });
    const closed = once(child, 'close');
    t.after(async () => {
      if (child.exitCode === null && child.signalCode === null && child.pid) {
        if (grouped) process.kill(-child.pid, 'SIGKILL');
        else child.kill('SIGKILL');
        await closed;
      }
    });
    let stdout = '', stderr = '';
    child.stderr.on('data', data => { stderr += data; });
    await new Promise<void>((resolve, reject) => {
      child.stdout.on('data', data => {
        stdout += data;
        if (stdout.includes('一次性登录入口')) resolve();
      });
      child.once('error', reject);
      child.once('close', () => reject(new Error('CLI 在管理页就绪前退出')));
    });
    const managementUrl = `http://127.0.0.1:${management.port}`;
    const health = `http://127.0.0.1:${gateway.port}/health`;
    const page = await fetch(managementUrl);
    assert.equal(page.status, 200);
    await page.text();
    if (mode === 'default') {
      assert.ok(stdout.includes('网关已启动'));
      const response = await fetch(health);
      assert.deepEqual(await response.json(), { status: 'ok' });
    } else if (mode === 'disabled') {
      assert.ok(stdout.includes('仅启动管理页'));
      await assert.rejects(fetch(health));
    } else {
      assert.ok(stdout.includes('网关未能自动启动') && stdout.includes('管理页仍可用'));
    }
    if (grouped) {
      // 模拟终端 Ctrl+C 同时送达 CLI 和网关；不要向测试运行器所在的组发信号。
      process.kill(-child.pid!, 'SIGINT');
      const [code, signal] = await closed;
      assert.equal(signal, null);
      assert.equal(code, 0, stderr);
      assert.doesNotMatch(stderr, /资源清理失败/);
      await assert.rejects(fetch(managementUrl));
      if (mode !== 'occupied') await assert.rejects(fetch(health));
    }
  });
}
