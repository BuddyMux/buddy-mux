import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Repository } from '@buddymux/core/repository';
import { MemoryCredentialStore } from '@buddymux/core/credentials';
import type { RuntimeSnapshot } from '@buddymux/contracts';
import { ManagementService } from '../src/service.ts';

const provider = { code: 'A', name: '样例 A', endpoint: 'http://127.0.0.1:12345/v1', apiKey: 'upstream-secret' };

class Gateway {
  value = { state: 'stopped', version: null as number | null, port: 12322, error: null as string | null };
  fail = false;
  calls: Array<{ method: 'start' | 'apply'; snapshot: RuntimeSnapshot }> = [];
  private async change(method: 'start' | 'apply', snapshot: RuntimeSnapshot) {
    this.calls.push({ method, snapshot });
    if (this.fail) {
      this.value = { ...this.value, state: 'error', version: null, error: 'secret-upstream-error' };
      throw new Error('secret-upstream-error');
    }
    this.value = { ...this.value, state: 'running', version: snapshot.version, error: null };
  }
  async start(snapshot: RuntimeSnapshot) { await this.change('start', snapshot); }
  async apply(snapshot: RuntimeSnapshot) { await this.change('apply', snapshot); }
  async stop() { this.value = { ...this.value, state: 'stopped', version: null, error: null }; }
  status() { return { ...this.value }; }
}

type Options = ConstructorParameters<typeof ManagementService>[7];

async function setup(t: any, options?: Options) {
  const dir = await mkdtemp(join(tmpdir(), 'buddymux-crash-'));
  const repo = new Repository(join(dir, 'state.db'));
  const store = new MemoryCredentialStore();
  const gateway = new Gateway();
  const service = new ManagementService(repo, store, gateway, 'real', join(dir, 'models.json'), 'fixture-token', 'http://127.0.0.1:12345/v1', options);
  t.after(async () => { repo.close(); await rm(dir, { recursive: true, force: true }); });
  return { service, repo, store, gateway, dir };
}

/** 建立恢复点（apply）并按真实路径显式启动网关；与生产一致地解除恢复抑制。 */
async function runningService(t: any, options?: Options) {
  const context = await setup(t, options);
  await context.service.createProvider(provider);
  await context.service.applyGateway();
  await context.service.startGateway();
  return context;
}

/** 模拟控制器在网关运行中意外退出时设置的状态与回调。 */
function crash(gateway: Gateway) {
  gateway.value = { state: 'error', version: null, port: 12322, error: '网关进程已退出' };
}

function waitFor(condition: () => boolean, timeoutMs = 2000): Promise<void> {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const tick = () => {
      if (condition()) return resolve();
      if (Date.now() - started > timeoutMs) return reject(new Error('等待自动恢复超时'));
      setTimeout(tick, 5);
    };
    tick();
  });
}

test('运行中网关意外退出后按恢复点自动恢复', async t => {
  const { service, repo, gateway } = await runningService(t, { crashRecovery: { baseDelayMs: 1 } });
  crash(gateway);
  service.handleGatewayCrash();
  await waitFor(() => gateway.value.state === 'running');
  assert.equal(gateway.calls.at(-1)?.method, 'start');
  assert.equal(gateway.calls.at(-1)?.snapshot.version, 1);
  assert.equal(repo.versions().applied, 1);
  assert.equal(service.state().gateway.configurationError, null);
});

test('连续崩溃最多自动恢复 3 次；显式启动重置计数', async t => {
  const { service, gateway } = await runningService(t, { crashRecovery: { baseDelayMs: 1 } });
  gateway.fail = true;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    crash(gateway);
    service.handleGatewayCrash();
    await waitFor(() => gateway.calls.length === 3 + attempt);
  }
  crash(gateway);
  service.handleGatewayCrash();
  await new Promise(resolve => setTimeout(resolve, 40));
  assert.equal(gateway.calls.length, 5, '达到限次后不再自动恢复');
  gateway.fail = false;
  await service.startGateway();
  assert.equal(gateway.calls.length, 6);
  crash(gateway);
  service.handleGatewayCrash();
  await waitFor(() => gateway.value.state === 'running');
  assert.equal(gateway.calls.length, 7, '显式启动后限次计数已重置');
});

test('用户主动停止后意外退出不触发自动恢复', async t => {
  const { service, repo, gateway } = await runningService(t, { crashRecovery: { baseDelayMs: 1 } });
  await service.stopGateway();
  assert.equal(repo.gatewayDesired(), 'stopped');
  crash(gateway);
  service.handleGatewayCrash();
  await new Promise(resolve => setTimeout(resolve, 40));
  assert.equal(gateway.calls.length, 2, '只有应用与显式启动那两次');
});

test('服务重启后按持久化期望状态决定恢复行为', async t => {
  const first = await runningService(t);
  await first.service.stopGateway();
  assert.equal(first.repo.gatewayDesired(), 'stopped');
  // 新服务实例（模拟 launchd 重新拉起）：期望状态来自持久化，主动停止后不擅自恢复。
  const secondGateway = new Gateway();
  const second = new ManagementService(first.repo, first.store, secondGateway, 'real', join(first.dir, 'models.json'), 'fixture-token', 'http://127.0.0.1:12345/v1');
  const state = await second.restoreGateway();
  assert.equal(secondGateway.calls.length, 0);
  assert.equal(state.gateway.state, 'stopped');
  assert.equal(state.gateway.configurationError, null);
  await second.startGateway();
  assert.equal(secondGateway.calls.length, 1);
  assert.equal(secondGateway.calls[0].snapshot.version, 1);
  assert.equal(first.repo.gatewayDesired(), 'running');
  // 第三个实例：期望状态 running → 按恢复点自动恢复。
  const thirdGateway = new Gateway();
  const third = new ManagementService(first.repo, first.store, thirdGateway, 'real', join(first.dir, 'models.json'), 'fixture-token', 'http://127.0.0.1:12345/v1');
  await third.restoreGateway();
  assert.equal(thirdGateway.calls.length, 1);
  assert.equal(thirdGateway.calls[0].method, 'start');
  assert.equal(thirdGateway.calls[0].snapshot.version, 1);
});

test('干净关停整个服务不视为放弃网关，期望状态保留', async t => {
  const { service, repo, store, dir } = await runningService(t);
  await service.stopGateway('shutdown');
  assert.equal(repo.gatewayDesired(), 'running', '关停不改期望状态；显式启动过的网关在服务重启后按恢复点恢复');
  // 期望状态未设置时沿用既有行为：有恢复点即恢复。
  const gateway2 = new Gateway();
  const second = new ManagementService(repo, store, gateway2, 'real', join(dir, 'models.json'), 'fixture-token', 'http://127.0.0.1:12345/v1');
  await second.restoreGateway();
  assert.equal(gateway2.calls.length, 1);
});
