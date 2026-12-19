import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, posix, resolve, win32 } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// 正式目录推导：与 Rust 平台路径一致，Linux 保留原数据库位置。
function productionPaths(platform, environment) {
  if (platform === 'win32') {
    const { USERPROFILE, HOMEDRIVE, HOMEPATH, LOCALAPPDATA } = environment; // 用户目录、主驱动器、用户相对路径、本地应用目录
    const home = USERPROFILE && win32.isAbsolute(USERPROFILE) ? USERPROFILE : `${HOMEDRIVE ?? ''}${HOMEPATH ?? ''}`; // Windows 用户目录
    if (!win32.isAbsolute(home) || !LOCALAPPDATA || !win32.isAbsolute(LOCALAPPDATA)) throw new Error('无法确认 Windows 正式目录');
    return { dataDir: win32.resolve(LOCALAPPDATA, 'BuddyMux'), workbuddyDir: win32.resolve(home, '.workbuddy') };
  }
  const home = environment.HOME; // Unix 用户目录
  if (!home || !posix.isAbsolute(home)) throw new Error('无法确认正式用户目录');
  return {
    dataDir: posix.resolve(home, platform === 'darwin' ? 'Library/Application Support/BuddyMux' : '.local/share/BuddyMux'),
    workbuddyDir: posix.resolve(home, '.workbuddy'),
  };
}

// 比较规范化的目录，兼容 Windows 和默认 macOS 卷的大小写规则。
function pathEquals(platform, left, right) {
  return platform === 'win32' || platform === 'darwin' ? left.toLowerCase() === right.toLowerCase() : left === right;
}

// 解析并校验开发目录。
function resolveDevelopmentPaths({ platform, environment, workspaceRoot, dataDir, workbuddyDir }) {
  const paths = platform === 'win32' ? win32 : posix; // 目标平台路径规则
  const resolvedDataDir = paths.resolve(workspaceRoot, dataDir); // 开发数据路径
  const resolvedWorkbuddyDir = paths.resolve(workspaceRoot, workbuddyDir); // 开发目标配置目录
  const production = productionPaths(platform, environment); // 正式目录保护
  if (pathEquals(platform, resolvedDataDir, production.dataDir)) throw new Error('开发隔离拒绝使用正式版数据目录');
  if (pathEquals(platform, resolvedWorkbuddyDir, production.workbuddyDir)) throw new Error('开发隔离拒绝使用正式版 WorkBuddy 目录');
  return { dataDir: resolvedDataDir, workbuddyDir: resolvedWorkbuddyDir, workbuddyFile: paths.join(resolvedWorkbuddyDir, 'models.json') };
}

const runningAsScript = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
export function developmentEnvironment({ platform = process.platform, workspaceRoot, environment, fileEnvironment = {} }) {
  const paths = platform === 'win32' ? win32 : posix; // 平台路径规则
  const devDataDir = paths.resolve(workspaceRoot, '.data/tauri-dev'); // 开发数据库目录
  const env = { ...environment, ...fileEnvironment }; // 子进程环境
  const dataDir = fileEnvironment.BUDDYMUX_DATA_DIR ?? devDataDir; // 开发数据目录覆盖
  const workbuddyDir = fileEnvironment.WORKBUDDY_CONFIG_DIR ?? paths.join(devDataDir, 'workbuddy'); // 工具配置目录覆盖
  const resolved = resolveDevelopmentPaths({ platform, environment, workspaceRoot, dataDir, workbuddyDir }); // 以原进程为准保护正式目录
  const gatewayPort = fileEnvironment.BUDDYMUX_GATEWAY_PORT ?? '12323'; // 隔离网关端口
  if (Number(gatewayPort) === 12322) throw new Error('开发隔离拒绝使用正式版网关端口 12322');
  if (!/^\d+$/.test(gatewayPort) || Number(gatewayPort) < 1 || Number(gatewayPort) > 65535) throw new Error('开发网关端口无效');
  return { ...env, BUDDYMUX_DATA_DIR: resolved.dataDir, WORKBUDDY_CONFIG_DIR: resolved.workbuddyDir, BUDDYMUX_GATEWAY_PORT: gatewayPort, workbuddyModelsPath: resolved.workbuddyFile };
}

export async function launchDev(args = process.argv.slice(2)) {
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
      fileEnv[match[1]] = match[2].replace(/^(['"])(.*)\1$/, '$2').replace(/\s+#.*$/, '');
    }
  }
  const childEnv = developmentEnvironment({ workspaceRoot, environment: process.env, fileEnvironment: fileEnv });
  if (args.includes('--print-dev-config')) {
    console.log(JSON.stringify({ identifier: 'com.buddymux.desktop.dev', BUDDYMUX_DATA_DIR: childEnv.BUDDYMUX_DATA_DIR, WORKBUDDY_CONFIG_DIR: childEnv.WORKBUDDY_CONFIG_DIR, BUDDYMUX_GATEWAY_PORT: childEnv.BUDDYMUX_GATEWAY_PORT, workbuddyModelsPath: childEnv.workbuddyModelsPath }, null, 2));
    return 0;
  }
  mkdirSync(childEnv.WORKBUDDY_CONFIG_DIR, { recursive: true });
  const child = spawn(process.execPath, [tauriCli, 'dev', '--config', '{"identifier":"com.buddymux.desktop.dev","app":{"windows":[{"label":"main","title":"BuddyMux（开发隔离）"}]}}', ...args], {
    cwd: desktopDir, env: childEnv, stdio: 'inherit',
  });
  let forwardingSignal = false;
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { forwardingSignal = true; child.kill(signal); });
  return new Promise(resolveExit => {
    child.on('error', error => { console.error(`无法启动 Tauri dev：${error.message}`); process.exitCode = 1; resolveExit(1); });
    child.on('exit', (code, signal) => { const result = forwardingSignal && signal ? 0 : signal ? 1 : code ?? 1; process.exitCode = result; resolveExit(result); });
  });
}

if (runningAsScript) await launchDev();
