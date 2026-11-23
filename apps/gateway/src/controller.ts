import { fork, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import type { RuntimeSnapshot } from '@buddymux/contracts';
import { AppError } from '@buddymux/core';

export interface GatewayStatus {
  state: 'stopped' | 'starting' | 'running' | 'stopping' | 'error';
  version: number | null;
  port: number;
  error: string | null;
}

export interface GatewayControllerOptions {
  port: number;
  host?: string;
  startupTimeoutMs?: number;
  shutdownTimeoutMs?: number;
  /** 网关进程在 running 状态意外退出时调用；显式停止、启动/应用失败不触发。 */
  onCrash?: () => void;
  /** 网关状态（state/version/error）变化时调用；监听方异常被隔离，不影响控制器。 */
  onStateChange?: (status: GatewayStatus) => void;
  /** 测试注入：替代默认 fork，返回遵循 IPC 协议的子进程。 */
  spawn?: () => ChildProcess;
}

interface Receipt { type: string; requestId: string; version?: number; port?: number }
interface Pending {
  type: string;
  version?: number;
  timer: ReturnType<typeof setTimeout>;
  resolve: (message: Receipt) => void;
  reject: (error: AppError) => void;
}

export class GatewayController {
  private readonly options: Required<Omit<GatewayControllerOptions, 'onCrash' | 'onStateChange' | 'spawn'>> & Pick<GatewayControllerOptions, 'onCrash' | 'onStateChange'>;
  private readonly spawnProcess: () => ChildProcess;
  private state: GatewayStatus;
  private stateListener: ((status: GatewayStatus) => void) | undefined;
  private child: ChildProcess | undefined;
  private exited: Promise<void> = Promise.resolve();
  private queue: Promise<unknown> = Promise.resolve();
  private readonly pending = new Map<string, Pending>();

  constructor(options: GatewayControllerOptions) {
    if (options.host !== undefined && options.host !== '127.0.0.1') throw new AppError('INVALID_HOST', '网关只允许监听 127.0.0.1');
    if (!Number.isInteger(options.port) || options.port < 0 || options.port > 65535) throw new AppError('INVALID_PORT', '网关端口无效');
    this.options = {
      port: options.port, host: '127.0.0.1', startupTimeoutMs: options.startupTimeoutMs ?? 5_000, shutdownTimeoutMs: options.shutdownTimeoutMs ?? 5_000,
      ...(options.onCrash === undefined ? {} : { onCrash: options.onCrash }),
      ...(options.onStateChange === undefined ? {} : { onStateChange: options.onStateChange }),
    };
    this.spawnProcess = options.spawn ?? (() => this.forkGateway());
    this.state = { state: 'stopped', version: null, port: options.port, error: null };
  }

  /** 注册/注销网关状态变化监听（托盘、管理页等外部视图），替代轮询。 */
  setOnStateChange(listener: ((status: GatewayStatus) => void) | undefined): void {
    this.stateListener = listener;
  }

  /** 状态赋值唯一入口：变化才通知监听方；每个监听源独立隔离异常，互不影响控制器。 */
  private setState(next: GatewayStatus): void {
    const changed = next.state !== this.state.state || next.version !== this.state.version || next.error !== this.state.error;
    this.state = next;
    if (!changed) return;
    try { this.options.onStateChange?.({ ...next }); }
    catch { /* 构造注册的监听异常不得影响控制器与后续监听。 */ }
    try { this.stateListener?.({ ...next }); }
    catch { /* 动态注册的监听异常不得影响控制器与后续监听。 */ }
  }

  private forkGateway(): ChildProcess {
    const compiled = import.meta.url.endsWith('.js');
    return fork(fileURLToPath(new URL(compiled ? './index.js' : './index.ts', import.meta.url)), [], {
      execArgv: compiled ? [] : ['--import', 'tsx'],
      cwd: fileURLToPath(new URL(compiled ? '../../../../' : '../../../', import.meta.url)),
      stdio: ['ignore', 'ignore', process.env.BUDDYMUX_DIAGNOSTICS === '1' ? 'inherit' : 'ignore', 'ipc'],
    });
  }

  status(): GatewayStatus { return { ...this.state }; }

  private serial<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.queue.then(operation);
    this.queue = result.catch(() => undefined);
    return result;
  }

  private rejectPending() {
    for (const request of this.pending.values()) { clearTimeout(request.timer); request.reject(new AppError('GATEWAY_PROCESS_ERROR', '网关进程通信失败', 503)); }
    this.pending.clear();
  }

  private spawn() {
    const child = this.spawnProcess();
    this.child = child;
    this.exited = new Promise(resolve => {
      const finish = () => {
        if (this.child === child) {
          this.child = undefined;
          this.rejectPending();
          if (this.state.state !== 'stopping' && this.state.state !== 'stopped') {
            const crashed = this.state.state === 'running';
            this.setState({ ...this.state, state: 'error', version: null, error: '网关进程已退出' });
            if (crashed) this.options.onCrash?.();
          }
        }
        resolve();
      };
      child.once('exit', finish);
      child.once('close', finish);
      child.on('error', () => { this.rejectPending(); if (!child.pid) finish(); });
    });
    child.on('message', raw => {
      if (!raw || typeof raw !== 'object') return;
      const message = raw as Receipt;
      const pending = this.pending.get(message.requestId);
      if (!pending) return;
      this.pending.delete(message.requestId);
      clearTimeout(pending.timer);
      if (message.type !== pending.type || (pending.version !== undefined && message.version !== pending.version) || (message.type === 'ready' && (!Number.isInteger(message.port) || message.port! <= 0 || message.port! > 65535))) {
        pending.reject(new AppError('GATEWAY_RECEIPT_ERROR', '网关未确认操作', 503));
      } else pending.resolve(message);
    });
  }

  private request(type: 'start' | 'apply' | 'stop', data: Record<string, unknown>, expectedType: string, timeoutMs: number, version?: number): Promise<Receipt> {
    const child = this.child;
    if (!child?.connected) return Promise.reject(new AppError('GATEWAY_NOT_RUNNING', '网关未运行', 409));
    const requestId = randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(requestId); reject(new AppError('GATEWAY_TIMEOUT', '网关操作超时', 504)); }, Math.max(1, timeoutMs));
      this.pending.set(requestId, { type: expectedType, version, timer, resolve, reject });
      child.send({ type, requestId, ...data }, error => {
        if (error) {
          const pending = this.pending.get(requestId);
          if (pending) { this.pending.delete(requestId); clearTimeout(pending.timer); pending.reject(new AppError('GATEWAY_PROCESS_ERROR', '网关进程通信失败', 503)); }
        }
      });
    });
  }

  private async terminate() {
    const child = this.child;
    if (!child) return;
    const exit = this.exited;
    child.kill('SIGTERM');
    let timer!: ReturnType<typeof setTimeout>;
    await Promise.race([exit, new Promise<void>(resolve => { timer = setTimeout(resolve, 250); })]);
    clearTimeout(timer);
    if (this.child === child) { child.kill('SIGKILL'); await exit; }
  }

  start(snapshot: RuntimeSnapshot): Promise<void> {
    const value = structuredClone(snapshot);
    return this.serial(async () => {
      if (this.state.state === 'running') throw new AppError('GATEWAY_ALREADY_RUNNING', '网关已经运行', 409);
      this.setState({ ...this.state, state: 'starting', version: null, error: null });
      try {
        await this.terminate();
        this.spawn();
        const ready = await this.request('start', { snapshot: value, port: this.options.port, host: this.options.host }, 'ready', this.options.startupTimeoutMs, value.version);
        this.setState({ state: 'running', version: ready.version!, port: ready.port!, error: null });
      } catch {
        this.rejectPending();
        await this.terminate();
        this.setState({ ...this.state, state: 'error', version: null, error: '网关启动失败' });
        throw new AppError('GATEWAY_START_FAILED', '网关启动失败', 503);
      }
    });
  }

  apply(snapshot: RuntimeSnapshot): Promise<void> {
    const value = structuredClone(snapshot);
    return this.serial(async () => {
      if (this.state.state !== 'running') throw new AppError('GATEWAY_NOT_RUNNING', '网关未运行', 409);
      try {
        const receipt = await this.request('apply', { snapshot: value }, 'applied', this.options.startupTimeoutMs, value.version);
        this.setState({ ...this.state, version: receipt.version!, error: null });
      } catch {
        this.rejectPending();
        // 标记为主动终止，避免 exit 事件把应用失败误判成网关崩溃。
        this.setState({ ...this.state, state: 'stopping' });
        await this.terminate();
        this.setState({ ...this.state, state: 'error', version: null, error: '网关应用配置失败' });
        throw new AppError('GATEWAY_APPLY_FAILED', '网关应用配置失败', 503);
      }
    });
  }

  stop(): Promise<void> {
    return this.serial(async () => {
      if (!this.child) { this.setState({ ...this.state, state: 'stopped', version: null, error: null }); return; }
      this.setState({ ...this.state, state: 'stopping', error: null });
      try {
        await this.request('stop', { graceMs: Math.max(0, this.options.shutdownTimeoutMs - 250) }, 'stopped', this.options.shutdownTimeoutMs);
        let timer!: ReturnType<typeof setTimeout>;
        try {
          await Promise.race([this.exited, new Promise<never>((_resolve, reject) => { timer = setTimeout(() => reject(new AppError('GATEWAY_TIMEOUT', '网关停止超时', 504)), 250); })]);
        } finally { clearTimeout(timer); }
      } catch {
        this.rejectPending();
        await this.terminate();
        this.setState({ ...this.state, state: 'error', version: null, error: '网关未正常停止，已终止进程' });
        throw new AppError('GATEWAY_STOP_FAILED', '网关未正常停止，已终止进程', 503);
      }
      this.setState({ ...this.state, state: 'stopped', version: null, error: null });
    });
  }
}
