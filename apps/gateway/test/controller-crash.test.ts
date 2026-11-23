import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import type { ChildProcess } from 'node:child_process';
import type { RuntimeSnapshot } from '@buddymux/contracts';
import { GatewayController } from '../src/controller.ts';

const snapshot: RuntimeSnapshot = { version: 3, token: 'fixture', providers: [], routes: [] };

type FakeChild = ChildProcess & {
  send: (message: unknown, callback?: (error: Error | null) => void) => boolean;
  kill: (signal?: NodeJS.Signals | number) => boolean;
  connected: boolean;
  pid: number;
};

/** 回声式假网关子进程：start/apply/stop 均按协议回执；exit 事件由测试显式触发。 */
function fakeChild(): FakeChild {
  const child = new EventEmitter() as FakeChild;
  child.connected = true;
  child.pid = 4242;
  child.kill = () => true;
  child.send = (message: unknown, callback?: (error: Error | null) => void) => {
    queueMicrotask(() => {
      const request = message as { type: string; requestId: string; snapshot?: RuntimeSnapshot };
      if (request.type === 'start') child.emit('message', { type: 'ready', requestId: request.requestId, version: request.snapshot?.version ?? 0, port: 4322 });
      if (request.type === 'apply') child.emit('message', { type: 'applied', requestId: request.requestId, version: request.snapshot?.version ?? 0 });
      if (request.type === 'stop') { child.emit('message', { type: 'stopped', requestId: request.requestId }); child.emit('exit'); }
      callback?.(null);
    });
    return true;
  };
  return child;
}

test('运行中的网关进程意外退出触发 onCrash 且状态为错误', async () => {
  const child = fakeChild();
  let crashes = 0;
  const controller = new GatewayController({ port: 4322, spawn: () => child, onCrash: () => { crashes += 1; } });
  await controller.start(snapshot);
  assert.equal(controller.status().state, 'running');
  child.emit('exit');
  assert.equal(controller.status().state, 'error');
  assert.equal(controller.status().error, '网关进程已退出');
  assert.equal(crashes, 1);
});

test('显式停止与正常回执不触发 onCrash', async () => {
  const child = fakeChild();
  let crashes = 0;
  const controller = new GatewayController({ port: 4322, spawn: () => child, onCrash: () => { crashes += 1; } });
  await controller.start(snapshot);
  await controller.stop();
  assert.equal(controller.status().state, 'stopped');
  assert.equal(crashes, 0);
});
