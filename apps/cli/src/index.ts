import { Command } from 'commander';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { startManagement } from '@buddymux/server';
import { CliInputError, installService, kickstartService, parsePort, planServiceInstall, quitService, serviceStatus, uninstallService } from './service.ts';

interface StartInput { demo?: boolean; real?: boolean; port?: string | number; gatewayPort?: string | number; workbuddyPath?: string; production?: boolean; gateway?: boolean }
export function startupErrorMessage(error: unknown) {
  const code = (error as { code?: unknown })?.code;
  return error instanceof CliInputError ? error.message
    : code === 'WEB_DIST_MISSING' ? '未找到生产界面 dist；请去掉 --production 使用开发模式，不会自动构建'
    : code === 'CREDENTIAL_STORE_UNAVAILABLE' ? '系统凭据库不可用，真实模式不会明文降级；请修复后重试'
    : code === 'EADDRINUSE' ? '管理端口已被占用；请通过 --port 选择其他端口'
    : code === 'DATA_DIR_IN_USE' ? '真实数据目录已被另一个 BuddyMux 实例占用；请停止旧实例，或使用 pnpm dev 并行开发'
    : code === 'DATA_DIR_LOCK_FAILED' ? '无法锁定真实数据目录；请检查该目录与 instance-lock.db 的权限'
    : code === 'UNSUPPORTED_DATABASE_FORMAT' ? '数据目录中的 state.db 含无法自动迁移的更旧格式；原文件已保留，请使用全新隔离数据目录或直接报告此错误'
    : 'BuddyMux 启动失败，请检查端口、界面依赖或系统凭据库；未进行明文降级';
}
export function parseStartOptions(input: StartInput) {
  if (input.demo && input.real) throw new CliInputError('--demo 和 --real 不能同时使用');
  const managementPort = parsePort(input.port, 12321), gatewayPort = parsePort(input.gatewayPort, 12322);
  if (managementPort === gatewayPort) throw new CliInputError('管理端口与网关端口不可相同');
  if (input.demo && input.workbuddyPath) throw new CliInputError('演示模式不允许设置 WorkBuddy 同步路径；请去掉 --demo');
  return { mode: input.demo ? 'demo' as const : 'real' as const, port: managementPort, gatewayPort, production: !!input.production, autoStartGateway: input.gateway !== false, ...(input.workbuddyPath ? { workbuddyPath: resolve(input.workbuddyPath) } : {}) };
}
export function resolveRealPaths(platform: NodeJS.Platform, home: string, env: NodeJS.ProcessEnv) {
  const dataRoot = platform === 'darwin' ? join(home, 'Library', 'Application Support') : platform === 'win32' ? (env.APPDATA || join(home, 'AppData', 'Roaming')) : (env.XDG_DATA_HOME || join(home, '.local', 'share'));
  return { dataDir: join(dataRoot, 'BuddyMux'), workbuddyPath: join(env.WORKBUDDY_CONFIG_DIR || join(home, '.workbuddy'), 'models.json') };
}
export function createCli() {
  const program = new Command().name('buddymux').description('本地多 Provider 管理与 Chat 网关').version('0.1.0');
  program.command('start', { isDefault: true }).description('前台启动管理服务和网关；默认使用本机配置')
    .option('--no-gateway', '只启动管理服务，不自动启动网关')
    .option('--demo', '仅用于隔离演示，不连接用户上游或写入真实 WorkBuddy 配置')
    .option('--real', '使用本机配置（默认；保留旧命令兼容）')
    .option('--port <port>', '管理服务端口', '12321')
    .option('--gateway-port <port>', '网关端口', '12322')
    .option('--workbuddy-path <path>', '真实模式显式同步目标；启动不读写该文件')
    .option('--production', '使用已有 web/dist；不会自动构建')
    .action(async (input: StartInput) => {
      const options = parseStartOptions(input);
      const paths = options.mode === 'real' ? resolveRealPaths(process.platform, homedir(), process.env) : {};
      let runtime: Awaited<ReturnType<typeof startManagement>> | undefined;
      let stopping = false;
      const detach = () => { process.off('SIGINT', shutdown); process.off('SIGTERM', shutdown); };
      const close = async () => {
        try { await runtime?.close(); }
        catch { process.stderr.write('资源清理失败，请检查进程状态。\n'); process.exitCode = 1; }
        finally { detach(); }
      };
      const shutdown = () => {
        if (stopping) return;
        stopping = true;
        if (runtime) void close();
      };
      process.on('SIGINT', shutdown); process.on('SIGTERM', shutdown);
      try {
        runtime = await startManagement({ ...paths, ...options });
        if (stopping) { await close(); return; }
        const { gateway } = runtime.service.state();
        const status = gateway.state === 'running' ? `网关已启动：http://127.0.0.1:${gateway.port}`
          : options.autoStartGateway ? (gateway.configurationError
            ? `网关未能自动启动：${gateway.configurationError}（管理页仍可用）`
            : '网关未启动（定义为空或此前被主动停止），可在管理页启动')
          : '仅启动管理页（--no-gateway）';
        process.stdout.write(`BuddyMux ${options.mode === 'demo' ? '隔离演示' : '真实'}模式，${status}\n`);
        process.stdout.write('Node SQLite 当前为实验 API；能力样例不代表真实上游能力。\n');
        if (process.env.BUDDYMUX_DIAGNOSTICS === '1') process.stdout.write('已开启请求结构诊断（[buddymux:request]）。\n');
        process.stdout.write(`一次性登录入口（请勿分享）\n${runtime.url}\n`);
      } catch (error) { await close(); throw error; }
    });
  program.command('doctor').description('只报告环境与建议路径，不读取配置或凭据').action(() => {
    const version = process.versions.node.split('.').map(Number);
    const supported = version[0] > 22 || (version[0] === 22 && version[1] >= 13);
    const paths = resolveRealPaths(process.platform, homedir(), process.env);
    process.stdout.write(`Node ${process.versions.node}：${supported ? '符合 >=22.13 要求' : '请升级到 >=22.13'}\n平台：${process.platform}\n真实数据目录建议：${paths.dataDir}\nWorkBuddy 配置路径建议：${paths.workbuddyPath}\n默认 start 使用本机配置；start --demo 使用隔离演示。doctor 未读取真实配置或访问系统凭据。\n`);
  });
  const service = program.command('service').description('macOS launchd 后台服务管理');
  function currentPlan(autostart?: boolean, port?: string, gatewayPort?: string) {
    const paths = resolveRealPaths(process.platform, homedir(), process.env);
    return planServiceInstall({
      platform: process.platform, home: homedir(), uid: process.getuid?.() ?? 501,
      entry: fileURLToPath(import.meta.url), node: process.execPath,
      dataDirectory: paths.dataDir, autostart,
      port: port === undefined ? undefined : parsePort(port, 12321),
      gatewayPort: gatewayPort === undefined ? undefined : parsePort(gatewayPort, 12322),
    });
  }
  service.command('install').description('安装 launchd 后台服务；需在本机发布包内执行，安装后需自行启动')
    .option('--autostart', '登录时自动启动服务（默认关闭）', false)
    .option('--port <port>', '管理服务端口', '12321')
    .option('--gateway-port <port>', '网关端口', '12322')
    .action(async input => {
      const plan = currentPlan(input.autostart, input.port, input.gatewayPort);
      await installService(plan);
      process.stdout.write(`后台服务已安装：${plan.plistPath}\n登录自启：${plan.runAtLoad ? '已开启' : '未开启（需要时重新 install 加 --autostart）'}\n先停止前台实例（Ctrl+C），再执行 buddymux service start 启动后台服务。\n`);
    });
  service.command('uninstall').description('移除 launchd 后台服务与自启；不影响本地数据、凭据和 WorkBuddy 配置').action(async () => {
    const plan = currentPlan();
    await uninstallService(plan);
    process.stdout.write(`后台服务已移除：${plan.plistPath}\n`);
  });
  service.command('status').description('查看后台服务安装与运行状态').action(async () => {
    const plan = currentPlan();
    const status = await serviceStatus(plan);
    if (!status.installed) { process.stdout.write('后台服务未安装；需要时执行 buddymux service install。\n'); return; }
    const running = status.bootstrapped && status.pid !== null ? `运行中（pid ${status.pid}）` : status.bootstrapped ? '已加载（未取得 pid）' : '未在运行';
    process.stdout.write(`后台服务：${running}\n登录链接：${status.loginUrl ?? '服务未运行或尚未生成；也可查看 service.out.log 中的「一次性登录入口」'}\n日志目录：${plan.logDirectory}\n`);
  });
  service.command('start').description('启动已安装的后台服务').action(async () => {
    await kickstartService(currentPlan());
    process.stdout.write('已请求 launchd 启动后台服务；用 buddymux service status 查看状态与登录链接。\n');
  });
  service.command('quit').description('退出 BuddyMux 后台服务；不改动登录自启偏好').action(async () => {
    await quitService(currentPlan());
    process.stdout.write('后台服务已退出；登录自启偏好未改动。\n');
  });
  return program;
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  createCli().parseAsync(process.argv).catch((error: unknown) => {
    process.stderr.write(`${startupErrorMessage(error)}。\n`); process.exitCode = 1;
  });
}
