import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const desktopDirectory = fileURLToPath(new URL('../apps/desktop/', import.meta.url));
const tauriEntry = fileURLToPath(new URL('../apps/desktop/node_modules/@tauri-apps/cli/tauri.js', import.meta.url));
const child = spawn(process.execPath, [tauriEntry, 'build', '--ci', ...process.argv.slice(2)], {
  cwd: desktopDirectory,
  stdio: 'inherit',
});
child.on('error', error => {
  process.stderr.write(`Tauri 构建无法启动：${error.message}\n`);
  process.exitCode = 1;
});
child.on('exit', code => { process.exitCode = code ?? 1; });
