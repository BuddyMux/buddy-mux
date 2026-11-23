/**
 * 桌面 APP 的托盘纯函数：读写同一个 ManagementService 的网关状态，不再代理 launchd。
 * status 来自 service.state().gateway：{ state, error, configurationError, port }。
 * actions: { open, startGateway, stopGateway, quit }（ADR-011）。
 */

const GATEWAY_LABEL = {
  stopped: '网关：已停止',
  starting: '网关：启动中',
  running: '网关：运行中',
  stopping: '网关：停止中',
  error: '网关：错误',
};

function gatewayLabel(status) {
  return GATEWAY_LABEL[status?.state] ?? '网关：未知';
}

/**
 * 依据网关状态生成托盘菜单模板（纯函数，便于测试）。
 * 「启动网关」仅在 stopped/error 可用；「停止网关」仅在 running 可用；
 * 启动中/停止中两者都禁用，避免并发操作。退出 BuddyMux 始终可用（ADR-011）。
 */
export function buildMenuTemplate(status, actions) {
  const state = status?.state;
  const label = gatewayLabel(status);
  const canStart = state === 'stopped' || state === 'error';
  const canStop = state === 'running';
  const items = [
    { label, enabled: false },
  ];
  if (status?.error || status?.configurationError) {
    items.push({ label: `状态说明：${status.configurationError || status.error}`, enabled: false });
  }
  items.push(
    { type: 'separator' },
    { label: '打开管理台', click: actions.open },
    { label: '启动网关', enabled: canStart, click: actions.startGateway },
    { label: '停止网关', enabled: canStop, click: actions.stopGateway },
    { type: 'separator' },
    { label: '退出 BuddyMux', click: actions.quit },
  );
  return items;
}

/** 托盘提示文案，反映网关状态；有错误时带上原因（截断）。 */
export function trayTooltip(status) {
  const base = `BuddyMux：${gatewayLabel(status)}`;
  const reason = status?.configurationError || status?.error;
  if (!reason) return base;
  const short = String(reason).replace(/\s+/g, ' ').slice(0, 60);
  return `${base}（${short}）`;
}
