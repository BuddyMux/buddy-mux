import type { AddressInfo } from 'node:net';
import type { RuntimeSnapshot } from '@buddymux/contracts';
import { createGatewayApp } from './app.ts';

interface Command {
  type: 'start' | 'apply' | 'stop';
  requestId: string;
  snapshot?: RuntimeSnapshot;
  host?: string;
  port?: number;
  graceMs?: number;
}

let gateway: ReturnType<typeof createGatewayApp> | undefined;
let queue: Promise<unknown> = Promise.resolve();
let shuttingDown = false;

function send(message: Record<string, unknown>): Promise<void> {
  return new Promise(resolve => {
    if (!process.connected || !process.send) { resolve(); return; }
    process.send(message, () => resolve());
  });
}

async function close() {
  if (shuttingDown) return;
  shuttingDown = true;
  await gateway?.stop(5_000);
  if (process.connected) process.disconnect();
}

process.on('message', raw => {
  if (!raw || typeof raw !== 'object') return;
  const command = raw as Command;
  if (typeof command.requestId !== 'string' || !['start', 'apply', 'stop'].includes(command.type)) return;
  queue = queue.then(async () => {
    try {
      if (command.type === 'start') {
        if (gateway || !command.snapshot || command.host !== '127.0.0.1' || !Number.isInteger(command.port) || command.port! < 0 || command.port! > 65535) throw new Error();
        const diagnostic = process.env.BUDDYMUX_DIAGNOSTICS === '1'
          ? (record: Record<string, unknown>) => { process.stderr.write(`[buddymux:request] ${JSON.stringify(record)}\n`); }
          : undefined;
        gateway = createGatewayApp({ snapshot: command.snapshot, diagnostic });
        await gateway.app.listen({ port: command.port!, host: '127.0.0.1' });
        await send({ type: 'ready', requestId: command.requestId, version: command.snapshot.version, port: (gateway.app.server.address() as AddressInfo).port });
      } else if (command.type === 'apply') {
        if (!gateway || !command.snapshot || shuttingDown) throw new Error();
        gateway.apply(command.snapshot);
        await send({ type: 'applied', requestId: command.requestId, version: command.snapshot.version });
      } else {
        shuttingDown = true;
        await gateway?.stop(Math.max(0, Math.min(command.graceMs ?? 5_000, 5_000)));
        await send({ type: 'stopped', requestId: command.requestId });
        if (process.connected) process.disconnect();
      }
    } catch {
      await send({ type: 'error', requestId: command.requestId, code: 'GATEWAY_OPERATION_FAILED' });
      await close();
    }
  }).catch(() => close());
});

process.on('disconnect', () => { void close(); });
process.on('SIGTERM', () => { void close(); });
// Ctrl+C 同时到达前台进程组。父进程仍在线时，由它通过 IPC 统一关闭。
process.on('SIGINT', () => { if (!process.connected) void close(); });
if (!process.send) process.exitCode = 1;
