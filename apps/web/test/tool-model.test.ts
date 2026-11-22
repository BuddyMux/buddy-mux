import test from 'node:test';
import assert from 'node:assert/strict';
import { assignmentChanges, assignedRoutes, desiredRoutes, ownershipConflictGuidance, ownershipConflictReason, removalImpacts, serializeTargetDraft, targetDraft, targetLabel, type PublicTarget } from '../src/tool-model.ts';

const routes = [
  { id: 'r1', providerId: 'p1', enabled: true },
  { id: 'r2', providerId: 'p1', enabled: false },
  { id: 'r3', providerId: 'p2', enabled: true },
];
const providers = [{ id: 'p1', enabled: true }, { id: 'p2', enabled: false }];
function target(patch: Partial<PublicTarget> = {}): PublicTarget {
  return {
    id: 't1', name: '日用配置', tool: 'workbuddy', path: '/fixture/models.json', revision: 1,
    selection: { mode: 'all', routeIds: [] },
    receipt: { projectionHash: 'hash', models: [{ id: 'A/one', providerId: 'p1' }, { id: 'B/two', providerId: 'p2' }], writtenAt: '2026-11-21T00:00:00Z', backupPath: null },
    legacySyncedVersion: null, desiredModels: [{ id: 'A/one', providerId: 'p1' }], needsUpdate: true, lastError: null, clientRefresh: 'unverified',
    ...patch,
  };
}

test('归属原因明确区分，解决指引不诱导全删或手工伪造 owner', () => {
  assert.match(ownershipConflictReason('missing_owner'), /缺少.*归属标记/);
  assert.match(ownershipConflictReason('different_owner'), /其他 BuddyMux 实例/);
  assert.match(ownershipConflictReason('invalid_owner'), /格式异常/);
  const duplicate = ownershipConflictGuidance('duplicate_id', false).join(' ');
  assert.match(duplicate, /先备份/);
  assert.match(duplicate, /不需要删除全部自定义模型/);
  assert.match(duplicate, /不要手工补写归属标记/);
  assert.match(duplicate, /取消分配/);
  assert.match(duplicate, /仅.*移除列表里的模型/);
  const history = ownershipConflictGuidance('managed_history', false).join(' ');
  assert.match(history, /仅停止管理/);
  assert.doesNotMatch(history, /取消分配/);
  const clear = ownershipConflictGuidance('managed_history', true).join(' ');
  assert.match(clear, /核对备份与条目来源/);
  assert.match(clear, /确认可删除后仅.*手动移除列表里的冲突模型.*重新预览清理/);
  assert.doesNotMatch(clear, /取消分配/);
});

test('新增目标默认自选且为空，不悄悄分配所有路由', () => {
  assert.deepEqual(targetDraft(), { name: '', tool: 'workbuddy', path: '', selection: { mode: 'selected', routeIds: [] } });
});

test('显式全部模式跟随新增，且不把停用状态当作取消分配', () => {
  const selection = { mode: 'all' as const, routeIds: [] };
  assert.deepEqual(assignedRoutes(routes, selection), routes);
  assert.equal(assignedRoutes([...routes, { id: 'r4', providerId: 'p1', enabled: true }], selection).length, 4);
  assert.deepEqual(desiredRoutes(routes, providers, selection).map(route => route.id), ['r1']);
});

test('自选只跟随稳定route id，已停用分配仍保留', () => {
  const selection = { mode: 'selected' as const, routeIds: ['r2', 'r3'] };
  assert.deepEqual(assignedRoutes(routes, selection).map(route => route.id), ['r2', 'r3']);
  assert.deepEqual(desiredRoutes(routes, providers, selection), []);
  assert.deepEqual(selection.routeIds, ['r2', 'r3']);
});

test('编辑草稿不污染服务端对象，全部模式序列化清除无效自选列表', () => {
  const original = target({ selection: { mode: 'selected', routeIds: ['r2'] } });
  const draft = targetDraft(original);
  draft.selection.routeIds.push('r1');
  assert.deepEqual(original.selection.routeIds, ['r2']);
  assert.deepEqual(serializeTargetDraft({ ...draft, name: '  名称  ', selection: { mode: 'all', routeIds: ['r2'] } }), { name: '名称', tool: 'workbuddy', path: '/fixture/models.json', selection: { mode: 'all', routeIds: [] } });
});

test('自选序列化去重但保留已禁用或暂时缺失的route id', () => {
  const draft = targetDraft();
  draft.selection.routeIds = ['r2', 'gone', 'r2'];
  assert.deepEqual(serializeTargetDraft(draft).selection.routeIds, ['r2', 'gone']);
});

test('待移除只根据真实receipt和desiredModels计算，不使用全局版本或分配数', () => {
  assert.deepEqual(removalImpacts([target()]), [{ targetId: 't1', name: '日用配置', tool: 'workbuddy', path: '/fixture/models.json', modelIds: ['B/two'], count: 1 }]);
  assert.deepEqual(removalImpacts([target({ desiredModels: target().receipt!.models })]), []);
});

test('Provider停用前可预告其已写入模型，兼顾已有待移除项并去重', () => {
  assert.deepEqual(removalImpacts([target()], ['p1', 'p2'])[0]?.modelIds, ['A/one', 'B/two']);
  assert.equal(removalImpacts([target()], ['p1', 'p2'])[0]?.count, 2);
});

test('历史同步缺少receipt时数量未知，不伪造条目或零', () => {
  const unknown = removalImpacts([target({ receipt: null, legacySyncedVersion: 7 })]);
  assert.equal(unknown[0]?.count, null);
  assert.equal(unknown[0]?.modelIds, null);
  assert.deepEqual(removalImpacts([target({ receipt: null, legacySyncedVersion: null })]), []);
});

test('分配仅提交用户相对冻结草稿改变的目标，用旧revision防止轮询替旧意图背书', () => {
  const baseline = [
    { id: 't1', selected: false, revision: 1, routeIds: ['other'], mode: 'selected' as const },
    { id: 't2', selected: false, revision: 3, routeIds: [], mode: 'selected' as const },
  ];
  // Another session may assign the same route to t2. It is not a user change in this frozen draft.
  assert.deepEqual(assignmentChanges(baseline, ['t1'], 'r1'), [{ targetId: 't1', expectedRevision: 1, selected: true, selection: { mode: 'selected', routeIds: ['other', 'r1'] } }]);
  assert.equal(baseline[0]!.revision, 1);
});

test('已确认空receipt不同于未知，目标标签明确工具与具名目标', () => {
  assert.deepEqual(removalImpacts([target({ receipt: { ...target().receipt!, models: [] } })], ['p1']), []);
  assert.equal(targetLabel(target()), 'WorkBuddy · 日用配置');
  assert.equal(targetLabel(target({ tool: 'codebuddy-cn', name: '国内IDE' })), 'CodeBuddy 国内版 · 国内IDE');
});
