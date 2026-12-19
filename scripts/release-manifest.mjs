import { createHash, createPublicKey, verify } from 'node:crypto';
import { copyFile, lstat, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkVersions, repositoryRoot } from './version.mjs';
import { checkTag, decodeBase64, parsePublicKey, releaseRepository } from './release-check.mjs';

// artifactNames（跨平台资产协议）更新包和手工安装包统一带产品版本。
export function artifactNames(version) {
  return {
    'darwin-aarch64': { updater: `BuddyMux_${version}_aarch64.app.tar.gz`, installer: `BuddyMux_${version}_aarch64.dmg` },
    'windows-x86_64': { updater: `BuddyMux_${version}_x64-setup.exe` },
  };
}

// filesBelow（收集普通文件）拒绝符号链接，不让外部产物路径逃出夹具或 CI 目录。
async function filesBelow(directory, skipApp = false) {
  const files = []; // 有序产物路径
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name); // 当前产物
    if (entry.isSymbolicLink()) throw new Error('产物目录不允许符号链接');
    if (entry.isDirectory()) {
      if (skipApp && entry.name.endsWith('.app')) continue;
      files.push(...await filesBelow(path, skipApp));
    }
    else if (entry.isFile()) files.push(path);
    else throw new Error('产物必须为普通文件');
  }
  return files.sort();
}

// verifyUpdaterSignature（独立验签）验证 minisign 预哈希签名、key id 和受信注释，不输出材料。
export function verifyUpdaterSignature(bytes, signature, publicKey) {
  const key = parsePublicKey(publicKey); // 已校验 Ed42 公钥
  const lines = decodeBase64(signature.trim()).toString('utf8').trimEnd().split(/\r?\n/); // Tauri .sig 外层编码
  if (lines.length !== 4 || !lines[0].startsWith('untrusted comment: ') || !lines[2].startsWith('trusted comment: ')) throw new Error('updater 签名结构无效');
  const packet = decodeBase64(lines[1]); // ED 标记、key id 与 64 字节签名
  const global = decodeBase64(lines[3]); // 受信注释签名
  if (packet.length !== 74 || packet.subarray(0, 2).toString() !== 'ED' || !packet.subarray(2, 10).equals(key.subarray(2, 10)) || global.length !== 64) throw new Error('updater 签名算法或 key id 不匹配');
  const edKey = createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), key.subarray(10)]), format: 'der', type: 'spki' }); // 标准 Ed25519 SPKI
  const raw = packet.subarray(10); // 原始 Ed25519 签名
  const digest = createHash('blake2b512').update(bytes).digest(); // minisign 预哈希
  const comment = Buffer.from(lines[2].slice('trusted comment: '.length)); // 注释去除固定前缀
  if (!verify(null, digest, edKey, raw) || !verify(null, Buffer.concat([raw, comment]), edKey, global)) throw new Error('updater 产物或受信注释验签失败');
}

// prepareArtifacts（收集单平台构建）只上传允许的安装包、更新包和签名，不上传解压后的 .app。
export async function prepareArtifacts({ source, output, platform, version }) {
  const spec = artifactNames(version)[platform]; // 本次平台的完整资产要求
  if (!spec) throw new Error('不支持的候选发布平台');
  const files = await filesBelow(source, true); // Tauri bundle 目录，.app 内部不复制
  const expected = platform === 'darwin-aarch64'
    ? [{ suffix: '.app.tar.gz', name: spec.updater }, { suffix: '.dmg', name: spec.installer }]
    : [{ suffix: '.exe', name: spec.updater }]; // NSIS bundle 目录仅允许一个安装器
  const plan = []; // 所有资产先校验齐全，再写入暂存目录
  for (const item of expected) {
    const matches = files.filter(path => basename(path).endsWith(item.suffix)); // 精确唯一输出
    if (matches.length !== 1 || !(await lstat(matches[0])).size) throw new Error('安装包或更新包缺失、为空或重复');
    plan.push({ source: matches[0], name: item.name });
    if (item.name === spec.updater) {
      const signature = `${matches[0]}.sig`; // 同名更新签名
      if (!files.includes(signature) || !(await lstat(signature)).size) throw new Error('更新包签名缺失或为空');
      plan.push({ source: signature, name: `${item.name}.sig` });
    }
  }
  await mkdir(output, { recursive: true });
  for (const item of plan) await copyFile(item.source, join(output, item.name), 1); // COPYFILE_EXCL 防止覆盖
}

