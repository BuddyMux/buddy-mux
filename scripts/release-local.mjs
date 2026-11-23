import { execFileSync } from 'node:child_process';
import { access, chmod, cp, mkdir, mkdtemp, readFile, readdir, readlink, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const workspacePackages = [
  ['@buddymux/cli', 'apps/cli', null],
  ['@buddymux/server', 'apps/server', 'src/index.js'],
  ['@buddymux/gateway', 'apps/gateway', 'src/app.js'],
  ['@buddymux/contracts', 'packages/contracts', 'src/index.js'],
  ['@buddymux/core', 'packages/core', 'src/index.js'],
  ['@buddymux/workbuddy-adapter', 'packages/workbuddy-adapter', 'src/index.js'],
];
const runtimeDependencies = [
  ['commander', 'apps/cli'], ['fastify', 'apps/server'], ['@fastify/static', 'apps/server'],
  ['@napi-rs/keyring', 'packages/core'], ['zod', 'packages/contracts'],
];

function within(root, path) {
  const rel = relative(root, path);
  return !isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${sep}`);
}

async function link(path, destination) {
  await mkdir(dirname(path), { recursive: true });
  await symlink(relative(dirname(path), destination), path, 'dir');
}

async function validateLinks(root, directory = root) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) await validateLinks(root, path);
    if (entry.isSymbolicLink()) {
      // Reject absolute links, even if they happen to work before the staging directory is moved.
      const target = await readlink(path);
      const resolved = isAbsolute(target) || !within(root, resolve(directory, target))
        ? undefined : await realpath(path).catch(() => undefined);
      if (!resolved || !within(root, resolved)) throw new Error(`发布包存在不可迁移或失效的链接：${relative(root, path)}`);
    }
  }
}

async function assembleDependencies(stage) {
  const sourceStore = await realpath(join(root, 'node_modules/.pnpm'));
  const modules = join(stage, 'node_modules');
  const packagedStore = join(modules, '.pnpm');
  // pnpm 的 hoist 目录还包含指回源码 workspace 的别名；发布态只从编译目录加载内部包。
  // 桌面壳（apps/desktop）是 devDependencies 且不进本机服务发布包（ADR-010）：
  // electron 家族（electron/@electron/*/@electron-internal/*）的包目录与其在 .pnpm/node_modules
  // 隐藏 hoist 里的符号链接都必须排除，否则要么发布包凭空增大数百 MB，要么留下悬空链接。
  const hoistedWorkspace = join(sourceStore, 'node_modules/@buddymux');
  const electronOnlyStoreEntry = path => {
    const segments = relative(sourceStore, path).split(sep);
    if (/^(electron|@electron\+[^/]+|@electron-internal\+[^/]+)@/.test(segments[0] ?? '')) return true;
    if (segments[0] === 'node_modules') {
      const name = segments[1];
      return name === 'electron' || name === '@electron' || name === '@electron-internal';
    }
    return false;
  };
  await cp(sourceStore, packagedStore, {
    recursive: true, verbatimSymlinks: true, filter: path => path !== hoistedWorkspace && !electronOnlyStoreEntry(path),
  });
  for (const [name, directory] of runtimeDependencies) {
    const installed = await realpath(join(root, directory, 'node_modules', name));
    if (!within(sourceStore, installed) || installed === sourceStore) throw new Error(`不支持的 pnpm 依赖布局：${name}`);
    await link(join(modules, name), join(packagedStore, relative(sourceStore, installed)));
  }
  for (const [name, directory, entry] of workspacePackages) {
    const source = JSON.parse(await readFile(join(root, directory, 'package.json'), 'utf8'));
    const compiled = join(stage, 'build', directory);
    const manifest = { name, version: source.version, private: true, type: 'module' };
    if (entry !== null) manifest.exports = { '.': `./${entry}`, './*': './src/*.js' };
    await writeFile(join(compiled, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`);
    await link(join(modules, name), compiled);
  }
}

async function main() {
  const releasesRoot = process.env.BUDDYMUX_RELEASES_DIR ? resolve(process.env.BUDDYMUX_RELEASES_DIR) : join(root, 'releases');
  await mkdir(releasesRoot, { recursive: true });
  const stage = await mkdtemp(join(await realpath(releasesRoot), '.buddymux-stage-'));
  let published = false;
  try {
    const out = join(stage, 'build');
    const node = (entry, args, cwd) => execFileSync(process.execPath, [join(root, entry), ...args], { cwd, stdio: 'inherit' });
    node('apps/web/node_modules/vite/bin/vite.js', ['build', '--outDir', join(out, 'apps/web/dist'), '--emptyOutDir'], join(root, 'apps/web'));
    node('node_modules/typescript/bin/tsc', ['-p', join(root, 'tsconfig.release.json'), '--outDir', out, '--tsBuildInfoFile', join(out, '.tsbuildinfo')], root);
    await assembleDependencies(stage);

    const rootPackage = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
    const manifest = { name: 'buddymux-local-release', version: rootPackage.version, private: true, type: 'module', scripts: { start: 'node build/apps/cli/src/index.js start --production' } };
    await writeFile(join(stage, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`);
    const start = join(stage, 'start');
    await writeFile(start, '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nexec node build/apps/cli/src/index.js start --production "$@"\n');
    await chmod(start, 0o755);

    for (const entry of ['apps/cli/src/index.js', 'apps/gateway/src/index.js', 'apps/web/dist/index.html']) await access(join(out, entry));
    await validateLinks(stage);
    execFileSync(process.execPath, [join(out, 'apps/cli/src/index.js'), 'start', '--help'], { cwd: stage, stdio: ['ignore', 'ignore', 'inherit'] });

    const now = new Date();
    const pad = value => String(value).padStart(2, '0');
    const timestamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
    const suffix = stage.slice(stage.lastIndexOf('-') + 1);
    const target = join(dirname(stage), `buddymux-${timestamp}-${suffix}`);
    await rename(stage, target);
    published = true;
    process.stdout.write(`本机发布包已生成：${target}\n进入该目录执行 ./start 即可启动；隔离试跑：./start --demo --port 12341 --gateway-port 12342。\n`);
  } finally {
    // 清理失败不得掩盖发布本身的错误；残留暂存目录交由用户或后续清理。
    if (!published) await rm(stage, { recursive: true, force: true }).catch(() => {});
  }
}

main().catch(error => {
  process.stderr.write(`生成发布包失败：${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
