import { readFile, writeFile } from 'node:fs/promises';
import { resolve, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkVersions, repositoryRoot, requireVersion } from './version.mjs';

export const releaseRepository = 'BuddyMux/buddy-mux'; // 正式产物唯一归属仓库
export const updaterEndpoint = `https://github.com/${releaseRepository}/releases/latest/download/latest.json`; // 正式版更新入口

// worktreeOverlayPath（解析发布临时配置）只接受固定仓库相对路径，不允许 runner 路径或路径穿越。
export function worktreeOverlayPath(root, requested) {
  const relativePath = 'apps/desktop/tauri.updater.overlay.json'; // 唯一允许的 updater 配置位置
  if (typeof requested !== 'string' || requested.replaceAll('\\', '/') !== relativePath) throw new Error('RELEASE_OVERLAY 必须使用固定桌面工程相对路径');
  const base = resolve(root);
  const desktop = resolve(base, 'apps/desktop'); // 已解析的桌面工程目录
  const overlay = resolve(base, relativePath); // Tauri CLI 与 GitHub runner 共用同一相对位置
  if (relative(desktop, overlay).startsWith('..') || relative(overlay, desktop) === '') throw new Error('RELEASE_OVERLAY 必须位于桌面工程内');
  return overlay;
}

// decodeBase64（严格解码）拒绝 Node 默认宽松接受的损坏字符串，错误不携带输入。
export function decodeBase64(value) {
  if (typeof value !== 'string' || !value || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) throw new Error('签名材料 base64 格式无效');
  const bytes = Buffer.from(value, 'base64'); // 已验证编码的原始字节
  if (bytes.toString('base64') !== value) throw new Error('签名材料 base64 编码不规范');
  return bytes;
}

// parsePublicKey（验证 updater 公钥）Tauri 外层 base64 包含 minisign 文本与 Ed 42 字节数据。
export function parsePublicKey(value) {
  const lines = decodeBase64(value).toString('utf8').trimEnd().split(/\r?\n/); // 不打印公钥内容
  if (lines.length !== 2 || !lines[0].startsWith('untrusted comment: ')) throw new Error('updater 公钥不是 minisign 公钥');
  const key = decodeBase64(lines[1]); // 算法标记、key id 与 Ed25519 公钥
  if (key.length !== 42 || key.subarray(0, 2).toString() !== 'Ed') throw new Error('updater 公钥必须为 Ed 42 字节');
  return key;
}

// checkTag（发布标签门禁）标签与根版本完全一致，拒绝 shell 字符和预发布标签。
export function checkTag(tag, version) {
  if (typeof tag !== 'string' || !tag.startsWith('v')) throw new Error('TAG 必须为 stable vX.Y.Z');
  requireVersion(tag.slice(1));
  if (tag !== `v${version}`) throw new Error('TAG 与根 package.json 产品版本不一致');
  return tag;
}

// releaseCheck（候选发布预检）只读版本与配置，overlay 由调用者显式落盘。
export async function releaseCheck({ root = repositoryRoot, tag, publicKey } = {}) {
  const version = await checkVersions(root); // 禁止发布时自动改版本
  checkTag(tag, version);
  parsePublicKey(publicKey);
  const config = JSON.parse(await readFile(join(root, 'apps/desktop/src-tauri/tauri.conf.json'), 'utf8')); // 默认配置必须安全禁用产物签名
  if (config.bundle?.createUpdaterArtifacts !== false || config.plugins?.updater?.pubkey !== '') throw new Error('基础配置必须禁用 updater 产物并保留空公钥');
  if (JSON.stringify(config.plugins.updater.endpoints) !== JSON.stringify([updaterEndpoint])) throw new Error('updater endpoint 必须指向 public BuddyMux/buddy-mux');
  const cargo = await readFile(join(root, 'apps/desktop/src-tauri/Cargo.toml'), 'utf8'); // 官方插件与最低编译器门禁
  if (!/^tauri-plugin-updater = "=2\.14\.1"\s*$/m.test(cargo) || !/^rust-version = "1\.90"\s*$/m.test(cargo)) throw new Error('发布要求 updater =2.14.1 与 rust-version 1.90');
  const lock = await readFile(join(root, 'apps/desktop/src-tauri/Cargo.lock'), 'utf8'); // 仅验证插件已锁定，不刷新依赖
  if (!/\[\[package\]\]\r?\nname = "tauri-plugin-updater"\r?\nversion = "2\.14\.1"\r?\nsource = "registry\+/.test(lock)) throw new Error('官方 updater 2.14.1 尚未锁定');
  return { version, overlay: { bundle: { createUpdaterArtifacts: true }, plugins: { updater: { pubkey: publicKey } } } };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length !== 2) throw new Error('release:check 通过 TAG、TAURI_UPDATER_PUBLIC_KEY 和可选 RELEASE_OVERLAY 环境变量传参');
    const result = await releaseCheck({ tag: process.env.TAG, publicKey: process.env.TAURI_UPDATER_PUBLIC_KEY }); // 非可信输入不嵌入 shell
    if (process.env.RELEASE_OVERLAY) {
      const overlay = worktreeOverlayPath(repositoryRoot, process.env.RELEASE_OVERLAY); // 跨 runner 固定工程内路径
      await writeFile(overlay, `${JSON.stringify(result.overlay, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
    }
    process.stdout.write(`候选发布 ${result.version} 预检通过（不代表代码签名、公证或 CI 构建成功）\n`);
  } catch (error) { process.stderr.write(`${error.message}\n`); process.exitCode = 1; }
}
