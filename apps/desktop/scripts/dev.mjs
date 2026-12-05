import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const desktopDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const workspaceRoot = resolve(desktopDir, '../..');
const tauriCli = resolve(desktopDir, 'node_modules/@tauri-apps/cli/tauri.js');
const fileEnv = {};

for (const file of ['.env', '.env.dev', '.env.local']) {
  const path = resolve(desktopDir, file);
  if (!existsSync(path)) continue;
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const match = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (!match || match[2].startsWith('#')) continue;
    const value = match[2].replace(/^(['"])(.*)\1$/, '$2').replace(/\s+#.*$/, '');
    fileEnv[match[1]] = value;
  }
}

const childEnv = { ...process.env, ...fileEnv };

const devDataDir = resolve(workspaceRoot, '.data/tauri-dev');
const devWorkbuddyDir = resolve(devDataDir, 'workbuddy');
childEnv.BUDDYMUX_DATA_DIR = fileEnv.BUDDYMUX_DATA_DIR ?? devDataDir;
childEnv.WORKBUDDY_CONFIG_DIR = fileEnv.WORKBUDDY_CONFIG_DIR ?? devWorkbuddyDir;
childEnv.BUDDYMUX_GATEWAY_PORT = fileEnv.BUDDYMUX_GATEWAY_PORT ?? '12323';
childEnv.BUDDYMUX_DATA_DIR = resolve(workspaceRoot, childEnv.BUDDYMUX_DATA_DIR);
childEnv.WORKBUDDY_CONFIG_DIR = resolve(workspaceRoot, childEnv.WORKBUDDY_CONFIG_DIR);

const productionDataDir = resolve(childEnv.HOME ?? '', 'Library/Application Support/BuddyMux');
const productionWorkbuddyDir = resolve(childEnv.HOME ?? '', '.workbuddy');
const configuredWorkbuddyFile = resolve(childEnv.WORKBUDDY_CONFIG_DIR, 'models.json');
if (resolve(childEnv.BUDDYMUX_DATA_DIR) === productionDataDir) throw new Error('开发隔离拒绝使用正式版数据目录');
if (resolve(childEnv.WORKBUDDY_CONFIG_DIR) === productionWorkbuddyDir || configuredWorkbuddyFile === resolve(productionWorkbuddyDir, 'models.json')) throw new Error('开发隔离拒绝使用正式版 WorkBuddy 目录');
if (childEnv.BUDDYMUX_GATEWAY_PORT === '12322') throw new Error('开发隔离拒绝使用正式版网关端口 12322');
if (process.argv.includes('--print-dev-config')) {
  console.log(JSON.stringify({ identifier: 'com.buddymux.desktop.dev', ...Object.fromEntries(['BUDDYMUX_DATA_DIR', 'WORKBUDDY_CONFIG_DIR', 'BUDDYMUX_GATEWAY_PORT'].map(key => [key, childEnv[key]])), workbuddyModelsPath: configuredWorkbuddyFile }, null, 2));
  process.exit(0);
}

mkdirSync(childEnv.WORKBUDDY_CONFIG_DIR, { recursive: true });
const child = spawn(process.execPath, [tauriCli, 'dev', '--config', '{"identifier":"com.buddymux.desktop.dev","app":{"windows":[{"label":"main","title":"BuddyMux（开发隔离）"}]}}', ...process.argv.slice(2)], {
  cwd: desktopDir,
  env: childEnv,
  stdio: 'inherit',
});

let forwardingSignal = false;
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => {
  forwardingSignal = true;
  child.kill(signal);
});
child.on('error', error => { console.error(`无法启动 Tauri dev：${error.message}`); process.exitCode = 1; });
child.on('exit', (code, signal) => {
  process.exitCode = forwardingSignal && signal ? 0 : signal ? 1 : code ?? 1;
});
