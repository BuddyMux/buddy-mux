import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMenuTemplate, trayTooltip } from '../src/service-control.mjs';

const actions = { open: () => {}, startGateway: () => {}, stopGateway: () => {}, quit: () => {} };

test('网关运行中：停止可用、启动禁用，菜单不出现 launchd 字样', () => {
  const menu = buildMenuTemplate({ state: 'running', error: null, configurationError: null, port: 12332 }, actions);
  assert.equal(menu[0].label, '网关：运行中');
  assert.equal(menu.find(item => item.label === '停止网关')?.enabled, true);
  assert.equal(menu.find(item => item.label === '启动网关')?.enabled, false);
  assert.equal(menu.find(item => item.label === '退出 BuddyMux')?.click, actions.quit);
  assert.ok(!menu.some(item => /后台服务|bootout|启动后台服务/.test(item.label ?? '')));
});

test('网关已停止/错误：启动可用、停止禁用；切换中两者都禁用', () => {
  const stopped = buildMenuTemplate({ state: 'stopped' }, actions);
  assert.equal(stopped.find(item => item.label === '启动网关')?.enabled, true);
  assert.equal(stopped.find(item => item.label === '停止网关')?.enabled, false);

  const error = buildMenuTemplate({ state: 'error' }, actions);
  assert.equal(error.find(item => item.label === '启动网关')?.enabled, true);

  const starting = buildMenuTemplate({ state: 'starting' }, actions);
  assert.equal(starting.find(item => item.label === '启动网关')?.enabled, false);
  assert.equal(starting.find(item => item.label === '停止网关')?.enabled, false);

  const stopping = buildMenuTemplate({ state: 'stopping' }, actions);
  assert.equal(stopping.find(item => item.label === '启动网关')?.enabled, false);
  assert.equal(stopping.find(item => item.label === '停止网关')?.enabled, false);
});

test('配置错误作为只读状态说明展示，不冒充网关状态', () => {
  const menu = buildMenuTemplate({ state: 'error', configurationError: '凭据不可用' }, actions);
  assert.equal(menu[0].label, '网关：错误');
  assert.equal(menu[1].label, '状态说明：凭据不可用');
  assert.equal(menu[1].enabled, false);
});

test('托盘提示反映网关状态并截断错误原因', () => {
  assert.equal(trayTooltip({ state: 'running' }), 'BuddyMux：网关：运行中');
  const long = 'x'.repeat(120);
  const tip = trayTooltip({ state: 'error', error: long });
  assert.ok(tip.startsWith('BuddyMux：网关：错误（'));
  assert.equal(tip.length < 90, true);
});

test('未知状态不崩溃，启动/停止均禁用', () => {
  const menu = buildMenuTemplate({ state: 'unknown' }, actions);
  assert.equal(menu[0].label, '网关：未知');
  assert.equal(menu.find(item => item.label === '启动网关')?.enabled, false);
  assert.equal(menu.find(item => item.label === '停止网关')?.enabled, false);
});
