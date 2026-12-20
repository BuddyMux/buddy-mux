import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkVersions, setVersion, versionPlan } from './version.mjs';
import { checkTag, decodeBase64, parsePublicKey, releaseCheck, releaseRepository, updaterEndpoint } from './release-check.mjs';
import { worktreeOverlayPath } from './release-check.mjs';
import { artifactNames, generateManifest, prepareArtifacts, verifyManifest, verifyUpdaterSignature } from './release-manifest.mjs';
import { githubClient, publishDraft, releaseGate, resolveTag } from './release-github.mjs';

// temporary（隔离候选夹具）只使用系统临时目录，不接触真实凭据、仓库或产物。
async function temporary(t: any) {
  const root = await mkdtemp(join(tmpdir(), 'buddymux-release-test-')); // 用例专用目录
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

// versionFixture（最小工作区）含第三方 Cargo 包，验证它绝不随产品版本改变。
async function versionFixture(t: any) {
  const root = await temporary(t); // 隔离版本工程
  await mkdir(join(root, 'apps/desktop/src-tauri'), { recursive: true });
  await mkdir(join(root, 'packages/contracts'), { recursive: true });
  for (const path of ['package.json', 'apps/desktop/package.json', 'packages/contracts/package.json']) await writeFile(join(root, path), '{\n  "name": "fixture",\n  "version": "0.2.0",\n  "dependencies": { "third-party": "0.2.0" }\n}\n');
  await writeFile(join(root, 'pnpm-workspace.yaml'), "packages:\n  - 'apps/*'\n  - 'packages/*'\n");
  await writeFile(join(root, 'apps/desktop/src-tauri/tauri.conf.json'), JSON.stringify({ version: '0.2.0', bundle: { createUpdaterArtifacts: false }, plugins: { updater: { pubkey: '', endpoints: [updaterEndpoint] } } }));
  await writeFile(join(root, 'apps/desktop/src-tauri/Cargo.toml'), '[package]\nname = "fixture"\nversion = "0.2.0"\nrust-version = "1.90"\n\n[dependencies]\ntauri-plugin-updater = "=2.14.1"\nthird-party = "0.2.0"\n');
  await writeFile(join(root, 'apps/desktop/src-tauri/Cargo.lock'), 'version = 3\n\n[[package]]\nname = "fixture"\nversion = "0.2.0"\ndependencies = ["third-party"]\n\n[[package]]\nname = "third-party"\nversion = "0.2.0"\nsource = "registry+test"\nchecksum = "keep-this"\n\n[[package]]\nname = "tauri-plugin-updater"\nversion = "2.14.1"\nsource = "registry+test"\nchecksum = "keep-plugin"\n');
  return root;
}

// signingFixture（临时签名能力）运行时生成 Ed25519 密钥，不保存真实或占位私钥。
function signingFixture() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519'); // 仅存在本次测试内存
  const id = randomBytes(8); // 临时 minisign key id
  const rawKey = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32); // 标准 Ed25519 公钥
  const key = Buffer.from(`untrusted comment: test key\n${Buffer.concat([Buffer.from('Ed'), id, rawKey]).toString('base64')}\n`).toString('base64'); // Tauri 公钥封装
  const signature = (data: Buffer, comment = 'timestamp:0\tfile:test') => { // 与 minisign 预哈希协议一致的测试签名
    const raw = sign(null, createHash('blake2b512').update(data).digest(), privateKey); // 产物签名
    const global = sign(null, Buffer.concat([raw, Buffer.from(comment)]), privateKey); // 受信注释签名
    return Buffer.from(`untrusted comment: test signature\n${Buffer.concat([Buffer.from('ED'), id, raw]).toString('base64')}\ntrusted comment: ${comment}\n${global.toString('base64')}\n`).toString('base64');
  };
  return { key, signature };
}

// assetFixture（全平台签名包）构造完整五项原始资产，测试不编译应用。
async function assetFixture(t: any) {
  const root = await temporary(t); // 产物验收临时目录
  const source = join(root, 'source'); // 下载的双平台产物
  const output = join(root, 'output'); // 统一发布草稿目录
  await mkdir(source);
  const signing = signingFixture(); // 本用例专用签名材料
  const names = artifactNames('0.2.0'); // 发布文件名协议
  for (const [platform, spec] of Object.entries(names) as any) {
    const data = Buffer.from(`fixture ${platform}`); // 非真实安装文件
    await writeFile(join(source, spec.updater), data);
    await writeFile(join(source, `${spec.updater}.sig`), signing.signature(data));
    if (spec.installer) await writeFile(join(source, spec.installer), 'fixture dmg');
  }
  return { root, source, output, version: '0.2.0', tag: 'v0.2.0', publicKey: signing.key, signing, names };
}

