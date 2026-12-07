import { Command } from 'commander';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const retiredMessage = '旧 Node 管理服务已停用；请使用 BuddyMux 桌面应用，或从工程根执行 pnpm dev（隔离开发）/ pnpm start（使用正式数据）。未启动服务、未修改数据。';

export function resolveRealPaths(platform: NodeJS.Platform, home: string, env: NodeJS.ProcessEnv) {
  const dataRoot = platform === 'darwin' ? join(home, 'Library', 'Application Support') : platform === 'win32' ? (env.APPDATA || join(home, 'AppData', 'Roaming')) : (env.XDG_DATA_HOME || join(home, '.local', 'share'));
  return { dataDir: join(dataRoot, 'BuddyMux'), workbuddyPath: join(env.WORKBUDDY_CONFIG_DIR || join(home, '.workbuddy'), 'models.json') };
}

export function createCli() {
  const program = new Command().name('buddymux').description('BuddyMux 桌面版环境诊断').version('0.2.0');
  const reject = () => program.error(retiredMessage, { code: 'buddymux.retiredCommand' });
  for (const command of ['start', 'service']) {
    program.command(command, { hidden: true }).allowUnknownOption().allowExcessArguments().action(reject);
  }
  program.action(reject);
  program.command('doctor').description('只报告环境与建议路径，不读取配置或凭据').action(() => {
    const version = process.versions.node.split('.').map(Number);
    const supported = version[0] > 22 || (version[0] === 22 && version[1] >= 13);
    const paths = resolveRealPaths(process.platform, homedir(), process.env);
    process.stdout.write(`Node ${process.versions.node}：${supported ? '符合 >=22.13 要求' : '请升级到 >=22.13'}\n平台：${process.platform}\n数据目录建议：${paths.dataDir}\nWorkBuddy 配置路径建议：${paths.workbuddyPath}\n请使用 BuddyMux 桌面应用。doctor 未读取配置或凭据。\n`);
  });
  return program;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  createCli().parse(process.argv);
}
