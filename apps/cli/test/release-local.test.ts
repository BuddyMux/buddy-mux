import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// 隔离构建委托夹具不运行编译器、不复制或链接真实依赖。
test('本机发布与应用构建统一委托 Tauri，保留参数、目录和失败状态', async t => {
  const fixture = await mkdtemp(join(tmpdir(), 'buddymux-release-test-'));
  t.after(() => rm(fixture, { recursive: true, force: true }));
  const source = join(fixture, 'source');
  const scripts = join(source, 'scripts');
  const desktop = join(source, 'apps/desktop');
  const mock = join(desktop, 'node_modules/@tauri-apps/cli');
  await mkdir(scripts, { recursive: true });
  await mkdir(mock, { recursive: true });
  for (const name of ['release-local.mjs', 'build-app.mjs']) {
    await copyFile(new URL(`../../../scripts/${name}`, import.meta.url), join(scripts, name));
  }
  await writeFile(join(mock, 'tauri.js'), `
    process.stdout.write(JSON.stringify({ cwd: process.cwd(), args: process.argv.slice(2) }));
    process.exitCode = Number(process.env.FIXTURE_EXIT_CODE || 0);
  `);
  for (const name of ['release-local.mjs', 'build-app.mjs']) {
    const run = (code: number) => spawnSync(process.execPath, [join(scripts, name), '--debug', '--no-bundle', '--', '--offline', '--locked'], {
      cwd: fixture, encoding: 'utf8', env: { ...process.env, FIXTURE_EXIT_CODE: String(code) },
    });
    const good = run(0);
    assert.equal(good.status, 0, good.stderr);
    assert.deepEqual(JSON.parse(good.stdout), {
      cwd: await realpath(desktop),
      args: ['build', '--ci', '--debug', '--no-bundle', '--', '--offline', '--locked'],
    });
    assert.equal(run(7).status, 7);
  }
  await rm(join(mock, 'tauri.js'));
  assert.equal(spawnSync(process.execPath, [join(scripts, 'release-local.mjs')], { encoding: 'utf8' }).status, 1);
});