test('version:check 只读，version:set 同步所有产品版本且保留第三方依赖与格式', async t => {
  const root = await versionFixture(t); // 隔离工作区
  const before = await versionPlan(root); // 原始文件快照
  assert.equal(await checkVersions(root), '0.2.0');
  assert.deepEqual((await versionPlan(root)).records.map((item: any) => item.text), before.records.map((item: any) => item.text));
  await setVersion('1.2.3', root);
  assert.equal(await checkVersions(root), '1.2.3');
  assert.match(await readFile(join(root, 'package.json'), 'utf8'), /"third-party": "0\.2\.0"/);
  const cargo = await readFile(join(root, 'apps/desktop/src-tauri/Cargo.toml'), 'utf8'); // 版本之外必须保留
  assert.match(cargo, /third-party = "0\.2\.0"/);
  const lock = await readFile(join(root, 'apps/desktop/src-tauri/Cargo.lock'), 'utf8'); // registry 包不改写
  assert.match(lock, /name = "third-party"\nversion = "0\.2\.0"\nsource = "registry\+test"\nchecksum = "keep-this"/);
  assert.match(lock, /name = "tauri-plugin-updater"\nversion = "2\.14\.1"/);
  await writeFile(join(root, 'packages/contracts/package.json'), '{"version":"9.0.0"}');
  await assert.rejects(checkVersions(root), /产品版本不一致/);
  await setVersion('1.2.3', root);
  assert.equal(await checkVersions(root), '1.2.3');
});

test('版本写入前检查全部文件，损坏 TOML/JSON、重复本地锁包和非法版本不会部分写入', async t => {
  const root = await versionFixture(t); // 独立版本工程
  const original = await readFile(join(root, 'package.json'), 'utf8'); // 验证根版本不被提前写入
  for (const value of ['v1.2.3', '1.2', '01.2.3', '1.2.3-beta', '1.2.3\n', '1.2.3;touch x']) await assert.rejects(setVersion(value, root));
  const lockPath = join(root, 'apps/desktop/src-tauri/Cargo.lock'); // 最后读取的受控文件
  const lock = await readFile(lockPath, 'utf8');
  await writeFile(lockPath, `${lock}\n[[package]]\nname = "fixture"\nversion = "0.2.0"\n`);
  await assert.rejects(setVersion('1.0.0', root), /缺失或重复/);
  assert.equal(await readFile(join(root, 'package.json'), 'utf8'), original);
  await writeFile(lockPath, lock);
  await writeFile(join(root, 'packages/contracts/package.json'), '{ invalid');
  await assert.rejects(setVersion('1.0.0', root));
  assert.equal(await readFile(join(root, 'package.json'), 'utf8'), original);
});

test('发布预检严格检查 stable tag、base64 minisign Ed42 公钥、安全基础配置与锁定插件', async t => {
  const root = await versionFixture(t); // 预检配置夹具
  const { key } = signingFixture(); // 临时公钥
  assert.equal(worktreeOverlayPath(root, 'apps/desktop/tauri.updater.overlay.json'), join(root, 'apps/desktop/tauri.updater.overlay.json'));
  for (const overlay of ['/tmp/tauri.updater.overlay.json', '../outside/tauri.updater.overlay.json', 'apps/desktop/../tauri.updater.overlay.json']) assert.throws(() => worktreeOverlayPath(root, overlay));
  assert.equal(parsePublicKey(key).length, 42);
  assert.throws(() => decodeBase64('not base64!'));
  assert.throws(() => parsePublicKey(Buffer.from('not a minisign key').toString('base64')), /公钥/);
  assert.throws(() => parsePublicKey(Buffer.from(`untrusted comment: wrong\n${Buffer.alloc(42).toString('base64')}\n`).toString('base64')), /Ed 42/);
  for (const tag of ['v1.2.3', 'v0.2.0\n', 'v0.2.0-beta', 'refs/tags/v0.2.0', 'v0.2.0;exit 0']) assert.throws(() => checkTag(tag, '0.2.0'));
  const result = await releaseCheck({ root, tag: 'v0.2.0', publicKey: key }); // 只读校验结果
  assert.deepEqual(result.overlay, { bundle: { createUpdaterArtifacts: true }, plugins: { updater: { pubkey: key } } });
  const configPath = join(root, 'apps/desktop/src-tauri/tauri.conf.json'); // 安全默认值不得被预检改写
  assert.equal(JSON.parse(await readFile(configPath, 'utf8')).plugins.updater.pubkey, '');
  await writeFile(configPath, JSON.stringify({ version: '0.2.0', bundle: { createUpdaterArtifacts: true }, plugins: { updater: { pubkey: key, endpoints: [updaterEndpoint] } } }));
  await assert.rejects(releaseCheck({ root, tag: 'v0.2.0', publicKey: key }), /基础配置/);
});

