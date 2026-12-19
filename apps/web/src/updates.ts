import { invoke } from '@tauri-apps/api/core';
import { shallowRef } from 'vue';
import type { IpcInvoker } from './api';

/** UpdateState（应用更新回执）：独立于配置保存、网关应用和工具写入水位。 */
export interface UpdateState {
  revision: number; // 更新回执序号
  currentVersion: string; // 当前产品版本
  phase: 'disabled' | 'idle' | 'checking' | 'upToDate' | 'available' | 'downloading' | 'ready' | 'installing' | 'error'; // 更新阶段
  version: string | null; // 待更新产品版本
  notes: string | null; // 纯文本更新说明
  downloadedBytes: number; // 已下载字节数
  totalBytes: number | null; // 更新包总字节数
  message: string | null; // 脱敏状态说明
  canDownload: boolean; // 候选是否可下载或重试下载
  canInstall: boolean; // 已验签更新是否可安装或重试安装
}

/** parseUpdateState（校验更新回执）：拒绝不完整状态，不以下载完成冒充安装成功。 */
export function parseUpdateState(value: unknown): UpdateState {
  const state = value as UpdateState | null; // 待校验回执
  const nullableText = (text: unknown) => text === null || typeof text === 'string'; // 可空公开文案校验
  const bytes = (count: unknown) => Number.isSafeInteger(count) && Number(count) >= 0; // 安全字节计数校验
  if (!state || !bytes(state.revision) || typeof state.currentVersion !== 'string' || !state.currentVersion
    || !['disabled', 'idle', 'checking', 'upToDate', 'available', 'downloading', 'ready', 'installing', 'error'].includes(state.phase)
    || !nullableText(state.version) || !nullableText(state.notes) || !nullableText(state.message)
    || typeof state.canDownload !== 'boolean' || typeof state.canInstall !== 'boolean'
    || !bytes(state.downloadedBytes) || !(state.totalBytes === null || bytes(state.totalBytes))) {
    throw new Error('应用更新状态无效，请重新检查更新。');
  }
  return state;
}

/** newerUpdateState（接纳较新回执）：事件与命令返回乱序时不倒退更新阶段。 */
export function newerUpdateState(current: UpdateState | null, incoming: unknown): UpdateState {
  const next = parseUpdateState(incoming); // 已校验的更新状态
  return current && current.revision > next.revision ? current : next;
}

/** UpdateClient（更新专用 IPC 客户端）：只接受版本确认，不接受任意下载地址、签名或公钥。 */
export class UpdateClient {
  constructor(private invoker: IpcInvoker = (command, args) => invoke(command, args)) {}

  /** request（等待更新操作回执）：公开失败信息不泄漏插件原始 URL 和响应。 */
  private async request(command: string, version?: string): Promise<UpdateState> {
    try {
      return parseUpdateState(await this.invoker(command, version === undefined ? undefined : { version }));
    } catch {
      throw new Error('更新操作未完成。请查看更新状态后重试；现有配置不会因此删除。');
    }
  }

  /** getState（读取主机保留的更新会话）：不发起网络请求。 */
  getState(): Promise<UpdateState> { return this.request('get_update_state'); }
  /** check（显式检查正式版）：仅查询元数据，不下载或停止网关。 */
  check(): Promise<UpdateState> { return this.request('check_update'); }
  /** download（下载并验签指定版本）：不自动安装。 */
  download(version: string): Promise<UpdateState> { return this.request('download_update', version); }
  /** install（确认安装指定版本）：由主机排空网关并执行安装重启。 */
  install(version: string): Promise<UpdateState> { return this.request('install_update', version); }
}

export const updateClient = new UpdateClient(); // 桌面更新客户端
export const updateState = shallowRef<UpdateState | null>(null); // 主机确认的更新状态

/** acceptUpdateState（同步主机更新会话）：抽屉关闭不丢失下载或验签状态。 */
export function acceptUpdateState(incoming: unknown): void {
  updateState.value = newerUpdateState(updateState.value, incoming);
}
