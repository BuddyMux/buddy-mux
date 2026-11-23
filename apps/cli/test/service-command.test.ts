import test from 'node:test';
import assert from 'node:assert/strict';
import { buildLaunchdPlist, planServiceInstall } from '../src/service.ts';

const base = {
  platform: 'darwin' as NodeJS.Platform,
  home: '/Users/demo',
  uid: 501,
  entry: '/opt/buddymux/build/apps/cli/src/index.js',
  node: '/usr/local/bin/node',
  dataDirectory: '/Users/demo/Library/Application Support/BuddyMux',
};

test('service install 计划：仅 macOS、仅编译产物、默认不登录自启', () => {
  assert.throws(() => planServiceInstall({ ...base, platform: 'linux' }), /只支持 macOS/);
  assert.throws(() => planServiceInstall({ ...base, entry: '/repo/apps/cli/src/index.ts' }), /发布包/);
  const plan = planServiceInstall(base);
  assert.equal(plan.label, 'com.buddymux.management');
  assert.equal(plan.plistPath, '/Users/demo/Library/LaunchAgents/com.buddymux.management.plist');
  assert.equal(plan.runAtLoad, false);
  assert.equal(plan.throttleInterval, 15);
  assert.equal(plan.guiTarget, 'gui/501');
  assert.ok(plan.logDirectory.endsWith('/logs'));
  assert.deepEqual(plan.programArguments, [base.node, base.entry, 'start', '--production']);
});

test('service install 计划：自启与端口透传', () => {
  const plan = planServiceInstall({ ...base, autostart: true, port: 4331, gatewayPort: 4332 });
  assert.equal(plan.runAtLoad, true);
  assert.deepEqual(plan.programArguments, [base.node, base.entry, 'start', '--production', '--port', '4331', '--gateway-port', '4332']);
});

test('launchd plist：异常退出才重启、RunAtLoad 随自启、XML 转义特殊字符', () => {
  const plan = planServiceInstall({ ...base, autostart: true, dataDirectory: '/Users/a & b <demo>/BuddyMux' });
  const plist = buildLaunchdPlist(plan);
  assert.match(plist, /<key>Label<\/key>\s*\n\s*<string>com\.buddymux\.management<\/string>/);
  assert.match(plist, /<key>RunAtLoad<\/key>\s*\n\s*<true\/>/);
  assert.match(plist, /<key>KeepAlive<\/key>\s*\n\s*<dict>\s*\n\s*<key>SuccessfulExit<\/key>\s*\n\s*<false\/>/);
  assert.match(plist, /<key>ThrottleInterval<\/key>\s*\n\s*<integer>15<\/integer>/);
  assert.ok(plist.includes('/Users/a &amp; b &lt;demo&gt;/BuddyMux/logs/service.out.log'));
  assert.ok(!plist.includes('/Users/a & b <demo>'));
  const plain = buildLaunchdPlist(planServiceInstall(base));
  assert.match(plain, /<key>RunAtLoad<\/key>\s*\n\s*<false\/>/);
  assert.ok(plain.includes('/Users/demo/Library/Application Support/BuddyMux/logs/service.err.log'));
});