// collectRelease（全平台发布计划）先完整校验和独立验签，再生成 latest 与校验清单。
async function collectRelease({ source, version, tag, publicKey }) {
  checkTag(tag, version);
  parsePublicKey(publicKey);
  const names = artifactNames(version); // 两个平台固定协议
  const expected = Object.values(names).flatMap(spec => [spec.updater, `${spec.updater}.sig`, ...(spec.installer ? [spec.installer] : [])]).sort(); // 需要的五个原始资产
  const files = await filesBelow(source); // download-artifact 不合并目录，重复项仍可识别
  const byName = new Map(); // 禁止重复文件名静默覆盖
  for (const path of files) {
    const name = basename(path); // 发布资产只允许安全 basename
    if (!expected.includes(name) || byName.has(name)) throw new Error('候选资产存在未知文件或重复文件名');
    const bytes = await readFile(path); // 待验签与计算摘要的原始内容
    if (!bytes.length) throw new Error('候选资产为空');
    byName.set(name, { path, bytes });
  }
  if (byName.size !== expected.length) throw new Error('全平台候选资产不完整');
  const platforms = {}; // Tauri updater 平台键
  for (const [platform, spec] of Object.entries(names)) {
    const signature = byName.get(`${spec.updater}.sig`).bytes.toString('utf8').trim(); // 签名按原内容进入 latest
    verifyUpdaterSignature(byName.get(spec.updater).bytes, signature, publicKey);
    platforms[platform] = { signature, url: `https://github.com/${releaseRepository}/releases/download/${tag}/${encodeURIComponent(spec.updater)}` };
  }
  return { expected, byName, platforms };
}

// generateManifest（生成完整草稿目录）所有平台齐全后才写 latest.json，不操作公开 release。
export async function generateManifest(options) {
  const { expected, byName, platforms } = await collectRelease(options); // 写前全平台验签门禁
  const latest = `${JSON.stringify({ version: options.version, notes: '候选构建：macOS 为 ad-hoc 签名且未公证；Windows 未做代码签名。updater 签名不等同系统代码签名。', platforms }, null, 2)}\n`; // 不宣称系统签名完成
  const manifest = `${JSON.stringify({ version: options.version, tag: options.tag, repository: releaseRepository, candidate: true, macOS: 'ad-hoc, not notarized', windows: 'unsigned', assets: expected.map(name => ({ name, size: byName.get(name).bytes.length, sha256: createHash('sha256').update(byName.get(name).bytes).digest('hex') })) }, null, 2)}\n`; // 可审查的版本和资产摘要
  const content = new Map(expected.map(name => [name, byName.get(name).bytes])); // 输出目录完整内容
  content.set('latest.json', Buffer.from(latest));
  content.set('release-manifest.json', Buffer.from(manifest));
  const sums = [...content].sort(([a], [b]) => a.localeCompare(b)).map(([name, bytes]) => `${createHash('sha256').update(bytes).digest('hex')}  ${name}\n`).join(''); // 不对 SHA256SUMS 自身递归摘要
  content.set('SHA256SUMS', Buffer.from(sums));
  await mkdir(options.output, { recursive: true });
  if ((await readdir(options.output)).length) throw new Error('发布目录必须为空，拒绝覆盖候选产物');
  for (const [name, bytes] of content) await writeFile(join(options.output, name), bytes, { flag: 'wx' });
  await verifyManifest(options);
}

