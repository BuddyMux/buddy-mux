import { execFileSync } from 'node:child_process';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { access, chmod, cp, mkdir, mkdtemp, readFile, readdir, readlink, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const execFileAsync = promisify(execFile);
const root = fileURLToPath(new URL('../', import.meta.url));
const workspacePackages = [
  ['@buddymux/server', 'apps/server', 'src/index.js'],
  ['@buddymux/gateway', 'apps/gateway', 'src/app.js'],
  ['@buddymux/contracts', 'packages/contracts', 'src/index.js'],
  ['@buddymux/core', 'packages/core', 'src/index.js'],
  ['@buddymux/workbuddy-adapter', 'packages/workbuddy-adapter', 'src/index.js'],
];
// 与 release-local.mjs 同源的运行时依赖清单；桌面 APP 还要 @buddymux/server 本体（入口直接导入）。
const runtimeDependencies = [
  ['fastify', 'apps/server'], ['@fastify/static', 'apps/server'],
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
      const target = await readlink(path);
      const resolved = isAbsolute(target) || !within(root, resolve(directory, target)) ? undefined : await realpath(path).catch(() => undefined);
      if (!resolved || !within(root, resolved)) throw new Error(`APP 包存在不可迁移或失效的链接：${relative(root, path)}`);
    }
  }
}

/**
 * 依赖闭包裁剪：从入口包出发遍历 package.json dependencies，只拷贝可达的 pnpm store 条目，
 * 而非全量 store（全量 ~280M，裁剪后通常 <60M）。tree-shaking 对 Node 后端无效，靠闭包裁剪控体积。
 */
async function collectStoreClosure(sourceStore, entryPackages) {
  const entries = new Set();
  const queue = [...entryPackages];
  const seen = new Set();
  while (queue.length) {
    const installed = queue.shift();
    if (seen.has(installed)) continue;
    seen.add(installed);
    // installed 是 <store>/<pkg>@<ver>/node_modules/<name>；其包目录就是 store 条目根。
    const segments = relative(sourceStore, installed).split(sep);
    const storeEntry = join(sourceStore, segments[0]);
    entries.add(storeEntry);
    const manifest = JSON.parse(await readFile(join(installed, 'package.json'), 'utf8'));
    // pnpm 布局：<store>/<pkg>@<v>/node_modules/<name>；依赖链接都在 node_modules/ 下，
    // 而 installed 可能是作用域包（node_modules/@scope/name），需回到 node_modules/ 再拼 dep。
    const modulesDir = manifest.name?.startsWith('@') ? dirname(dirname(installed)) : dirname(installed);
    for (const dep of Object.keys({ ...manifest.dependencies, ...manifest.optionalDependencies })) {
      const resolved = await realpath(join(modulesDir, dep)).catch(() => null);
      if (resolved && within(sourceStore, resolved) && !seen.has(resolved)) queue.push(resolved);
    }
  }
  return entries;
}

