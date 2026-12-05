import test from 'node:test';
import assert from 'node:assert/strict';
import { parseAppState } from '../src/api.ts';

const state = { mode: 'demo', providers: [], routes: [], targets: [], versions: { saved: 1, applied: null, synced: null }, gateway: { state: 'stopped', version: null, port: 3210, error: null }, workbuddy: { path: '/tmp/buddymux/config.json', lastBackup: null, lastError: null, clientRefresh: 'unverified' }, lastError: null };

test('空配置仅在完整状态回执时接受，缺字段和带秘密Provider拒绝进入界面', () => {
  assert.deepEqual(parseAppState(state), state);
  assert.throws(() => parseAppState({}), /状态响应/);
  assert.throws(() => parseAppState({ ...state, versions: { saved: -1, applied: null, synced: null } }), /状态响应/);
  assert.throws(() => parseAppState({ ...state, providers: [{ id: 'p1', code: 'A', name: '上游', endpoint: 'http://127.0.0.1/v1', enabled: true, hasCredentials: true, headerNames: [], credentialRef: 'do-not-render' }] }), /状态响应/);
});

test('状态回执使用补齐后的能力与开关而非原始部分对象', () => {
  const route = { id: 'r1', providerId: 'p1', modelCode: 'model', upstreamModelId: 'model', name: '模型', alias: 'A/model', capabilities: { tools: false }, capabilitySources: { tools: 'upstream' } };
  const [parsed] = parseAppState({ ...state, routes: [route] }).routes;
  assert.deepEqual(parsed.capabilities.inputModalities, ['text']);
  assert.deepEqual(parsed.capabilitySources, { tools: 'upstream' });
  assert.equal(parsed.capabilities.tools, false);
  assert.equal(parsed.enabled, true);
});
