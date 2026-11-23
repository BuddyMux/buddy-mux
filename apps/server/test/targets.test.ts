import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile, symlink, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Repository } from '@buddymux/core/repository';
import { MemoryCredentialStore } from '@buddymux/core/credentials';
import { ManagementService } from '../src/service.ts';
import type { RuntimeSnapshot } from '@buddymux/contracts';

async function setup(t: any) {
  const dir = await mkdtemp(join(tmpdir(), 'buddymux-target-service-'));
  const repo = new Repository(join(dir, 'state.db'));
  const gateway = { value: { state: 'stopped', version: null as number | null, port: 12322, error: null },
    async start(s: RuntimeSnapshot) { this.value = { ...this.value, state: 'running', version: s.version }; },
    async apply(s: RuntimeSnapshot) { this.value = { ...this.value, version: s.version }; },
    async stop() { this.value = { ...this.value, state: 'stopped', version: null }; }, status() { return { ...this.value }; } };
  const service = new ManagementService(repo, new MemoryCredentialStore(), gateway, 'demo', join(dir, 'models.json'), 'isolated-local-token', 'http://127.0.0.1:12345/v1');
  t.after(async () => { repo.close(); await rm(dir, { recursive: true, force: true }); });
  const a = (await service.createProvider({ code: 'A', name: 'A', endpoint: 'http://127.0.0.1:12345/v1' })).providers[0]!;
  const b = (await service.createProvider({ code: 'B', name: 'B', endpoint: 'http://127.0.0.1:12345/v1' })).providers[1]!;
  await service.createRoute({ providerId: a.id, modelCode: 'shared', upstreamModelId: 'org/model', name: 'A' });
  await service.createRoute({ providerId: b.id, modelCode: 'shared', upstreamModelId: 'org/model', name: 'B' });
  return { service, repo, dir, a, b, gateway };
}
const selected = (routeIds: string[]) => ({ mode: 'selected', routeIds });

test('迁移原 WorkBuddy 不读文件；目标保存与分配不写文件或变更网关版本', async t => {
  const { service, dir } = await setup(t);
  const before = service.state();
  assert.equal(before.targets[0]!.id, 'workbuddy-default');
  const state = await service.createTarget({ tool: 'codebuddy-cn', name: 'CN', path: join(dir, 'cn-models.json'), selection: selected([]) });
  assert.equal(state.targets.length, 2);
  assert.deepEqual(state.versions, before.versions);
  await assert.rejects(readFile(join(dir, 'models.json')), { code: 'ENOENT' });
  assert.equal(JSON.stringify(state).includes('isolated-local-token'), false);
});

test('逐目标预览、确认与回执；停用只影响实际分配目标；上游Key不触发重写', async t => {
  const { service, dir, a } = await setup(t);
  const routes = service.state().routes;
  const created = await service.createTarget({ tool: 'codebuddy-cn', name: 'CN', path: join(dir, 'cn-models.json'), selection: selected([routes[1]!.id]) });
  const cn = created.targets.find(x => x.tool === 'codebuddy-cn')!;
  const wbPreview = await service.previewTarget('workbuddy-default', {});
  assert.deepEqual(wbPreview.added, ['A/shared', 'B/shared']);
  await assert.rejects(readFile(join(dir, 'models.json')), { code: 'ENOENT' });
  await service.commitTarget('workbuddy-default', { approvalId: wbPreview.approvalId });
  const cnPreview = await service.previewTarget(cn.id, {});
  await service.commitTarget(cn.id, { approvalId: cnPreview.approvalId });
  const written = JSON.parse(await readFile(cn.path, 'utf8'));
  assert.equal(written.models[0].vendor, 'user');
  assert.equal(written.models[0].id, 'B/shared');
  await service.updateProvider(a.id, { apiKey: 'mock-key' });
  assert.ok(service.state().targets.every(x => !x.needsUpdate));
  await service.updateProvider(a.id, { enabled: false });
  assert.equal(service.state().targets.find(x => x.id === cn.id)!.needsUpdate, false);
  assert.equal(service.state().targets[0]!.needsUpdate, true);
  assert.deepEqual((await service.previewTarget('workbuddy-default', {})).removed, ['A/shared']);
  assert.equal(JSON.parse(await readFile(join(dir, 'models.json'), 'utf8')).models.length, 2);
});

test('预览绑定版本、目标及文件；外部变化或路由变化拒绝旧批准，不泄密', async t => {
  const { service, dir, a } = await setup(t);
  const plan = await service.previewTarget('workbuddy-default', {});
  await service.updateProvider(a.id, { enabled: false });
  await assert.rejects(service.commitTarget('workbuddy-default', { approvalId: plan.approvalId }), { code: 'PREVIEW_EXPIRED' });
  const next = await service.previewTarget('workbuddy-default', {});
  await writeFile(join(dir, 'models.json'), JSON.stringify({ models: [], custom: true }));
  await assert.rejects(service.commitTarget('workbuddy-default', { approvalId: next.approvalId }), { code: 'CONFIG_CHANGED' });
  assert.equal(JSON.parse(await readFile(join(dir, 'models.json'), 'utf8')).custom, true);
  assert.equal(service.state().targets[0]!.receipt, null);
  assert.equal(JSON.stringify(next).includes('isolated-local-token'), false);
});

