import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { access, copyFile, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { developmentEnvironment } from '../../desktop/scripts/dev.mjs'; // 生成隔离开发环境

test('三平台按正式用户目录拒绝开发覆盖，路径规则独立于运行测试的系统', () => {
  for (const platform of ['darwin', 'linux']) { // 模拟的 Unix 平台
    const options = { platform, workspaceRoot: '/repo', environment: { HOME: '/users/test', USERPROFILE: '/wrong', XDG_DATA_HOME: '/other' } }; // 虚构用户环境
    const dataDir = platform === 'darwin' ? '/users/test/Library/Application Support/BuddyMux' : '/users/test/.local/share/BuddyMux'; // 正式数据位置
    assert.throws(() => developmentEnvironment({ ...options, fileEnvironment: { BUDDYMUX_DATA_DIR: dataDir } }), /拒绝使用正式版数据目录/);
    assert.throws(() => developmentEnvironment({ ...options, fileEnvironment: { WORKBUDDY_CONFIG_DIR: '/users/test/.workbuddy' } }), /拒绝使用正式版 WorkBuddy/);
    assert.equal(developmentEnvironment(options).workbuddyModelsPath, '/repo/.data/tauri-dev/workbuddy/models.json');
  }
  const windows = { platform: 'win32', workspaceRoot: 'D:/repo', environment: { USERPROFILE: 'C:/Users/Test', LOCALAPPDATA: 'E:/Local', HOME: 'D:/wrong' } }; // Windows 分盘夹具
  assert.equal(developmentEnvironment(windows).workbuddyModelsPath, String.raw`D:\repo\.data\tauri-dev\workbuddy\models.json`);
  assert.throws(() => developmentEnvironment({ ...windows, fileEnvironment: { BUDDYMUX_DATA_DIR: 'e:/LOCAL/other/../buddymux/' } }), /拒绝使用正式版数据目录/);
  assert.throws(() => developmentEnvironment({ ...windows, fileEnvironment: { WORKBUDDY_CONFIG_DIR: 'c:/USERS/test/.WORKBUDDY/' } }), /拒绝使用正式版 WorkBuddy/);
  assert.throws(() => developmentEnvironment({ ...windows, environment: { HOMEDRIVE: 'C:', HOMEPATH: '/Users/Test', LOCALAPPDATA: 'E:/Local' }, fileEnvironment: { WORKBUDDY_CONFIG_DIR: 'C:/Users/Test/.workbuddy' } }), /拒绝使用正式版 WorkBuddy/);
  assert.throws(() => developmentEnvironment({ ...windows, fileEnvironment: { BUDDYMUX_GATEWAY_PORT: '012322' } }), /拒绝使用正式版网关端口/);
  assert.throws(() => developmentEnvironment({ ...windows, fileEnvironment: { BUDDYMUX_GATEWAY_PORT: 'invalid' } }), /端口无效/);
});

// createFixture（创建桌面命令夹具）只使用假 CLI，不运行编译器、不复制或链接真实依赖。
async function createFixture(t: TestContext) {
  const fixture = await realpath(await mkdtemp(join(tmpdir(), 'buddymux-commands-test-'))); // 临时验收根目录
  t.after(() => rm(fixture, { recursive: true, force: true }));
  const source = join(fixture, 'source'); // 隔离工程根目录
  const scripts = join(source, 'scripts'); // 构建脚本目录
  const desktop = join(source, 'apps/desktop'); // 隔离桌面包目录
  const mock = join(desktop, 'node_modules/@tauri-apps/cli'); // 假 CLI 目录
  await mkdir(scripts, { recursive: true });
  await mkdir(join(desktop, 'scripts'), { recursive: true });
  await mkdir(mock, { recursive: true });
  await copyFile(new URL('../../../scripts/build-app.mjs', import.meta.url), join(scripts, 'build-app.mjs'));
  await copyFile(new URL('../../../scripts/version.mjs', import.meta.url), join(scripts, 'version.mjs'));
  await mkdir(join(source, 'packages'), { recursive: true });
  await mkdir(join(desktop, 'src-tauri'), { recursive: true });
  await writeFile(join(source, 'package.json'), JSON.stringify({ version: '0.2.0' }));
  await writeFile(join(source, 'pnpm-workspace.yaml'), "packages:\n  - 'apps/*'\n  - 'packages/*'\n");
  await writeFile(join(desktop, 'package.json'), JSON.stringify({ version: '0.2.0' }));
  await writeFile(join(desktop, 'src-tauri/tauri.conf.json'), JSON.stringify({ version: '0.2.0' }));
  await writeFile(join(desktop, 'src-tauri/Cargo.toml'), '[package]\nname = "buddymux"\nversion = "0.2.0"\n');
  await writeFile(join(desktop, 'src-tauri/Cargo.lock'), 'version = 3\n\n[[package]]\nname = "buddymux"\nversion = "0.2.0"\n');
  await copyFile(new URL('../../desktop/scripts/dev.mjs', import.meta.url), join(desktop, 'scripts/dev.mjs'));
  await writeFile(join(mock, 'tauri.js'), `
    process.stdout.write(JSON.stringify({
      cwd: process.cwd(), args: process.argv.slice(2),
      dataDir: process.env.BUDDYMUX_DATA_DIR,
      workbuddyDir: process.env.WORKBUDDY_CONFIG_DIR,
      port: process.env.BUDDYMUX_GATEWAY_PORT,
      marker: process.env.FIXTURE_MARKER,
    }));
    process.exitCode = Number(process.env.FIXTURE_EXIT_CODE || 0);
  `);
  return { fixture, source, scripts, desktop, mock };
}

test('根入口只保留隔离开发、非隔离启动与统一构建，子包使用同一构建脚本', async () => {
  const root = JSON.parse(await readFile(new URL('../../../package.json', import.meta.url), 'utf8')); // 根命令清单
  const desktop = JSON.parse(await readFile(new URL('../../desktop/package.json', import.meta.url), 'utf8')); // 桌面命令清单
  assert.deepEqual(root.scripts, {
    start: 'cd apps/desktop && node node_modules/@tauri-apps/cli/tauri.js dev',
    dev: 'node apps/desktop/scripts/dev.mjs',
    doctor: 'tsx apps/cli/src/index.ts doctor',
    build: 'node scripts/build-app.mjs',
    test: 'node scripts/test.mjs',
    'version:set': 'node scripts/version.mjs set',
    'version:check': 'node scripts/version.mjs check',
    'release:check': 'node scripts/release-check.mjs',
    'release:manifest': 'node scripts/release-manifest.mjs',
  });
  assert.equal(desktop.scripts.dev, 'node scripts/dev.mjs');
  assert.equal(desktop.scripts.build, 'node ../../scripts/build-app.mjs');
  await assert.rejects(access(new URL('../../../scripts/release-local.mjs', import.meta.url)), { code: 'ENOENT' });
});

test('统一构建默认锁定 Cargo 依赖，保留离线参数、目录和失败状态', async t => {
  const { fixture, scripts, desktop, mock } = await createFixture(t); // 隔离构建验收目录
  const cases = [ // 构建参数与预期 CLI 参数
    { input: [], expected: ['build', '--ci', '--', '--locked'] },
    { input: ['--debug', '--no-bundle'], expected: ['build', '--ci', '--debug', '--no-bundle', '--', '--locked'] },
    { input: ['--debug', '--no-bundle', '--', '--offline'], expected: ['build', '--ci', '--debug', '--no-bundle', '--', '--offline', '--locked'] },
    { input: ['--', '--offline', '--locked'], expected: ['build', '--ci', '--', '--offline', '--locked'] },
    { input: ['--'], expected: ['build', '--ci', '--', '--locked'] },
  ];
  // run（执行构建替身）只调用夹具中的 Node 假 CLI。
  const run = (args: string[], code = 0) => spawnSync(process.execPath, [join(scripts, 'build-app.mjs'), ...args], {
    cwd: fixture, encoding: 'utf8', env: { ...process.env, FIXTURE_EXIT_CODE: String(code) },
  });
  for (const entry of cases) { // 当前构建参数用例
    const result = run(entry.input); // 假 CLI 执行回执
    assert.equal(result.status, 0, result.stderr);
    const invocation = JSON.parse(result.stdout); // 构建调用记录
    assert.equal(invocation.cwd, await realpath(desktop));
    assert.deepEqual(invocation.args, entry.expected);
  }
  assert.equal(run([], 7).status, 7);
  const manifest = join(desktop, 'package.json'); // 版本漂移时不得进入假 CLI，更不能修复清单
  await writeFile(manifest, '{"version":"9.0.0"}');
  const drift = run([]); // 构建只读版本门禁回执
  assert.equal(drift.status, 1);
  assert.equal(drift.stdout, '');
  assert.match(drift.stderr, /产品版本不一致/);
  assert.equal(await readFile(manifest, 'utf8'), '{"version":"9.0.0"}');
  await writeFile(manifest, '{"version":"0.2.0"}');
  await rm(join(mock, 'tauri.js'));
  assert.equal(run([]).status, 1);
});

test('根 dev 委托隔离脚本，不继承正式数据定位，保留开发参数与退出状态', async t => {
  const { fixture, source, desktop } = await createFixture(t); // 隔离开发验收目录
  const root = JSON.parse(await readFile(new URL('../../../package.json', import.meta.url), 'utf8')); // 根命令清单
  const entry = root.scripts.dev.replace(/^node /, ''); // 根开发脚本相对路径
  const home = join(fixture, 'home'); // 假用户目录
  const env = { // 故意提供正式定位，验证开发脚本强制隔离
    ...process.env, HOME: home,
    BUDDYMUX_DATA_DIR: join(home, 'Library/Application Support/BuddyMux'),
    WORKBUDDY_CONFIG_DIR: join(home, '.workbuddy'),
    BUDDYMUX_GATEWAY_PORT: '12322', FIXTURE_MARKER: 'inherited', FIXTURE_EXIT_CODE: '0',
  };
  // run（执行根开发入口替身）不调用真实应用。
  const run = (args: string[], code = 0) => spawnSync(process.execPath, [join(source, entry), ...args], {
    cwd: fixture, encoding: 'utf8', env: { ...env, FIXTURE_EXIT_CODE: String(code) },
  });
  const result = run(['--', '--offline']); // 开发入口执行回执
  assert.equal(result.status, 0, result.stderr);
  const invocation = JSON.parse(result.stdout); // 开发调用记录
  assert.equal(invocation.cwd, await realpath(desktop));
  assert.deepEqual(invocation.args.slice(0, 2), ['dev', '--config']);
  assert.deepEqual(JSON.parse(invocation.args[2]), {
    identifier: 'com.buddymux.desktop.dev',
    app: { windows: [{ label: 'main', title: 'BuddyMux（开发隔离）' }] },
  });
  assert.deepEqual(invocation.args.slice(3), ['--', '--offline']);
  assert.equal(invocation.dataDir, join(source, '.data/tauri-dev'));
  assert.equal(invocation.workbuddyDir, join(source, '.data/tauri-dev/workbuddy'));
  assert.equal(invocation.port, '12323');
  assert.equal(invocation.marker, 'inherited');
  assert.equal(run([], 9).status, 9);

  await writeFile(join(desktop, '.env'), 'FIXTURE_MARKER=base\nBUDDYMUX_GATEWAY_PORT=12324\n');
  await writeFile(join(desktop, '.env.dev'), 'BUDDYMUX_GATEWAY_PORT=12325\n');
  await writeFile(join(desktop, '.env.local'), 'BUDDYMUX_DATA_DIR=.data/custom-dev\nWORKBUDDY_CONFIG_DIR=.data/custom-workbuddy\nBUDDYMUX_GATEWAY_PORT=12326\n');
  const configured = run([]); // 开发环境文件覆盖回执
  assert.equal(configured.status, 0, configured.stderr);
  const configuredInvocation = JSON.parse(configured.stdout); // 自定义开发调用记录
  assert.equal(configuredInvocation.dataDir, join(source, '.data/custom-dev'));
  assert.equal(configuredInvocation.workbuddyDir, join(source, '.data/custom-workbuddy'));
  assert.equal(configuredInvocation.port, '12326');
  assert.equal(configuredInvocation.marker, 'base');
});

test('隔离开发拒绝环境文件中的正式数据、正式工具目录与正式端口', async t => {
  const { fixture, source, desktop } = await createFixture(t); // 隔离拒绝验收目录
  const home = join(fixture, 'home'); // 假用户目录
  const production = process.platform === 'win32' ? 'AppData/Local/BuddyMux' : process.platform === 'darwin' ? 'Library/Application Support/BuddyMux' : '.local/share/BuddyMux'; // 本机正式目录夹具
  const cases = [ // 受保护定位与预期错误
    { setting: `BUDDYMUX_DATA_DIR="${join(home, production)}"`, message: /拒绝使用正式版数据目录/ },
    { setting: `WORKBUDDY_CONFIG_DIR=${join(home, '.workbuddy')}`, message: /拒绝使用正式版 WorkBuddy 目录/ },
    { setting: 'BUDDYMUX_GATEWAY_PORT=12322', message: /拒绝使用正式版网关端口/ },
  ];
  for (const entry of cases) { // 当前拒绝用例
    await writeFile(join(desktop, '.env.local'), entry.setting);
    const result = spawnSync(process.execPath, [join(desktop, 'scripts/dev.mjs')], { // 隔离拒绝回执
      cwd: fixture, encoding: 'utf8', env: { ...process.env, HOME: home, USERPROFILE: home, LOCALAPPDATA: join(home, 'AppData/Local') },
    });
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, entry.message);
  }
  await assert.rejects(access(join(source, '.data')), { code: 'ENOENT' });
});