test('完整双平台资产独立验签后生成并验证 latest、manifest、SHA256SUMS', async t => {
  const options = await assetFixture(t); // 完整发布夹具
  await generateManifest(options);
  await verifyManifest(options);
  const latest = JSON.parse(await readFile(join(options.output, 'latest.json'), 'utf8')); // 更新协议检查
  assert.deepEqual(Object.keys(latest.platforms).sort(), ['darwin-aarch64', 'windows-x86_64']);
  assert.equal(latest.platforms['darwin-aarch64'].url, 'https://github.com/BuddyMux/buddy-mux/releases/download/v0.2.0/BuddyMux_0.2.0_aarch64.app.tar.gz');
  assert.equal(latest.platforms['windows-x86_64'].url, 'https://github.com/BuddyMux/buddy-mux/releases/download/v0.2.0/BuddyMux_0.2.0_x64-setup.exe');
  assert.equal((await readdir(options.output)).length, 8);
  await assert.rejects(generateManifest(options), /必须为空/);
  await writeFile(join(options.output, options.names['windows-x86_64'].updater), 'tampered');
  await assert.rejects(verifyManifest(options), /验签失败/);
});

test('缺平台、重复资产、错误 key id、损坏签名和错误受信注释均拒绝并且不生成 latest', async t => {
  const options = await assetFixture(t); // 不完整产物夹具
  const windows = options.names['windows-x86_64'].updater; // 故意移除一个平台
  await rm(join(options.source, windows));
  await assert.rejects(generateManifest(options), /不完整/);
  await assert.rejects(readFile(join(options.output, 'latest.json')), { code: 'ENOENT' });
  const data = Buffer.from('signature fixture'); // 独立验签负例
  const valid = options.signing.signature(data); // 正确封装
  verifyUpdaterSignature(data, valid, options.publicKey);
  assert.throws(() => verifyUpdaterSignature(data, valid, signingFixture().key), /key id/);
  const decoded = Buffer.from(valid, 'base64').toString().replace('timestamp:0', 'timestamp:1'); // 注释被篡改
  assert.throws(() => verifyUpdaterSignature(data, Buffer.from(decoded).toString('base64'), options.publicKey), /验签失败/);
  assert.throws(() => verifyUpdaterSignature(data, 'bad signature', options.publicKey));
  await writeFile(join(options.source, windows), 'reintroduced');
  await mkdir(join(options.source, 'duplicate'));
  await writeFile(join(options.source, 'duplicate', windows), 'duplicate');
  await assert.rejects(generateManifest(options), /重复/);
});

test('最终校验拒绝 latest 错平台/错 URL、缺失摘要和 manifest 漂移', async t => {
  const options = await assetFixture(t); // 元数据负例夹具
  await generateManifest(options);
  const latestPath = join(options.output, 'latest.json'); // 恢复后逐项篡改
  const original = await readFile(latestPath, 'utf8');
  const latest = JSON.parse(original);
  latest.platforms['windows-x86_64'].url = 'https://example.test/unsigned';
  await writeFile(latestPath, JSON.stringify(latest));
  await assert.rejects(verifyManifest(options), /标签 URL/);
  await writeFile(latestPath, original);
  const sumPath = join(options.output, 'SHA256SUMS'); // 缺摘要项必须失败
  const sums = await readFile(sumPath, 'utf8');
  await writeFile(sumPath, sums.split('\n').slice(1).join('\n'));
  await assert.rejects(verifyManifest(options), /不完整/);
  await writeFile(sumPath, sums);
  const manifestPath = join(options.output, 'release-manifest.json'); // 资产长度漂移
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  manifest.assets[0].size += 1;
  await writeFile(manifestPath, JSON.stringify(manifest));
  await assert.rejects(verifyManifest(options), /资产摘要/);
});

