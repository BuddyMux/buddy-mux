import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkVersions } from './version.mjs';
import { checkTag, releaseRepository } from './release-check.mjs';
import { verifyManifest } from './release-manifest.mjs';

// githubClient（受控 API 客户端）不记录响应正文或认证头，不使用 shell/Git。
export function githubClient(token, fetcher = fetch) {
  if (!token) throw new Error('缺少 GitHub 候选发布凭据');
  return async (path, { method = 'GET', body, raw, allowMissing = false } = {}) => {
    const url = path.startsWith('https://uploads.github.com/') ? path : `https://api.github.com/repos/${releaseRepository}${path ? `/${path}` : ''}`; // 上传端点限定 GitHub；根路径不带尾斜杠，避免仓库 API 404
    const response = await fetcher(url, { method, headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', ...(body ? { 'Content-Type': raw ? 'application/octet-stream' : 'application/json' } : {}) }, ...(body ? { body: raw ? body : JSON.stringify(body) } : {}) });
    if (allowMissing && response.status === 404) return null;
    if (!response.ok) throw new Error(`GitHub 候选发布 API 失败（${response.status}）`);
    return response.json();
  };
}

// resolveTag（只接受已存在标签）解析 annotated tag，绝不创建或更新 Git ref。
export async function resolveTag(api, tag) {
  checkTag(tag, tag.slice(1));
  let object = (await api(`git/ref/tags/${encodeURIComponent(tag)}`)).object; // 必须已存在的 refs/tags/vX.Y.Z
  for (let depth = 0; object.type === 'tag' && depth < 8; depth += 1) object = (await api(`git/tags/${object.sha}`)).object;
  if (object.type !== 'commit' || !/^[a-f0-9]{40}$/.test(object.sha)) throw new Error('版本标签未解析到 commit');
  return object.sha;
}

// releaseGate（重复发布门禁）拒绝所有已存在 release，包含公开版和未完成草稿，避免隐式覆盖。
export async function releaseGate(api, tag) {
  if ((await api('')).private !== false) throw new Error('发布仓库必须为 public');
  const sha = await resolveTag(api, tag); // 标签存在性先于任何 release API 写入
  const release = await api(`releases/tags/${encodeURIComponent(tag)}`, { allowMissing: true }); // 不删除、不覆盖现有候选
  if (release) throw new Error('该标签已有 release（公开或草稿），拒绝覆盖；未完成草稿需人工检查处理');
  // 按标签接口可能不返回未公开草稿，因此分页检查全部 release，不能把 404 当作无草稿。
  for (let page = 1; ; page += 1) {
    const releases = await api(`releases?per_page=100&page=${page}`); // 授权 token 可见的公开版与草稿
    if (!Array.isArray(releases) || releases.some(item => item.tag_name === tag)) throw new Error('该标签已有 release 草稿或列表异常，拒绝覆盖');
    for (const item of releases) { // 既有发布记录
      if (item.draft || item.prerelease) continue;
      checkTag(item.tag_name, item.tag_name.slice(1));
      const published = item.tag_name.slice(1).split('.').map(BigInt); // 已公开稳定版数字分段
      const delta = tag.slice(1).split('.').map((part, index) => BigInt(part) - published[index]); // 主、次、修订版本差值
      if ((delta.find(value => value !== 0n) ?? 0n) <= 0n) throw new Error('候选版本必须高于已公开稳定版');
    }
    if (releases.length < 100) break;
  }
  return sha;
}

// publishDraft（仅创建候选草稿）全平台验签、标签复核后写入，资产按内容摘要复核。
export async function publishDraft({ api, tag, version, sha, output, publicKey }) {
  await verifyManifest({ output, version, tag, publicKey }); // 所有产物在取得写权限后再次校验
  if (await releaseGate(api, tag) !== sha) throw new Error('版本标签在构建期间发生变化，拒绝创建草稿');
  const release = await api('releases', { method: 'POST', body: { tag_name: tag, target_commitish: sha, name: `BuddyMux ${tag} 候选`, body: '仅供审核的候选草稿。macOS 使用显式 ad-hoc 签名，未做 Apple Developer ID 签名或公证；Windows NSIS 未做代码签名，可能触发 SmartScreen。updater 密钥签名仅保护更新完整性，不代表系统代码签名。请完成双平台安装、更新和签名审核后再由人工决定发布。', draft: true, prerelease: false, make_latest: 'false' } }); // 不自动发布，不让 action 创建 tag
  if (!release.draft || !Number.isSafeInteger(release.id)) throw new Error('GitHub 未返回有效草稿 release');
  const local = new Map(); // 上传内容与最终远端资产比对
  for (const name of (await readdir(output)).sort()) {
    if (!/^[A-Za-z0-9._-]+$/.test(name)) throw new Error('发布文件名无效');
    const bytes = await readFile(join(output, name)); // 已通过 manifest 门禁的资产
    local.set(name, { size: bytes.length, digest: `sha256:${createHash('sha256').update(bytes).digest('hex')}` });
    const current = await api(`releases/${release.id}`); // 任一上传前确认草稿未被人工发布
    if (!current.draft || current.tag_name !== tag) throw new Error('候选草稿状态改变，停止上传');
    await api(`https://uploads.github.com/repos/${releaseRepository}/releases/${release.id}/assets?name=${encodeURIComponent(name)}`, { method: 'POST', body: bytes, raw: true }); // 从不更新或删除同名资产
  }
  const current = await api(`releases/${release.id}`); // 只接受仍然为草稿的完整资产集
  const assets = await api(`releases/${release.id}/assets?per_page=100`); // 当前固定八项资产，无分页遗漏
  if (!current.draft || current.tag_name !== tag || assets.length !== local.size || new Set(assets.map(asset => asset.name)).size !== local.size) throw new Error('最终草稿状态或资产集合错误');
  for (const asset of assets) {
    const expected = local.get(asset.name); // GitHub 返回的 SHA256 绑定实际上传内容
    if (!expected || asset.state !== 'uploaded' || asset.size !== expected.size || asset.digest !== expected.digest) throw new Error('最终草稿资产不完整或 SHA256 不一致');
  }
  return release.id;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.env.GITHUB_REPOSITORY !== releaseRepository) throw new Error('候选发布只允许 public BuddyMux/buddy-mux 仓库');
    const [command, ...extra] = process.argv.slice(2); // gate 用于读权限 job，draft 仅用于审批后的写权限 job
    if (extra.length || !['gate', 'draft'].includes(command)) throw new Error('用法：release-github.mjs gate | draft');
    const tag = process.env.TAG; // 用户输入不进入 shell
    checkTag(tag, tag?.slice(1));
    const api = githubClient(process.env.GITHUB_TOKEN); // 不把 token 写入文件
    if (command === 'gate') {
      const sha = await releaseGate(api, tag); // 尚不要求 dispatch 分支版本等于待构建 tag
      if (process.env.GITHUB_OUTPUT) {
        const { appendFile } = await import('node:fs/promises'); // 仅写 GitHub Actions 输出文件
        await appendFile(process.env.GITHUB_OUTPUT, `sha=${sha}\n`);
      }
      process.stdout.write('已有标签与重复发布门禁通过\n');
    } else {
      const version = await checkVersions(); // 在 tag 对应源码上再次校验唯一版本源
      checkTag(tag, version);
      if (!/^[a-f0-9]{40}$/.test(process.env.RELEASE_SHA ?? '') || !process.env.ARTIFACT_OUTPUT) throw new Error('缺少已审核 commit 或产物目录');
      const id = await publishDraft({ api, tag, version, sha: process.env.RELEASE_SHA, output: resolve(process.env.ARTIFACT_OUTPUT), publicKey: process.env.TAURI_UPDATER_PUBLIC_KEY });
      process.stdout.write(`候选草稿 ${id} 的完整资产与 SHA256 已复核；未公开发布\n`);
    }
  } catch (error) { process.stderr.write(`${error.message}\n`); process.exitCode = 1; }
}
