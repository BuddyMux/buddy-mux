import { execFile } from 'node:child_process';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';

export class CliInputError extends Error {}
export function parsePort(value: string | number | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  if (!/^\d+$/.test(String(value))) throw new CliInputError('端口必须是 1 到 65535 的整数');
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) throw new CliInputError('端口必须是 1 到 65535 的整数');
  return parsed;
}

export const SERVICE_LABEL = 'com.buddymux.management';
const LOGIN_FILE = 'login-url.txt';

export interface ServicePlan {
  label: string;
  plistPath: string;
  logDirectory: string;
  dataDirectory: string;
  programArguments: string[];
  runAtLoad: boolean;
  throttleInterval: number;
  guiTarget: string;
}

export interface ServiceStatus {
  installed: boolean;
  bootstrapped: boolean;
  pid: number | null;
  loginUrl: string | null;
}

export function planServiceInstall(input: {
  platform: NodeJS.Platform;
  home: string;
  uid: number;
  entry: string;
  node: string;
  dataDirectory: string;
  autostart?: boolean;
  port?: number;
  gatewayPort?: number;
}): ServicePlan {
  if (input.platform !== 'darwin') throw new CliInputError('后台服务托管目前只支持 macOS（launchd）');
  if (!input.entry.endsWith('.js')) throw new CliInputError('后台托管只支持本机发布包（编译产物）；请进入 releases/<版本> 目录执行 service install');
  const args = [input.node, input.entry, 'start', '--production'];
  if (input.port !== undefined) args.push('--port', String(input.port));
  if (input.gatewayPort !== undefined) args.push('--gateway-port', String(input.gatewayPort));
  return {
    label: SERVICE_LABEL,
    plistPath: join(input.home, 'Library', 'LaunchAgents', `${SERVICE_LABEL}.plist`),
    logDirectory: join(input.dataDirectory, 'logs'),
    dataDirectory: input.dataDirectory,
    programArguments: args,
    runAtLoad: !!input.autostart,
    throttleInterval: 15,
    guiTarget: `gui/${input.uid}`,
  };
}

function xmlEscape(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function buildLaunchdPlist(plan: ServicePlan): string {
  const arguments_ = plan.programArguments.map(argument => `    <string>${xmlEscape(argument)}</string>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${plan.label}</string>
  <key>ProgramArguments</key>
  <array>
${arguments_}
  </array>
  <key>RunAtLoad</key>
  <${plan.runAtLoad ? 'true' : 'false'}/>
  <key>KeepAlive</key>
  <dict>
    <key>SuccessfulExit</key>
    <false/>
  </dict>
  <key>ThrottleInterval</key>
  <integer>${plan.throttleInterval}</integer>
  <key>ProcessType</key>
  <string>Background</string>
  <key>StandardOutPath</key>
  <string>${xmlEscape(join(plan.logDirectory, 'service.out.log'))}</string>
  <key>StandardErrorPath</key>
  <string>${xmlEscape(join(plan.logDirectory, 'service.err.log'))}</string>
</dict>
</plist>
`;
}

const run = promisify(execFile);

export async function installService(plan: ServicePlan): Promise<void> {
  try { await stat(plan.plistPath); throw new CliInputError('后台服务已安装；请先执行 buddymux service uninstall 再重新安装'); }
  catch (error) { if (!(error instanceof CliInputError) && (error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  await mkdir(plan.logDirectory, { recursive: true, mode: 0o700 });
  await mkdir(dirname(plan.plistPath), { recursive: true });
  await writeFile(plan.plistPath, buildLaunchdPlist(plan), { mode: 0o644 });
  try { await run('launchctl', ['bootstrap', plan.guiTarget, plan.plistPath]); }
  catch (error) {
    await rm(plan.plistPath, { force: true }).catch(() => {});
    throw new CliInputError(`launchctl bootstrap 失败：${String((error as Error).message).split('\n')[0]}`);
  }
}

export async function uninstallService(plan: ServicePlan): Promise<void> {
  await run('launchctl', ['bootout', `${plan.guiTarget}/${plan.label}`]).catch(() => undefined);
  await rm(plan.plistPath, { force: true });
}

export async function serviceStatus(plan: ServicePlan): Promise<ServiceStatus> {
  let installed = false;
  try { await stat(plan.plistPath); installed = true; } catch { installed = false; }
  let bootstrapped = false;
  let pid: number | null = null;
  if (installed) {
    try {
      const { stdout } = await run('launchctl', ['print', `${plan.guiTarget}/${plan.label}`]);
      bootstrapped = true;
      const match = /\bpid\s*=\s*(\d+)/.exec(stdout);
      if (match) pid = Number(match[1]);
    } catch { bootstrapped = false; }
  }
  const loginUrl = await readFile(join(plan.dataDirectory, LOGIN_FILE), 'utf8').then(value => value.trim()).catch(() => null);
  return { installed, bootstrapped, pid, loginUrl };
}

export async function kickstartService(plan: ServicePlan): Promise<void> {
  try { await run('launchctl', ['kickstart', `${plan.guiTarget}/${plan.label}`]); }
  catch (error) { throw new CliInputError(`启动后台服务失败（是否已安装）：${String((error as Error).message).split('\n')[0]}`); }
}

/** 退出 BuddyMux 后台服务：只卸载当前加载，不删除 plist，不改登录自启偏好。 */
export async function quitService(plan: ServicePlan): Promise<void> {
  await run('launchctl', ['bootout', `${plan.guiTarget}/${plan.label}`]).catch(() => undefined);
}