// verifyManifest（发布前复核）重新验签、固定 URL、平台集合、文件名及所有摘要。
export async function verifyManifest(options) {
  const names = artifactNames(options.version); // 正式平台对应的 updater 资产
  const assetNames = Object.values(names).flatMap(spec => [spec.updater, `${spec.updater}.sig`, ...(spec.installer ? [spec.installer] : [])]).sort();
  const expectedNames = [...assetNames, 'latest.json', 'release-manifest.json', 'SHA256SUMS'].sort(); // 最终目录不允许额外文件
  const paths = await filesBelow(options.output); // 必须平铺且不可重复
  if (JSON.stringify(paths.map(path => path.slice(resolve(options.output).length + 1)).sort()) !== JSON.stringify(expectedNames)) throw new Error('发布目录文件集合不完整或包含未知文件');
  const latest = JSON.parse(await readFile(join(options.output, 'latest.json'), 'utf8')); // 从磁盘重新读回
  checkTag(options.tag, options.version);
  if (latest.version !== options.version || JSON.stringify(Object.keys(latest.platforms).sort()) !== JSON.stringify(Object.keys(names).sort())) throw new Error('latest.json 产品版本或平台集合错误');
  for (const [platform, spec] of Object.entries(names)) {
    const entry = latest.platforms[platform]; // 当前平台更新信息
    const signature = (await readFile(join(options.output, `${spec.updater}.sig`), 'utf8')).trim();
    if (entry.url !== `https://github.com/${releaseRepository}/releases/download/${options.tag}/${encodeURIComponent(spec.updater)}` || entry.signature !== signature) throw new Error('latest.json 标签 URL 或签名与资产不一致');
    verifyUpdaterSignature(await readFile(join(options.output, spec.updater)), signature, options.publicKey);
  }
  const manifest = JSON.parse(await readFile(join(options.output, 'release-manifest.json'), 'utf8')); // 资产记录必须与实物一致
  if (manifest.version !== options.version || manifest.tag !== options.tag || manifest.repository !== releaseRepository || manifest.candidate !== true || JSON.stringify(manifest.assets.map(asset => asset.name).sort()) !== JSON.stringify(assetNames)) throw new Error('release manifest 版本或资产集合错误');
  for (const asset of manifest.assets) {
    const bytes = await readFile(join(options.output, asset.name)); // 防止摘要或长度漂移
    if (asset.size !== bytes.length || asset.sha256 !== createHash('sha256').update(bytes).digest('hex')) throw new Error('release manifest 资产摘要错误');
  }
  const sums = (await readFile(join(options.output, 'SHA256SUMS'), 'utf8')).trimEnd().split('\n'); // 严格逐项验证摘要，拒绝路径注入
  const seen = new Set(); // 摘要必须完整且唯一
  for (const line of sums) {
    const match = /^([a-f0-9]{64})  ([A-Za-z0-9._-]+)$/.exec(line); // 只允许安全 basename
    if (!match || match[2] === 'SHA256SUMS' || !expectedNames.includes(match[2]) || seen.has(match[2])) throw new Error('SHA256SUMS 条目无效');
    seen.add(match[2]);
    if (createHash('sha256').update(await readFile(join(options.output, match[2]))).digest('hex') !== match[1]) throw new Error('SHA256SUMS 校验失败');
  }
  if (seen.size !== expectedNames.length - 1) throw new Error('SHA256SUMS 条目不完整');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [command, ...extra] = process.argv.slice(2); // 输入均经环境传入，不拼接 shell
    if (extra.length || !['prepare', 'generate', 'verify'].includes(command)) throw new Error('用法：release-manifest.mjs prepare | generate | verify');
    const version = await checkVersions(repositoryRoot); // 每个入口均禁止版本漂移
    checkTag(process.env.TAG, version);
    if (!process.env.ARTIFACT_OUTPUT || (command !== 'verify' && !process.env.ARTIFACT_SOURCE)) throw new Error('必须指定候选产物输入与输出目录');
    const options = { version, tag: process.env.TAG, publicKey: process.env.TAURI_UPDATER_PUBLIC_KEY, source: process.env.ARTIFACT_SOURCE && resolve(process.env.ARTIFACT_SOURCE), output: resolve(process.env.ARTIFACT_OUTPUT), platform: process.env.RELEASE_PLATFORM }; // 受控工作目录
    if (command === 'prepare') await prepareArtifacts(options);
    else if (command === 'generate') await generateManifest(options);
    else await verifyManifest(options);
    process.stdout.write(`候选产物 ${command} 校验通过\n`);
  } catch (error) { process.stderr.write(`${error.message}\n`); process.exitCode = 1; }
}