test('平台 prepare 跳过含符号链接的 .app，只收集三个 Mac 资产并拒绝覆盖或缺签名', async t => {
  const root = await temporary(t); // 模拟 Tauri bundle 输出
  const source = join(root, 'bundle'); // .app 内不用于 workflow artifact
  const output = join(root, 'staged'); // 上传临时目录
  await mkdir(join(source, 'macos/BuddyMux.app'), { recursive: true });
  await mkdir(join(source, 'dmg'));
  await writeFile(join(source, 'macos/BuddyMux.app/ignored'), 'not uploaded');
  await writeFile(join(source, 'macos/BuddyMux.app.tar.gz'), 'archive');
  await writeFile(join(source, 'macos/BuddyMux.app.tar.gz.sig'), 'signature');
  await writeFile(join(source, 'dmg/BuddyMux_0.2.0_aarch64.dmg'), 'installer');
  const options = { source, output, platform: 'darwin-aarch64', version: '0.2.0' }; // 仅验证收集，不在 prepare 阶段声称签名有效
  await prepareArtifacts(options);
  assert.equal((await readdir(output)).length, 3);
  await assert.rejects(prepareArtifacts(options), { code: 'EEXIST' });
  await rm(join(source, 'macos/BuddyMux.app.tar.gz.sig'));
  await assert.rejects(prepareArtifacts({ ...options, output: join(root, 'missing') }), /签名缺失/);
});

test('GitHub 门禁只解析已存在标签，拒绝公开版、草稿、私有仓库及可变标签', async () => {
  const sha = 'a'.repeat(40); // 测试 commit，不执行 Git 命令
  const api = async (path: string) => { // 本地假 API，不访问网络
    if (path === '') return { private: false };
    if (path.startsWith('git/ref/')) return { object: { type: 'tag', sha: 'b'.repeat(40) } };
    if (path.startsWith('git/tags/')) return { object: { type: 'commit', sha } };
    if (path.startsWith('releases/tags/')) return null;
    if (path.startsWith('releases?')) return [];
    throw new Error('unexpected API');
  };
  assert.equal(await releaseGate(api, 'v0.2.0'), sha);
  const history = async (path: string) => path.startsWith('releases?') // 模拟稳定版、草稿和预发布历史
    ? [{ tag_name: 'v0.9.1' }, { tag_name: 'v1.0.0', draft: true }, { tag_name: 'v2.0.0-beta', prerelease: true }] : api(path);
  assert.equal(await releaseGate(history, 'v0.10.0'), sha);
  await assert.rejects(releaseGate(history, 'v0.9.0'), /高于已公开稳定版/);
  for (const draft of [true, false]) await assert.rejects(releaseGate(async (path: string) => path.startsWith('releases/tags/') ? { draft } : api(path), 'v0.2.0'), /拒绝覆盖/);
  await assert.rejects(releaseGate(async (path: string) => path.startsWith('releases?') ? [{ tag_name: 'v0.2.0', draft: true }] : api(path), 'v0.2.0'), /拒绝覆盖/);
  await assert.rejects(releaseGate(async (path: string) => path === '' ? { private: true } : api(path), 'v0.2.0'), /public/);
  await assert.rejects(resolveTag(api, 'v0.2.0;echo bad'));
});

test('草稿上传只 POST draft=true，完整资产按 SHA256 复核且不会 publish、改 tag 或覆盖', async t => {
  const options = await assetFixture(t); // 完整候选数据
  await generateManifest(options);
  const sha = 'a'.repeat(40); // 已审核标签 commit
  const calls: any[] = []; // 所有远端操作只能进入 mock
  const assets: any[] = []; // 假 GitHub 资产
  const api = async (path: string, request: any = {}) => {
    calls.push({ path, request });
    if (path === '') return { private: false };
    if (path.startsWith('git/ref/')) return { object: { type: 'commit', sha } };
    if (path.startsWith('releases/tags/')) return null;
    if (path.startsWith('releases?')) return [];
    if (path === 'releases' && request.method === 'POST') { assert.equal(request.body.draft, true); assert.equal(request.body.make_latest, 'false'); return { id: 1, draft: true }; }
    if (path === 'releases/1') return { id: 1, draft: true, tag_name: options.tag };
    if (path.startsWith('https://uploads.github.com/')) {
      const name = new URL(path).searchParams.get('name'); // 模拟远端摘要
      assets.push({ name, size: request.body.length, state: 'uploaded', digest: `sha256:${createHash('sha256').update(request.body).digest('hex')}` });
      return {};
    }
    if (path.startsWith('releases/1/assets?')) return assets;
    throw new Error('unexpected API');
  };
  assert.equal(await publishDraft({ ...options, api, sha }), 1);
  assert.equal(assets.length, 8);
  assert.equal(calls.filter(call => call.request.method === 'POST').length, 9);
  assert.ok(calls.every(call => !['PATCH', 'PUT', 'DELETE'].includes(call.request.method)));
  await assert.rejects(publishDraft({ ...options, api, sha: 'c'.repeat(40) }), /标签在构建期间发生变化/);
});

