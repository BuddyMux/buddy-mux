<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { acceptUpdateState, updateClient, updateState } from '../updates';
import { confirm, confirmState } from '../feedback';
import UiButton from './UiButton.vue';

const props = withDefaults(defineProps<{ blockedReason?: string }>(), { blockedReason: '' }); // 未保存内容或业务写入门禁
const pending = ref(false); // 当前更新操作等待回执
const localError = ref(''); // 本次操作错误
const active = computed(() => pending.value || ['checking', 'downloading', 'installing'].includes(updateState.value?.phase ?? '')); // 主机更新操作进行中
const labels = { disabled: '更新暂不可用', idle: '尚未检查更新', checking: '正在检查更新…', upToDate: '当前已是最新版本', available: '发现新版本', downloading: '正在下载并验证…', ready: '更新已下载并通过签名验证', installing: '正在排空连接并安装…', error: '更新未完成' }; // 更新阶段中文提示
const progress = computed(() => { // 可用时显示真实字节百分比，不伪造下载进度
  const state = updateState.value; // 最近主机回执
  return state?.totalBytes ? Math.min(100, Math.floor(state.downloadedBytes / state.totalBytes * 100)) : null;
});

/** refreshUpdate（重新读取更新会话）：无网络检查，不打断后台下载。 */
async function refreshUpdate() {
  try { acceptUpdateState(await updateClient.getState()); }
  catch { localError.value = '无法读取更新状态，请重试。'; }
}
onMounted(refreshUpdate);

/** runUpdate（执行单次更新操作）：失败后重新读取主机状态，不仅依赖短暂提示。 */
async function runUpdate(operation: () => Promise<unknown>) {
  if (active.value) return;
  pending.value = true;
  localError.value = '';
  try { acceptUpdateState(await operation()); }
  catch { localError.value = '更新操作未完成，请查看原因后重试。'; await refreshUpdate(); }
  finally { pending.value = false; }
}

/** checkUpdate（检查可用正式版）：不下载、不安装、不停止网关。 */
async function checkUpdate() { await runUpdate(() => updateClient.check()); }

/** downloadUpdate（确认下载候选版本）：下载完成后仍等待安装确认。 */
async function downloadUpdate() {
  const version = updateState.value?.version; // 用户确认的候选版本
  if (!version || !updateState.value.canDownload || active.value || confirmState.open) return;
  const retrying = updateState.value.phase === 'error'; // 失败候选的下载重试状态
  const accepted = await confirm({ title: `${retrying ? '重试下载' : '下载'} BuddyMux ${version}`, message: '将从 GitHub Releases 下载更新并验证签名。下载期间网关继续运行，不会自动安装或重启。', confirmLabel: retrying ? '重试下载' : '下载更新', cancelLabel: '稍后' }); // 下载确认回执
  if (!accepted || updateState.value?.version !== version) return;
  await runUpdate(() => updateClient.download(version));
}

/** installUpdate（确认安装并重启）：先检查编辑门禁，安装前排空逻辑由 Rust 主机保障。 */
async function installUpdate() {
  const version = updateState.value?.version; // 用户确认的已验签版本
  if (!version || !updateState.value.canInstall || active.value || props.blockedReason || confirmState.open) return;
  const retrying = updateState.value.phase === 'error'; // 安装失败后保留的验签包
  const accepted = await confirm({ title: `${retrying ? '重试安装' : '安装'} BuddyMux ${version} 并重启`, message: '应用将停止接收新的推理请求，最多等待 5 秒让在途请求结束，仍未完成的连接会被取消。随后安装更新并重新启动；配置、凭据和主动停止网关的状态保留。请先结束当前推理任务。', confirmLabel: retrying ? '重试安装并重启' : '安装并重启', cancelLabel: '暂不安装' }); // 安装与中断确认
  if (!accepted || props.blockedReason || !updateState.value?.canInstall || updateState.value.version !== version) return;
  await runUpdate(() => updateClient.install(version));
}
</script>

<template>
  <section aria-label="应用版本与更新" :aria-busy="active">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h3 class="font-semibold">BuddyMux <span class="ml-1 font-mono text-bm-secondary">{{ updateState?.currentVersion ?? '版本读取中…' }}</span></h3>
        <p class="mt-1 text-caption text-bm-secondary">正式版 · GitHub Releases · 签名整包更新</p>
      </div>
      <UiButton :loading="updateState?.phase === 'checking'" :disabled="active || updateState?.phase === 'disabled' || updateState?.phase === 'ready'" @click="checkUpdate">{{ updateState?.phase === 'error' ? '重新检查' : '检查更新' }}</UiButton>
    </div>
    <div class="mt-4 border-t border-bm-line pt-4" role="status" aria-live="polite" aria-atomic="true">
      <p class="font-medium">{{ updateState ? labels[updateState.phase] : '正在读取更新状态…' }}<span v-if="updateState?.version" class="ml-2 font-mono">{{ updateState.version }}</span></p>
      <p v-if="updateState?.message" class="mt-2 text-caption text-bm-secondary">{{ updateState.message }}</p>
      <template v-if="updateState?.phase === 'downloading'">
        <progress class="mt-3 w-full accent-bm-accent" :value="progress ?? undefined" :max="100" aria-label="更新包下载进度" />
        <p class="mt-1 font-mono text-caption text-bm-secondary">{{ (updateState.downloadedBytes / 1024 / 1024).toFixed(1) }} MB<span v-if="updateState.totalBytes !== null"> / {{ (updateState.totalBytes / 1024 / 1024).toFixed(1) }} MB</span><span v-if="progress !== null"> · {{ progress }}%</span></p>
      </template>
    </div>
    <div v-if="localError" class="bm-alert bm-alert--error mt-4" role="alert">{{ localError }}</div>
    <div v-if="updateState?.notes" class="mt-4">
      <h4 class="text-caption font-semibold">更新说明</h4>
      <p class="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-words text-caption text-bm-secondary">{{ updateState.notes }}</p>
    </div>
    <div v-if="updateState?.canDownload || updateState?.canInstall" class="mt-4 flex flex-wrap items-center gap-3">
      <UiButton v-if="updateState.canDownload" variant="primary" :disabled="active" @click="downloadUpdate">{{ updateState.phase === 'error' ? '重试下载' : '下载更新' }}</UiButton>
      <UiButton v-if="updateState.canInstall" variant="primary" :disabled="active || !!blockedReason" :title="blockedReason || undefined" @click="installUpdate">{{ updateState.phase === 'error' ? '重试安装并重启' : '安装并重启' }}</UiButton>
      <span class="text-caption text-bm-secondary">{{ updateState.canInstall ? '不会未经确认自动安装。' : '下载期间不影响网关。' }}</span>
    </div>
    <p v-if="blockedReason && updateState?.canInstall" class="mt-3 text-caption text-bm-pending" role="status">{{ blockedReason }}</p>
    <p class="bm-field-help mt-4">后台仅定期检查新版本，不自动下载或安装。更新不会写入工具配置。下载失败、验签失败可重试；安装包在退出应用后需重新下载。</p>
  </section>
</template>
