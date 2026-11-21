import { execFileSync } from 'node:child_process';
import { cp, mkdir, readFile, readlink, lstat, symlink, writeFile, chmod, rm } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const releasesRoot = process.env.BUDDYMUX_RELEASES_DIR
  ? resolve(process.env.BUDDYMUX_RELEASES_DIR)
  : join(root, 'releases');
const now = new Date();
const pad = value => String(value).padStart(2, '0');
const timestamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
const target = join(releasesRoot, `buddymux-${timestamp}`);
const buildDir = join(root, 'build');

async function linkDependency(name, sourceRelative) {
  const source = join(root, sourceRelative);
  const targetPath = join(target, 'node_modules', name);
  await mkdir(dirname(targetPath), { recursive: true });
  const info = await lstat(source);
  if (info.isSymbolicLink()) {
    const linkTarget = await readlink(source);
    const absolute = resolve(dirname(source), linkTarget);
    await symlink(relative(dirname(targetPath), absolute), targetPath, 'dir');
    return;
  }
  await cp(source, targetPath, { recursive: true, verbatimSymlinks: true });
}

async function writeReleaseManifest(sourceRelative, entry) {
  const source = JSON.parse(await readFile(join(root, sourceRelative, 'package.json'), 'utf8'));
  const manifest = {
    name: source.name,
    version: source.version,
    private: true,
    type: 'module',
    exports: entry === null ? undefined : { '.': `./${entry}`, './*': `./src/*.js` },
    dependencies: Object.fromEntries(Object.entries(source.dependencies ?? {}).filter(([key]) => !key.startsWith('@buddymux/'))),
  };
  if (!manifest.exports) delete manifest.exports;
  if (!Object.keys(manifest.dependencies).length) delete manifest.dependencies;
  const destination = join(target, 'build', sourceRelative, 'package.json');
  await mkdir(dirname(destination), { recursive: true });
  await writeFile(destination, `${JSON.stringify(manifest, null, 2)}\n`);
}

async function main() {
  await rm(buildDir, { recursive: true, force: true });
  execFileSync('pnpm', ['--filter', '@buddymux/web', 'build'], { cwd: root, stdio: 'inherit' });
  execFileSync(process.execPath, [join(root, 'node_modules/typescript/bin/tsc'), '-p', join(root, 'tsconfig.release.json')], { cwd: root, stdio: 'inherit' });

  await mkdir(target, { recursive: true });
  await cp(join(root, 'build'), join(target, 'build'), { recursive: true, force: true, verbatimSymlinks: true });
  await cp(join(root, 'apps/web/dist'), join(target, 'build/apps/web/dist'), { recursive: true, force: true, verbatimSymlinks: true });
  await cp(join(root, 'node_modules/.pnpm'), join(target, 'node_modules/.pnpm'), { recursive: true, force: true, verbatimSymlinks: true });

  await writeReleaseManifest('apps/cli', null);
  await writeReleaseManifest('apps/server', 'src/index.js');
  await writeReleaseManifest('apps/gateway', 'src/app.js');
  await writeReleaseManifest('packages/contracts', 'src/index.js');
  await writeReleaseManifest('packages/core', 'src/index.js');
  await writeReleaseManifest('packages/workbuddy-adapter', 'src/index.js');

  for (const [name, source] of [
    ['@buddymux/cli', 'apps/cli'],
    ['@buddymux/server', 'apps/server'],
    ['@buddymux/gateway', 'apps/gateway'],
    ['@buddymux/contracts', 'packages/contracts'],
    ['@buddymux/core', 'packages/core'],
    ['@buddymux/workbuddy-adapter', 'packages/workbuddy-adapter'],
  ]) {
    const linkPath = join(target, 'node_modules', name);
    const packageDir = join(target, 'build', source);
    await mkdir(dirname(linkPath), { recursive: true });
    await symlink(relative(dirname(linkPath), packageDir), linkPath, 'dir');
  }

  await linkDependency('commander', 'apps/cli/node_modules/commander');
  await linkDependency('fastify', 'apps/server/node_modules/fastify');
  await linkDependency('@fastify/static', 'apps/server/node_modules/@fastify/static');
  await linkDependency('@napi-rs/keyring', 'packages/core/node_modules/@napi-rs/keyring');
  await linkDependency('zod', 'packages/contracts/node_modules/zod');

  const packageJson = {
    name: 'buddymux-local-release',
    version: JSON.parse(await readFile(join(root, 'package.json'), 'utf8')).version,
    private: true,
    type: 'module',
    scripts: { start: 'node build/apps/cli/src/index.js start --production' },
  };
  await writeFile(join(target, 'package.json'), `${JSON.stringify(packageJson, null, 2)}\n`);

  const startScript = '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nexec node build/apps/cli/src/index.js start --production "$@"\n';
  const startPath = join(target, 'start');
  await writeFile(startPath, startScript);
  await chmod(startPath, 0o755);

  process.stdout.write(`本机发布包已生成：${target}\n进入该目录执行 ./start 即可启动；参数透传给 CLI，例如 ./start --port 4331 --gateway-port 4332。\n`);
}

main().catch(error => {
  process.stderr.write(`生成发布包失败：${error instanceof Error ? error.stack ?? error.message : String(error)}\n`);
  process.exitCode = 1;
});