test('workflow 仅手动 stable 标签候选，平台 action 不写 release，最终 job 独立验签且仅创建草稿', async () => {
  const workflow = await readFile(new URL('../.github/workflows/release-candidate.yml', import.meta.url), 'utf8'); // 静态回归，不声称经过 Actions 运行验证
  assert.match(workflow, /workflow_dispatch:/);
  assert.doesNotMatch(workflow, /^  (push|pull_request|release):/m);
  assert.match(workflow, /cancel-in-progress: false/);
  assert.match(workflow, /build:[\s\S]*permissions:\n      contents: read/);
  assert.match(workflow, /publish-draft:[\s\S]*permissions:\n      contents: write/);
  assert.match(workflow, /runner: macos-15/);
  assert.doesNotMatch(workflow, /runner: macos-14/); // macOS 14 runner 已于 2026-11-02 退役
  assert.match(workflow, /target: aarch64-apple-darwin/);
  assert.match(workflow, /target: x86_64-pc-windows-msvc/);
  assert.match(workflow, /bundles: app,dmg/);
  assert.match(workflow, /bundles: nsis/);
  assert.match(workflow, /tauri-apps\/tauri-action@v1/);
  assert.match(workflow, /tauriScript: pnpm exec tauri/);
  assert.match(workflow, /uploadUpdaterJson: false/);
  assert.doesNotMatch(workflow, /(?:tagName|releaseId|releaseName):/);
  assert.match(workflow, /-- --locked/);
  assert.match(workflow, /pnpm install --frozen-lockfile/);
  assert.doesNotMatch(workflow, /persist-credentials: true/);
  assert.equal((workflow.match(/persist-credentials: false/g) ?? []).length, 4);
  assert.equal((workflow.match(/environment: release-candidate/g) ?? []).length, 2);
  assert.match(workflow, /publish-draft:[\s\S]*needs: \[preflight, build\][\s\S]*contents: write/);
  assert.match(workflow, /merge-multiple: false/);
  for (const line of workflow.split('\n').filter(line => line.includes('run:'))) assert.ok(!line.includes('${{'), 'run 命令不得嵌入表达式输入');
});

test('GitHub 客户端不泄露错误正文或凭据，404 缺失只在显式允许时通过', async () => {
  const api = githubClient('test-only-in-memory-token', async () => new Response('sensitive upstream message', { status: 403 })); // 无真实网络
  await assert.rejects(api('releases'), error => error.message === 'GitHub 候选发布 API 失败（403）');
  const missing = githubClient('test-only-in-memory-token', async () => new Response('', { status: 404 }));
  assert.equal(await missing('releases/tags/v0.2.0', { allowMissing: true }), null);
  await assert.rejects(missing('git/ref/tags/v0.2.0'), /404/);
});

test('GitHub 客户端根路径请求不带尾斜杠，子路径保留单斜杠', async () => {
  const urls: string[] = [];
  const api = githubClient('test-only-in-memory-token', async url => {
    urls.push(url); // 只记录 URL，不发真实请求
    return new Response('{}', { status: 200 });
  });
  await api(''); // 仓库根路径用于 public 仓库门禁
  await api('releases'); // 普通子路径
  await api('https://uploads.github.com/repos/BuddyMux/buddy-mux/releases/1/assets?name=x'); // 上传端点
  assert.deepEqual(urls, [
    `https://api.github.com/repos/${releaseRepository}`,
    `https://api.github.com/repos/${releaseRepository}/releases`,
    'https://uploads.github.com/repos/BuddyMux/buddy-mux/releases/1/assets?name=x',
  ]);
});