test('空新目标不建文件；归零必须确认；只停止管理保留文件且不重建旧目标', async t => {
  const { service, repo, dir } = await setup(t);
  const first = await service.previewTarget('workbuddy-default', {});
  await service.commitTarget('workbuddy-default', { approvalId: first.approvalId });
  await service.updateTarget('workbuddy-default', { selection: selected([]) });
  const empty = await service.previewTarget('workbuddy-default', {});
  await assert.rejects(service.commitTarget('workbuddy-default', { approvalId: empty.approvalId }), { code: 'EMPTY_CONFIRMATION_REQUIRED' });
  const fresh = await service.previewTarget('workbuddy-default', {});
  await service.commitTarget('workbuddy-default', { approvalId: fresh.approvalId, confirmEmpty: true });
  assert.equal(JSON.parse(await readFile(join(dir, 'models.json'), 'utf8')).models.length, 0);
  await service.removeTarget('workbuddy-default');
  repo.initializeLegacyTarget(join(dir, 'models.json'));
  assert.equal(service.state().targets.length, 0);
  assert.equal(JSON.parse(await readFile(join(dir, 'models.json'), 'utf8')).models.length, 0);
});

test('demo 不允许指向隔离目录外；路径别名和符号链接不能重复认领', async t => {
  const { service, dir } = await setup(t);
  await assert.rejects(service.createTarget({ tool: 'codebuddy-cn', name: 'bad', path: '/tmp/real-client/models.json', selection: selected([]) }), { code: 'DEMO_PATH_OVERRIDE' });
  await assert.rejects(service.createTarget({ tool: 'codebuddy-cn', name: 'same', path: join(dir, 'models.json'), selection: selected([]) }), { code: 'TARGET_PATH_CONFLICT' });
  await writeFile(join(dir, 'other.json'), '{"models":[]}');
  await symlink(join(dir, 'other.json'), join(dir, 'link.json'));
  await assert.rejects(service.createTarget({ tool: 'codebuddy-cn', name: 'link', path: join(dir, 'link.json'), selection: selected([]) }), { code: 'CONFIG_PATH_UNSAFE' });
});

test('历史托管owner被客户端编辑丢失后，停用和清理均不伪装移除成功', async t => {
  const { service, dir, a } = await setup(t);
  const plan = await service.previewTarget('workbuddy-default', {});
  await service.commitTarget('workbuddy-default', { approvalId: plan.approvalId });
  const path = join(dir, 'models.json');
  const file = JSON.parse(await readFile(path, 'utf8'));
  delete file.models[0].buddyMuxOwner;
  await writeFile(path, JSON.stringify(file));
  await service.updateProvider(a.id, { enabled: false });
  await assert.rejects(service.previewTarget('workbuddy-default', {}), { code: 'CONFIG_CONFLICT' });
  await assert.rejects(service.previewTarget('workbuddy-default', { clear: true }), { code: 'CONFIG_CONFLICT' });
  assert.equal(JSON.parse(await readFile(path, 'utf8')).models.length, 2);
});

test('编辑目标可按revision拒绝过期草稿，保留较新分配', async t => {
  const { service } = await setup(t);
  await service.updateTarget('workbuddy-default', { name: '新名称', expectedRevision: 1 });
  await assert.rejects(service.updateTarget('workbuddy-default', { name: '旧草稿', expectedRevision: 1 }), { code: 'TARGET_CHANGED' });
  assert.equal(service.state().targets[0]!.name, '新名称');
});

test('mac/windows 对尚不存在的末级文件名大小写别名保守拒绝重复认领', async t => {
  if (!['darwin', 'win32'].includes(process.platform)) return;
  const { service, dir } = await setup(t);
  await assert.rejects(service.createTarget({ tool: 'codebuddy-cn', name: 'case-alias', path: join(dir, 'MODELS.json'), selection: selected([]) }), { code: 'TARGET_PATH_CONFLICT' });
});

test('一个目标路径损坏不阻止其他目标；网关等待后目录改变不写入旧位置', async t => {
  const { service, dir, gateway } = await setup(t);
  const created = await service.createTarget({ tool: 'codebuddy-cn', name: 'CN', path: join(dir, 'cn.json'), selection: selected([service.state().routes[0]!.id]) });
  const cn = created.targets.find(target => target.tool === 'codebuddy-cn')!;
  await writeFile(join(dir, 'foreign.json'), '{"models":[]}');
  await symlink(join(dir, 'foreign.json'), join(dir, 'models.json'));
  const independent = await service.previewTarget(cn.id, {});
  await service.commitTarget(cn.id, { approvalId: independent.approvalId });
  assert.equal(JSON.parse(await readFile(cn.path, 'utf8')).models.length, 1);

  const one = join(dir, 'one'); const two = join(dir, 'two');
  await mkdir(one); await mkdir(two);
  const state = await service.createTarget({ tool: 'codebuddy-cn', name: 'moving', path: join(one, 'models.json'), selection: selected([service.state().routes[0]!.id]) });
  const moving = state.targets.find(target => target.name === 'moving')!;
  const plan = await service.previewTarget(moving.id, {});
  await service.startGateway();
  gateway.value.version = 0;
  gateway.apply = async s => {
    await rm(one, { recursive: true });
    await symlink(two, one);
    gateway.value.version = s.version;
  };
  await assert.rejects(service.commitTarget(moving.id, { approvalId: plan.approvalId }), { code: 'PREVIEW_EXPIRED' });
  await assert.rejects(readFile(join(two, 'models.json')), { code: 'ENOENT' });
});
