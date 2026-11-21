import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';

const workspaces = ['apps/cli', 'apps/server', 'apps/gateway', 'packages/contracts', 'packages/core', 'packages/workbuddy-adapter'];
const dependencies = [['commander', 'apps/cli'], ['fastify', 'apps/server'], ['@fastify/static', 'apps/server'], ['@napi-rs/keyring', 'packages/core'], ['zod', 'packages/contracts']];

async function put(path: string, content: string) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, content);
}
async function link(path: string, target: string) {
  await mkdir(dirname(path), { recursive: true });
  await symlink(relative(dirname(path), target), path, 'dir');
}

test('本机发布包可移出源码目录，失败不覆盖已有版本或污染构建目录', { skip: process.platform === 'win32' }, async t => {
  const fixture = await mkdtemp(join(tmpdir(), 'buddymux-release-test-'));
  t.after(() => rm(fixture, { recursive: true, force: true }));
  const source = join(fixture, 'source');
  const releases = join(fixture, 'releases');
  const manifest = JSON.stringify({ version: '0.1.0', type: 'module' });
  await put(join(source, 'package.json'), manifest);
  for (const area of ['build', 'apps/web/dist']) await put(join(source, area, 'sentinel'), 'existing');
  for (const workspace of workspaces) await put(join(source, workspace, 'package.json'), manifest);

  // Exercise the real assembler, but use synthetic compiler commands and packages (no installs or app builds).
  const cli = `import { marker } from 'commander';
    if (marker !== 42) process.exit(1);
    if (!process.argv.includes('--help')) process.stdout.write('fixture-start');`;
  const prelude = `import { mkdirSync, writeFileSync } from 'node:fs';
    import { join } from 'node:path';
    const out = process.argv[process.argv.indexOf('--outDir') + 1];`;
  await put(join(source, 'node_modules/typescript/bin/tsc'), `${prelude}
    if (process.env.FAIL_FIXTURE_COMPILER) process.exit(7);
    for (const workspace of ${JSON.stringify(workspaces)}) {
      const path = join(out, workspace, 'src');
      mkdirSync(path, { recursive: true });
      writeFileSync(join(path, 'index.js'), workspace === 'apps/cli' ? ${JSON.stringify(cli)} : '');
    }`);
  await put(join(source, 'apps/web/node_modules/vite/bin/vite.js'), `${prelude}
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, 'index.html'), 'fixture');`);

  const store = join(source, 'node_modules/.pnpm');
  for (const [name, workspace] of dependencies) {
    const installed = join(store, `${name.replace('/', '+')}@fixture`, 'node_modules', name);
    await put(join(installed, 'package.json'), JSON.stringify({ type: 'module', exports: './index.js' }));
    await put(join(installed, 'index.js'), 'export const marker = 42;');
    await link(join(source, workspace, 'node_modules', name), installed);
  }
  await link(join(store, 'node_modules/@buddymux/cli'), join(source, 'apps/cli'));
  const script = join(source, 'scripts/release-local.mjs');
  await mkdir(dirname(script));
  await copyFile(new URL('../../../scripts/release-local.mjs', import.meta.url), script);
  const run = (failCompiler = false) => spawnSync(process.execPath, [script], {
    cwd: fixture, encoding: 'utf8', env: { ...process.env, BUDDYMUX_RELEASES_DIR: releases, FAIL_FIXTURE_COMPILER: failCompiler ? '1' : '' },
  });

  const good = run();
  assert.equal(good.status, 0, good.stderr);
  const published = await readdir(releases);
  assert.equal(published.length, 1);
  assert.match(published[0], /^buddymux-/);
  const release = join(releases, published[0]);
  for (const [name] of dependencies) {
    assert.ok((await realpath(join(release, 'node_modules', name))).startsWith(join(await realpath(release), 'node_modules/.pnpm') + '/'));
  }
  assert.equal(run(true).status, 1);
  assert.deepEqual(await readdir(releases), published);
  await link(join(store, 'node_modules/invalid-link'), join(source, 'apps/cli'));
  const bad = run();
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /不可迁移或失效的链接/);
  assert.deepEqual(await readdir(releases), published);
  for (const area of ['build', 'apps/web/dist']) assert.equal(await readFile(join(source, area, 'sentinel'), 'utf8'), 'existing');

  const moved = join(fixture, 'detached');
  await rename(release, moved);
  await rename(source, join(fixture, 'unavailable-source'));
  const boot = spawnSync(join(moved, 'start'), ['--demo'], { cwd: fixture, encoding: 'utf8' });
  assert.equal(boot.status, 0, boot.stderr);
  assert.equal(boot.stdout, 'fixture-start');
});
