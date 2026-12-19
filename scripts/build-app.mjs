import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { checkVersions } from './version.mjs';

await checkVersions(); // 构建只检查产品版本，绝不改写源码清单

const desktopDirectory = fileURLToPath(new URL('../apps/desktop/', import.meta.url));
const tauriEntry = fileURLToPath(new URL('../apps/desktop/node_modules/@tauri-apps/cli/tauri.js', import.meta.url));
const buildArguments = process.argv.slice(2); // 构建透传参数
const cargoSeparator = buildArguments.indexOf('--'); // Cargo 参数分界
if (cargoSeparator === -1) buildArguments.push('--', '--locked');
else if (!buildArguments.slice(cargoSeparator + 1).includes('--locked')) buildArguments.push('--locked');
const child = spawn(process.execPath, [tauriEntry, 'build', '--ci', ...buildArguments], {
  cwd: desktopDirectory,
  stdio: 'inherit',
});
child.on('error', error => {
  process.stderr.write(`Tauri 构建无法启动：${error.message}\n`);
  process.exitCode = 1;
});
child.on('exit', code => { process.exitCode = code ?? 1; });
