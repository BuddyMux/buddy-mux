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
  Object.defineProperty(child, 'send', { value: (message: unknown, callback?: (error: Error | null) => void) => {
    queueMicrotask(() => {
      const request = message as { type: string; requestId: string; snapshot?: RuntimeSnapshot };
      if (request.type === 'start') child.emit('message', { type: 'ready', requestId: request.requestId, version: request.snapshot?.version ?? 0, port: 12322 });
      if (request.type === 'apply') child.emit('message', { type: 'applied', requestId: request.requestId, version: request.snapshot?.version ?? 0 });
      if (request.type === 'stop') { child.emit('message', { type: 'stopped', requestId: request.requestId }); child.emit('exit'); }
      callback?.(null);
    });
    return true;
  } });
  return child;
}

test('运行中的网关进程意外退出触发 onCrash 且状态为错误', async () => {
  const child = fakeChild();
  let crashes = 0;
  const controller = new GatewayController({ port: 12322, spawn: () => child, onCrash: () => { crashes += 1; } });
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
  const controller = new GatewayController({ port: 12322, spawn: () => child, onCrash: () => { crashes += 1; } });
  await controller.start(snapshot);
  await controller.stop();
  assert.equal(controller.status().state, 'stopped');
  assert.equal(crashes, 0);
});

test('状态变化按序推送 onStateChange：starting→running→stopping→stopped，无变化不推送', async () => {
  const child = fakeChild();
  const events: string[] = [];
  const controller = new GatewayController({ port: 12322, spawn: () => child, onStateChange: status => { events.push(status.state); } });
  await controller.start(snapshot);
  await controller.stop();
  assert.deepEqual(events, ['starting', 'running', 'stopping', 'stopped']);
  // 无变化的重复赋值不推送：直接再次 stop（无子进程分支同值不再通知）。
  await controller.stop();
  assert.deepEqual(events, ['starting', 'running', 'stopping', 'stopped']);
});

test('监听方抛异常被隔离，不影响网关操作结果；setOnStateChange 可动态注册注销', async () => {
  const child = fakeChild();
  let observed = 0;
  const controller = new GatewayController({ port: 12322, spawn: () => child, onStateChange: () => { throw new Error('listener boom'); } });
  controller.setOnStateChange(status => { observed += 1; if (status.state === 'running') throw new Error('registered boom'); });
  await controller.start(snapshot);
  await controller.stop();
  assert.equal(controller.status().state, 'stopped');
  assert.ok(observed >= 4);
});
