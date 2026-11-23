import { app, BrowserWindow, Tray, Menu, dialog, nativeImage } from 'electron';
import { mkdir, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { buildMenuTemplate, trayTooltip } from './service-control.mjs';

/**
 * 桌面 APP 共享启动逻辑（ADR-011）。开发态与发布态入口只注入 startManagement 与默认端口，
 * 其余窗口/托盘/生命周期语义完全一致，避免两份实现漂移。
 *
 * @param {object} config
 * @param {(options: object) => Promise<object>} config.startManagement 服务启动函数（源码或编译产物）
 * @param {string} config.desktopRoot 桌面壳资源根目录（tray 图标所在 assets/ 的父级）
 * @param {number} config.defaultManagementPort 开发态 12331 / 发布态 12322 之外按环境给定
 * @param {number} config.defaultGatewayPort
 */
export function startApp({ startManagement, desktopRoot, defaultManagementPort, defaultGatewayPort }) {
  // 路径约定与 CLI resolveRealPaths 一致；环境变量可覆盖到隔离夹具。
  const home = homedir();
  const dataDir = process.env.BUDDYMUX_DATA_DIR || join(home, 'Library', 'Application Support', 'BuddyMux');
  const workbuddyPath = process.env.WORKBUDDY_CONFIG_DIR
    ? join(process.env.WORKBUDDY_CONFIG_DIR, 'models.json')
    : join(home, '.workbuddy', 'models.json');
  const managementPort = Number(process.env.BUDDYMUX_MANAGEMENT_PORT) || defaultManagementPort;
  const gatewayPort = Number(process.env.BUDDYMUX_GATEWAY_PORT) || defaultGatewayPort;
  const loginFile = join(dataDir, 'login-url.txt');
  const expectedOrigin = `http://127.0.0.1:${managementPort}`;

  let win;
  let tray;
  let runtime;
  let quitting = false;

  function trayIcon() {
    const image = nativeImage.createFromPath(join(desktopRoot, 'assets', 'trayTemplate.png'));
    image.setTemplateImage(true);
    return image;
  }

  function placeholderUrl(message) {
    const body = `<!doctype html><meta charset="utf-8"><body style="font:14px -apple-system;display:grid;place-items:center;height:100vh;margin:0;color:#555"><p style="max-width:26em;line-height:1.8;text-align:center">${message}</p>`;
    return `data:text/html;charset=utf-8,${encodeURIComponent(body)}`;
  }

  async function createWindow() {
    win = new BrowserWindow({
      width: 1120, height: 760, show: false, title: 'BuddyMux', minWidth: 880, minHeight: 560,
      // 安全基线显式写死：渲染进程无 Node、上下文隔离、沙箱开启。
      webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true },
    });
    // 关窗口=隐藏到托盘；管理服务与网关都不受窗口影响（ADR-011）。
    win.on('close', event => { if (!quitting) { event.preventDefault(); win.hide(); } });
    win.on('closed', () => { win = undefined; });
  }

  async function startRuntime() {
    if (runtime) return runtime;
    await mkdir(dataDir, { recursive: true, mode: 0o700 });
    runtime = await startManagement({ mode: 'real', dataDir, workbuddyPath, port: managementPort, gatewayPort, production: true });
    // 托盘状态走事件推送（网关启停/崩溃恢复/管理页操作都会触发），不再轮询。
    runtime.service.setGatewayStatusListener(() => refreshTray());
    return runtime;
  }

  /** 只接受本机管理服务的链接，防止 login-url.txt 被篡改成外部地址。 */
  function isLocalManagementUrl(url) {
    try {
      const parsed = new URL(url);
      return parsed.origin === expectedOrigin && parsed.searchParams.has('bootstrap');
    } catch { return false; }
  }

  async function openManagement() {
    if (!win || win.isDestroyed()) await createWindow();
    let url = runtime?.url ?? null;
    if (url && !isLocalManagementUrl(url)) url = null;
    if (!url) {
      const fromDisk = (await readFile(loginFile, 'utf8').catch(() => '')).trim() || null;
      if (fromDisk && isLocalManagementUrl(fromDisk)) url = fromDisk;
    }
    if (!url) {
      await win.loadURL(placeholderUrl('管理服务未能启动或登录链接无效。请退出 BuddyMux 后重新启动以重试。'));
    } else {
      // 每次重放当前链接，幂等重建会话：壳重启、服务重启、会话失效均自愈。
      await win.loadURL(url).catch(() => win.loadURL(placeholderUrl('管理台加载失败；请重试打开管理台。')));
    }
    win.show();
    win.focus();
  }

  function readStatus() {
    if (quitting || !runtime) return { state: 'stopped', error: null, configurationError: null, port: gatewayPort };
    try { return runtime.service.state().gateway; }
    catch { return { state: 'stopped', error: null, configurationError: '状态暂不可用', port: gatewayPort }; }
  }

  function refreshTray() {
    if (!tray || tray.isDestroyed()) return;
    const status = readStatus();
    const menu = Menu.buildFromTemplate(buildMenuTemplate(status, {
      open: () => { void openManagement(); },
      startGateway: () => { void startGateway(); },
      stopGateway: () => { void stopGateway(); },
      quit: () => { void quitAll(); },
    }));
    tray.setContextMenu(menu);
    tray.setToolTip(trayTooltip(status));
  }

  async function startGateway() {
    try { await runtime?.service.startGateway(); }
    catch (error) { dialog.showErrorBox('启动网关失败', String(error?.message ?? error).split('\n')[0]); }
  }

  async function stopGateway() {
    try { await runtime?.service.stopGateway('user'); }
    catch (error) { dialog.showErrorBox('停止网关失败', String(error?.message ?? error).split('\n')[0]); }
  }

  /** 退出 BuddyMux：停网关（不改期望状态）+ 停管理服务 + 退出壳，幂等（ADR-011）。 */
  async function quitAll() {
    if (quitting) return;
    quitting = true;
    runtime?.service.setGatewayStatusListener(undefined);
    try { await runtime?.service.stopGateway('shutdown'); }
    catch { /* 退出流程不让网关停止失败卡住。 */ }
    try { await runtime?.close(); }
    catch (error) { dialog.showErrorBox('退出时资源清理失败', String(error?.message ?? error).split('\n')[0]); }
    app.quit();
  }

  const gotLock = app.requestSingleInstanceLock();
  if (!gotLock) {
    app.quit();
  } else {
    app.on('second-instance', () => { void openManagement(); });
    app.on('before-quit', event => { if (!quitting) { event.preventDefault(); void quitAll(); } });
    app.whenReady().then(async () => {
      if (process.platform === 'darwin') app.dock.hide();
      Menu.setApplicationMenu(Menu.buildFromTemplate([
        { label: 'BuddyMux', submenu: [{ role: 'quit', label: '退出 BuddyMux' }] },
      ]));
      await createWindow();
      tray = new Tray(trayIcon());
      refreshTray();
      try { await startRuntime(); }
      catch (error) { dialog.showErrorBox('BuddyMux 启动失败', String(error?.message ?? error).split('\n')[0]); }
      refreshTray();
      await openManagement();
    });
    app.on('window-all-closed', () => { /* 托盘常驻：关窗不退出，服务继续（ADR-011）。 */ });
  }
}