/** 依赖组装：闭包裁剪的 pnpm store + 运行时依赖/内部包建相对链接。 */
async function assembleDependencies(appDir, compiledDir) {
  const sourceStore = await realpath(join(root, 'node_modules/.pnpm'));
  const modules = join(appDir, 'node_modules');
  const packagedStore = join(modules, '.pnpm');

  // 1. 找入口包在 store 里的真实路径。
  const entryPaths = [];
  for (const [name, directory] of runtimeDependencies) {
    const installed = await realpath(join(root, directory, 'node_modules', name));
    if (!within(sourceStore, installed) || installed === sourceStore) throw new Error(`不支持的 pnpm 依赖布局：${name}`);
    entryPaths.push(installed);
  }
  const closure = await collectStoreClosure(sourceStore, entryPaths);

  // 2. 只拷贝闭包内条目（保留符号链接语义）。
  await mkdir(packagedStore, { recursive: true });
  for (const storeEntry of closure) {
    const dest = join(packagedStore, relative(sourceStore, storeEntry));
    await cp(storeEntry, dest, { recursive: true, verbatimSymlinks: true });
  }
  // 3. 原样拷 pnpm 的隐藏 hoist 目录（.pnpm/node_modules）：里面全是指向 store 条目的相对链接，
  //    闭包已包含全部传递依赖，verbatimSymlinks 拷贝后相对关系不变，链接自然有效。
  //    手写重建会把链接指回源工程（逃出包），故不采用。
  const sourceHoist = join(sourceStore, 'node_modules');
  const packagedHoist = join(packagedStore, 'node_modules');
  await cp(sourceHoist, packagedHoist, { recursive: true, verbatimSymlinks: true });
  // 清理指向闭包外条目的悬空链接（如 electron、未入闭包的 dev 依赖）。
  await pruneBrokenLinks(packagedHoist);

  // 4. 顶层运行时依赖链接。
  for (const [name, directory] of runtimeDependencies) {
    const installed = await realpath(join(root, directory, 'node_modules', name));
    await link(join(modules, name), join(packagedStore, relative(sourceStore, installed)));
  }
  // 5. 内部 workspace 包：写编译 manifest，链接到 build 目录。
  for (const [name, directory, entry] of workspacePackages) {
    const source = JSON.parse(await readFile(join(root, directory, 'package.json'), 'utf8'));
    const compiled = join(compiledDir, directory);
    const manifest = { name, version: source.version, private: true, type: 'module' };
    if (entry !== null) manifest.exports = { '.': `./${entry}`, './*': './src/*.js' };
    await writeFile(join(compiled, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`);
    await link(join(modules, name), compiled);
  }
  process.stdout.write(`依赖闭包：${closure.size} 个 store 条目\n`);
}

/** 删除悬空符号链接（拷贝 hoist 后指向未入闭包条目的链接）；空目录一并清理。 */
async function pruneBrokenLinks(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isSymbolicLink()) {
      try { await realpath(path); }
      catch { await rm(path, { force: true }); }
    } else if (entry.isDirectory()) {
      await pruneBrokenLinks(path);
    }
  }
}

/** 用托盘图标生成 macOS app 图标：sips 缩放成 iconset 多尺寸，iconutil 合成 icns（零新依赖）。 */
async function generateAppIcon(resources) {
  const src = join(root, 'apps/desktop/assets/trayTemplate@2x.png');
  await access(src);
  const iconset = join(resources, 'BuddyMux.iconset');
  await mkdir(iconset, { recursive: true });
  const sizes = [16, 32, 128, 256, 512];
  for (const size of sizes) {
    execFileSync('/usr/bin/sips', ['-z', String(size), String(size), src, '--out', join(iconset, `icon_${size}x${size}.png`)], { stdio: 'ignore' });
    if (size <= 512) {
      const double = size * 2 <= 1024 ? size * 2 : size;
      execFileSync('/usr/bin/sips', ['-z', String(double), String(double), src, '--out', join(iconset, `icon_${size}x${size}@2x.png`)], { stdio: 'ignore' });
    }
  }
  execFileSync('/usr/bin/iconutil', ['-c', 'icns', iconset, '-o', join(resources, 'buddymux.icns')], { stdio: 'ignore' });
  await rm(iconset, { recursive: true, force: true });
}

/**
 * 依赖生产清理：删除只用于类型检查/文档/源映射的文件与纯 TS 源码目录。
 * 保留 .js/.cjs/.mjs/.json/.node/.wasm 等运行时文件；原生模块绝不删除。
 * 跳过符号链接本体（其 target 在 .pnpm store 内，随遍历另行处理）。
 */
async function isPureTsDir(dir) {
  let hasTs = false;
  let hasRuntime = false;
  async function scan(current) {
    for (const entry of await readdir(current, { withFileTypes: true })) {
      const path = join(current, entry.name);
      if (entry.isSymbolicLink() || /\.(js|cjs|mjs|json|node|wasm)$/i.test(entry.name)) {
        hasRuntime = true;
        break;
      }
      if (entry.isDirectory()) await scan(path);
      else if (/\.ts$/i.test(entry.name)) hasTs = true;
    }
  }
  await scan(dir);
  return hasTs && !hasRuntime;
}

async function pruneDependencyArtifacts(storeDir) {
  const removable = /\.d\.[cm]?ts$|\.map$|^(readme|license|licence|changelog|notice|authors|contributors|copying)([-_.]|$)/i;
  let removed = 0;
  async function walk(dir) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        // 纯 TypeScript 源码目录（如 zod/src 的 332 个 .ts）无运行时文件，整目录删除。
        if (entry.name === 'src' && await isPureTsDir(path)) {
          await rm(path, { recursive: true, force: true });
          removed++;
          continue;
        }
        await walk(path);
      } else if (removable.test(entry.name)) {
        await rm(path, { force: true });
        removed++;
      }
    }
  }
  await walk(storeDir);
  process.stdout.write(`依赖生产清理：删除 ${removed} 个类型/文档/源码文件\n`);
}

/** 分层 ad-hoc 签名：改了 Info.plist 后必须重签，否则 macOS Keychain 拒绝访问（凭据失败根因）。 */
async function signApp(appBundle) {
  const frameworks = join(appBundle, 'Contents', 'Frameworks');
  await execFileAsync('/usr/bin/codesign', ['--force', '--sign', '-', '--timestamp=none', join(frameworks, 'Electron Framework.framework', 'Versions', 'A')]);
  for (const helper of ['Electron Helper.app', 'Electron Helper (Renderer).app', 'Electron Helper (GPU).app', 'Electron Helper (Plugin).app']) {
    const path = join(frameworks, helper);
    try { await access(path); await execFileAsync('/usr/bin/codesign', ['--force', '--sign', '-', '--timestamp=none', path]); }
    catch { /* 该 helper 不存在则跳过 */ }
  }
  await execFileAsync('/usr/bin/codesign', ['--force', '--sign', '-', '--timestamp=none', appBundle]);
}

async function main() {
  const appRoot = process.env.BUDDYMUX_APP_DIR || resolve(root, 'releases');
  await mkdir(appRoot, { recursive: true });
  const stage = await mkdtemp(join(await realpath(appRoot), '.buddymux-app-stage-'));
  let published = false;
  try {
    const electronDist = await realpath(join(root, 'node_modules/.pnpm/electron@45.4.1/node_modules/electron/dist'));
    await access(join(electronDist, 'Electron.app', 'Contents', 'MacOS', 'Electron'));

    // 1. 构建前端与编译服务（编译产物放到 stage 的临时 build，再搬进 app）。
    const build = join(stage, 'build');
    const node = (entry, args, cwd) => execFileSync(process.execPath, [join(root, entry), ...args], { cwd, stdio: 'inherit' });
    node('apps/web/node_modules/vite/bin/vite.js', ['build', '--outDir', join(build, 'apps/web/dist'), '--emptyOutDir'], join(root, 'apps/web'));
    node('node_modules/typescript/bin/tsc', ['-p', join(root, 'tsconfig.release.json'), '--outDir', build, '--tsBuildInfoFile', join(build, '.tsbuildinfo')], root);

    // 2. 组装 .app 骨架（拷贝 Electron.app，源头裁剪无需的框架与语言包）。
    const appBundle = join(stage, 'BuddyMux.app');
    const electronApp = join(electronDist, 'Electron.app');
    // 裁剪规则（管理台面向中英文）：
    // - Chromium 223 个 .lproj 只保留中英文，其余 locale.pak 不拷贝。
    // - Squirrel/ReactiveObjC/Mantle 虽服务自动更新，但 Electron Framework 二进制在 dyld 层硬链接它们
    //   （otool -L 实证），删任一会导致启动 dyld 失败；总计不足 1M，保留。
    // 在 cp 阶段排除，避免拷贝后批量删除触发环境安全阈值。
    const keepLocale = /^(en|zh)([-_]|$)/i;
    const copyFilter = (source) => {
      const rel = relative(electronApp, source);
      if (!rel) return true;
      const parts = rel.split(sep);
      if (parts[parts.length - 1].endsWith('.lproj')) {
        const locale = parts[parts.length - 1].slice(0, -'.lproj'.length);
        if (!keepLocale.test(locale)) return false;
      }
      return true;
    };
    // verbatimSymlinks 保留 framework 内 Versions/Current→A 等相对符号链接；
    // 否则 Electron 找不到 icudtl.dat 等 bundle 资源而启动即崩。
    await cp(electronApp, appBundle, { recursive: true, verbatimSymlinks: true, filter: copyFilter });
    await rm(join(appBundle, 'Contents', 'Resources', 'default_app.asar'), { force: true });
    await rm(join(appBundle, 'Contents', '_CodeSignature'), { recursive: true, force: true });

    const contents = join(appBundle, 'Contents');
    const resources = join(contents, 'Resources');
    const appDir = join(resources, 'app');
    await mkdir(appDir, { recursive: true });

    // 3. 放入应用代码：发布态入口 + 共享壳逻辑 + 编译产物 + web/dist + 托盘图标。
    for (const name of ['main.prod.mjs', 'bootstrap.mjs', 'service-control.mjs']) {
      await cp(join(root, 'apps/desktop/src', name), join(appDir, name));
    }
    await cp(join(root, 'apps/desktop/assets'), join(appDir, 'assets'), { recursive: true });
    await cp(build, join(appDir, 'build'), { recursive: true });
    const rootPackage = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
    await writeFile(join(appDir, 'package.json'), `${JSON.stringify({ name: 'buddymux-app', version: rootPackage.version, private: true, type: 'module', main: 'main.prod.mjs' }, null, 2)}\n`);
    await assembleDependencies(appDir, join(appDir, 'build'));
    await pruneDependencyArtifacts(join(appDir, 'node_modules', '.pnpm'));

    // 4. 生成 app 图标（来自托盘图标），改 Info.plist：标识/名称/图标/隐藏 Dock。
    await generateAppIcon(resources);
    const plistPath = join(contents, 'Info.plist');
    let plist = await readFile(plistPath, 'utf8');
    plist = plist.replace('<string>com.github.Electron</string>', '<string>com.buddymux.app</string>')
      .replace(/<key>CFBundleName<\/key>\s*<string>Electron<\/string>/, '<key>CFBundleName</key>\n  <string>BuddyMux</string>')
      .replace(/<key>CFBundleDisplayName<\/key>\s*<string>[^<]*<\/string>/, '<key>CFBundleDisplayName</key>\n  <string>BuddyMux</string>')
      .replace(/<key>CFBundleIconFile<\/key>\s*<string>[^<]*<\/string>/, '<key>CFBundleIconFile</key>\n  <string>buddymux.icns</string>');
    if (!plist.includes('LSUIElement')) {
      plist = plist.replace('</dict>', '  <key>LSUIElement</key>\n  <true/>\n</dict>');
    }
    await writeFile(plistPath, plist);

    // 5. 校验：入口/编译产物/前端产物/图标存在、链接可迁移。
    for (const entry of ['main.prod.mjs', 'bootstrap.mjs', 'build/apps/server/src/index.js', 'build/apps/web/dist/index.html', 'assets/trayTemplate.png']) {
      await access(join(appDir, entry));
    }
    await access(join(resources, 'buddymux.icns'));
    await validateLinks(appDir);

    // 6. 分层 ad-hoc 签名：Info.plist 被改过，不重签会导致 Keychain 拒绝（凭据读取失败）。
    await signApp(appBundle);

    const now = new Date();
    const pad = value => String(value).padStart(2, '0');
    const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
    const target = join(appRoot, `BuddyMux-${stamp}.app`);
    await rename(appBundle, target);

    // 7. 生成 dmg（hdiutil，零新依赖；UDZO 压缩）。
    const dmg = join(appRoot, `BuddyMux-${stamp}.dmg`);
    execFileSync('/usr/bin/hdiutil', ['create', '-volname', 'BuddyMux', '-srcfolder', target, '-ov', '-format', 'UDZO', dmg], { stdio: 'ignore' });

    published = true;
    process.stdout.write(`APP 包已生成：${target}\n`);
    process.stdout.write(`安装包已生成：${dmg}\n`);
    process.stdout.write('已做 ad-hoc 签名（本机可运行，Keychain 可访问）；未公证，首次打开需右键「打开」，正式分发须补 Developer ID 签名+公证。\n');
  } finally {
    // 成功时 appBundle 已 rename 出 stage，残留的只是 build/ 中间产物，同样要清理，避免反复打包堆积临时目录。
    await rm(stage, { recursive: true, force: true }).catch(() => {});
  }
}

main().catch(error => {
  process.stderr.write(`生成 APP 包失败：${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
