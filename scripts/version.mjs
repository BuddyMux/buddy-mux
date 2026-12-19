import { access, readFile, readdir, writeFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const repositoryRoot = fileURLToPath(new URL('../', import.meta.url)); // 唯一版本源所在工程
const stableVersion = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/; // 只接受三段正式版本

// requireVersion（验证产品版本）不接受标签、预发布号或前导零。
export function requireVersion(value) {
  if (typeof value !== 'string' || !stableVersion.test(value)) throw new Error('版本必须为三段 stable X.Y.Z');
  return value;
}

// field（提取受控 TOML 字段）拒绝缺失或重复项，避免误改其他节。
function field(text, name) {
  const matches = [...text.matchAll(new RegExp(`^${name} = "([^"\\r\\n]+)"\\s*$`, 'gm'))]; // 当前节的目标字段
  if (matches.length !== 1) throw new Error(`TOML ${name} 字段缺失或重复`);
  return matches[0][1];
}

// versionPlan（生成完整写入计划）先验证所有文件，绝不边检查边写入。
export async function versionPlan(root = repositoryRoot, requested) {
  const records = []; // 待校验的产品版本和原文
  const addJson = async path => {
    const text = await readFile(join(root, path), 'utf8'); // 保留原格式与其他字段
    const data = JSON.parse(text); // JSON 结构校验
    requireVersion(data.version);
    if ([...text.matchAll(/"version"\s*:/g)].length !== 1) throw new Error(`${path} 的 version 字段不唯一`);
    records.push({ path, text, version: data.version, replace: value => text.replace(/("version"\s*:\s*")[^"]+(")/, (_match, before, after) => `${before}${value}${after}`) });
    return data;
  };
  const rootPackage = await addJson('package.json'); // 唯一人工维护的产品版本
  const target = requireVersion(requested ?? rootPackage.version); // 全工程目标版本
  const workspace = await readFile(join(root, 'pnpm-workspace.yaml'), 'utf8'); // 限定当前受支持工作区布局
  if (!/packages:\s*\r?\n\s*- 'apps\/\*'\s*\r?\n\s*- 'packages\/\*'/.test(workspace)) throw new Error('工作区布局已改变，请先更新版本脚本');
  for (const parent of ['apps', 'packages']) {
    for (const entry of await readdir(join(root, parent), { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
      const path = `${parent}/${entry.name}/package.json`; // 一层 workspace 包清单
      try { await access(join(root, path)); } catch (error) { if (error.code === 'ENOENT') continue; throw error; }
      await addJson(path);
    }
  }
  await addJson('apps/desktop/src-tauri/tauri.conf.json');
  const cargoPath = 'apps/desktop/src-tauri/Cargo.toml'; // 本地 Rust 产品包
  const cargo = await readFile(join(root, cargoPath), 'utf8'); // 不解析或重写第三方依赖
  const sections = [...cargo.matchAll(/^\[package\]\r?\n([\s\S]*?)(?=^\[|$(?![\s\S]))/gm)]; // 唯一 package 节
  if (sections.length !== 1) throw new Error('Cargo package 节缺失或重复');
  const section = sections[0][0]; // 只允许修改 package.version
  const name = field(section, 'name'); // Cargo.lock 对应本地包名
  const cargoVersion = requireVersion(field(section, 'version'));
  records.push({ path: cargoPath, text: cargo, version: cargoVersion, replace: value => cargo.replace(section, section.replace(/^version = "[^"]+"/m, `version = "${value}"`)) });
  const lockPath = 'apps/desktop/src-tauri/Cargo.lock'; // 保留第三方锁定记录
  const lock = await readFile(join(root, lockPath), 'utf8');
  const blocks = lock.split(/(?=^\[\[package\]\])/m); // 完整锁文件包块
  let localCount = 0; // 必须精确找到一个本地产品包
  const local = blocks.map(block => {
    if (!block.startsWith('[[package]]')) return false;
    if (field(block, 'name') !== name || /^source\s*=/m.test(block)) return false;
    localCount += 1;
    requireVersion(field(block, 'version'));
    return true;
  });
  if (localCount !== 1) throw new Error('Cargo.lock 本地产品包缺失或重复');
  const localVersion = field(blocks[local.indexOf(true)], 'version'); // 现有本地锁定版本
  records.push({ path: lockPath, text: lock, version: localVersion, replace: value => blocks.map((block, index) => local[index] ? block.replace(/^version = "[^"]+"/m, `version = "${value}"`) : block).join('') });
  return { version: target, records };
}

// checkVersions（只读校验）构建和发布入口共用，不会自动修复版本漂移。
export async function checkVersions(root = repositoryRoot) {
  const plan = await versionPlan(root); // 全量读取后统一报错
  const drift = plan.records.filter(record => record.version !== plan.version); // 偏离根版本的文件
  if (drift.length) throw new Error(`产品版本不一致：${drift.map(record => record.path).join('、')}；请运行 version:set`);
  return plan.version;
}

// setVersion（统一落盘）先检查写权限和原文，写入失败时回滚已写文件。
export async function setVersion(value, root = repositoryRoot) {
  const plan = await versionPlan(root, value); // 写前完整校验
  for (const record of plan.records) {
    await access(join(root, record.path), constants.W_OK);
    if (await readFile(join(root, record.path), 'utf8') !== record.text) throw new Error('版本文件在校验期间发生变化，拒绝写入');
  }
  const changes = plan.records.map(record => ({ ...record, next: record.replace(plan.version) })).filter(record => record.next !== record.text); // 所有替换先计算完成
  const written = []; // 回滚已尝试写入的文件，包含失败时可能被截断的当前文件
  try {
    for (const record of changes) {
      written.push(record);
      await writeFile(join(root, record.path), record.next);
    }
  } catch (error) {
    for (const record of written.reverse()) await writeFile(join(root, record.path), record.text);
    throw error;
  }
  return plan.version;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [command, value, ...extra] = process.argv.slice(2); // 只允许 check 或 set X.Y.Z
    if (extra.length || !['check', 'set'].includes(command) || (command === 'check' && value) || (command === 'set' && !value)) throw new Error('用法：version.mjs check | set X.Y.Z');
    const version = command === 'check' ? await checkVersions() : await setVersion(value); // 不执行任何 Git 或依赖命令
    process.stdout.write(`产品版本 ${version} ${command === 'check' ? '校验通过' : '已同步'}\n`);
  } catch (error) { process.stderr.write(`${error.message}\n`); process.exitCode = 1; }
}
