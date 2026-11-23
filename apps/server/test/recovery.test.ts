import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { RuntimeSnapshot } from '@buddymux/contracts';
import { Repository } from '@buddymux/core/repository';
import { MemoryCredentialStore } from '@buddymux/core/credentials';
import { ManagementService } from '../src/service.ts';

const provider = { code: 'A', name: '样例 A', endpoint: 'http://127.0.0.1:12345/v1', apiKey: 'upstream-secret' };
const route = (providerId: string) => ({ providerId, modelCode: 'gpt-6.2-sol', upstreamModelId: 'org/model', name: '演示模型' });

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

async function setup(t: any, mode: 'real' | 'demo' = 'real') {
  const dir = await mkdtemp(join(tmpdir(), 'buddymux-recovery-'));
  const repo = new Repository(join(dir, 'state.db'));
  const gateway = new Gateway();
  const service = new ManagementService(repo, new MemoryCredentialStore(), gateway, mode, join(dir, 'models.json'), 'fixture-token', 'http://127.0.0.1:12345/v1');
  t.after(async () => { repo.close(); await rm(dir, { recursive: true, force: true }); });
  return { service, repo, gateway, dir };
}

test('成功应用后恢复点记录版本与完整定义', async t => {
  const { service, repo } = await setup(t);
  await service.createProvider(provider);
  await service.createRoute(route(service.state().providers[0].id));
  await service.applyGateway();
  const point = repo.restorePoint();
  assert.equal(point?.version, repo.versions().saved);
  assert.deepEqual(point?.definitions, repo.definitions());
});

test('运行中保存自动应用失败保留既有恢复点', async t => {
  const { service, repo, gateway } = await setup(t);
  await service.createProvider(provider);
  await service.applyGateway();
  const before = repo.restorePoint();
  gateway.fail = true;
  const saved = await service.createRoute(route(service.state().providers[0].id));
  assert.equal(saved.versions.saved, 2);
  assert.ok(saved.gateway.configurationError);
  assert.deepEqual(repo.restorePoint(), before);
  assert.equal(repo.versions().applied, 1);
});

test('真实模式无恢复点时显式启动用最新保存配置拉起网关', async t => {
  const { service, gateway, repo } = await setup(t);
  await service.createProvider(provider);
  const state = await service.startGateway();
  assert.equal(gateway.calls.length, 1);
  assert.equal(gateway.calls[0].method, 'start');
  assert.equal(gateway.calls[0].snapshot.version, 1);
  assert.equal(state.gateway.state, 'running');
  assert.equal(state.versions.applied, 1);
  // 成功启动即建立恢复点，后续重启走恢复语义。
  assert.equal(repo.restorePoint()?.version, 1);
});

test('真实模式无恢复点时启动恢复用最新保存配置拉起网关', async t => {
  const { service, gateway } = await setup(t);
  await service.createProvider(provider);
  const state = await service.restoreGateway();
  assert.equal(gateway.calls.length, 1);
  assert.equal(gateway.calls[0].method, 'start');
  assert.equal(state.gateway.state, 'running');
  assert.equal(state.versions.applied, 1);
  assert.equal(state.gateway.configurationError, null);
});

test('恢复点损坏或结构无效按缺失处理；insert 路径 CHECK 拦截非法 JSON', async t => {
  const { service, repo, gateway, dir } = await setup(t);
  await service.createProvider(provider);
  await service.applyGateway();
  await service.stopGateway();
  // 期望状态已被 stopGateway 持久化为 stopped；显式改为 running 才能走到恢复点读取分支。
  repo.setGatewayDesired('running');
  const connection = new DatabaseSync(join(dir, 'state.db'));
  try {
    connection.exec(String.raw`INSERT INTO restore_point VALUES(1, 1, 'not-json')`);
    assert.fail('非法 JSON 应被 CHECK 约束拒绝');
  } catch (error) {
    assert.match(String((error as Error).message), /json_valid/);
  }
  connection.exec(String.raw`DROP TABLE restore_point; CREATE TABLE restore_point (id INTEGER PRIMARY KEY CHECK(id=1), version INTEGER NOT NULL, definitions TEXT NOT NULL); INSERT INTO restore_point VALUES(1, 1, 'not-json')`);
  connection.close();
  assert.equal(repo.restorePoint(), null);
  const callsBefore = gateway.calls.length;
  const state = await service.restoreGateway();
  // 损坏按缺失处理：无恢复点 → 用最新保存配置拉起网关，不致命。
  assert.equal(gateway.calls.length, callsBefore + 1);
  assert.equal(gateway.calls.at(-1)?.method, 'start');
  assert.equal(state.gateway.state, 'running');
  assert.equal(state.gateway.configurationError, null);
});

test('启动恢复使用恢复点版本与定义，不拿最新保存冒充', async t => {
  const { service, repo, gateway } = await setup(t);
  await service.createProvider(provider);
  await service.applyGateway();
  gateway.fail = true;
  await service.createRoute(route(service.state().providers[0].id));
  gateway.fail = false;
  const state = await service.restoreGateway();
  const last = gateway.calls.at(-1);
  assert.equal(last?.method, 'start');
  assert.equal(last?.snapshot.version, 1);
  assert.equal(last?.snapshot.routes.length, 0);
  assert.equal(state.versions.applied, 1);
  assert.equal(repo.versions().saved, 2);
  assert.equal(state.gateway.configurationError, null);
});

test('真实模式显式启动总是加载最新保存配置并更新恢复点', async t => {
  const { service, repo, gateway } = await setup(t);
  await service.createProvider(provider);
  await service.applyGateway();
  await service.stopGateway();
  // 网关停止时保存：没有运行中的子进程可应用，但保存成功；下次显式启动必须加载它。
  await service.createRoute(route(service.state().providers[0].id));
  assert.equal(repo.versions().saved, 2);
  assert.equal(repo.restorePoint()?.version, 1);
  const state = await service.startGateway();
  const last = gateway.calls.at(-1);
  assert.equal(last?.method, 'start');
  assert.equal(last?.snapshot.version, 2);
  assert.equal(last?.snapshot.routes.length, 1);
  assert.equal(state.versions.applied, 2);
  assert.equal(repo.restorePoint()?.version, 2);
});

test('恢复失败报告原因且不改变恢复点与 applied', async t => {
  const { service, repo, gateway } = await setup(t);
  await service.createProvider(provider);
  await service.applyGateway();
  gateway.fail = true;
  await assert.rejects(service.restoreGateway(), error => !String(error).includes('secret-upstream-error'));
  assert.ok(service.state().gateway.configurationError);
  assert.equal(repo.restorePoint()?.version, 1);
  assert.equal(repo.versions().applied, 1);
  assert.equal(gateway.calls.length, 2);
  assert.equal(gateway.calls.at(-1)?.method, 'start');
});

test('无恢复点时应用最新保存，演示模式保持开箱即用', async t => {
  const { service } = await setup(t, 'demo');
  await service.createProvider(provider);
  const state = await service.startGateway();
  assert.equal(state.gateway.state, 'running');
  assert.equal(state.versions.applied, state.versions.saved);
});
