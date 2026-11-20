<script setup lang="ts">
import { computed, ref } from 'vue';
import { api, parseAppState, type AppState } from '../api';
import { confirmDiscard, errorMessage } from '../model';
import { confirm, notify } from '../feedback';
import UiButton from './UiButton.vue';
import UiSheet from './UiSheet.vue';

const props = defineProps<{ state: AppState }>();
const emit = defineEmits<{ close: []; imported: [state: AppState] }>();
const visible = ref(true);
const busy = ref('');
const error = ref('');
const importText = ref('');
const exportText = ref('');
const fileInput = ref<HTMLInputElement | null>(null);
const dirty = computed(() => !!importText.value.trim());
const managementOrigin = window.location.origin;
const gatewayAddress = computed(() => props.state.gateway.port > 0 ? `http://127.0.0.1:${props.state.gateway.port}/v1` : '尚未分配端口');
const gatewayToken = ref('');
const tokenRevealed = ref(false);
const tokenLoading = ref(false);

async function revealToken() {
  if (tokenRevealed.value || tokenLoading.value) return;
  tokenLoading.value = true;
  try {
    const result = await api.request<{ token: string }>('/api/gateway/token');
    if (typeof result?.token !== 'string' || !result.token) throw new Error('本机服务返回的凭据格式无效');
    gatewayToken.value = result.token;
    tokenRevealed.value = true;
  } catch (cause) { error.value = `读取本机网关凭据失败。${errorMessage(cause)}`; }
  finally { tokenLoading.value = false; }
}
function hideToken() { gatewayToken.value = ''; tokenRevealed.value = false; }
async function copy(text: string, successMessage = '已复制') {
  try { await navigator.clipboard.writeText(text); notify(successMessage); }
  catch { error.value = '无法访问剪贴板，请选中文字手动复制。'; }
}
async function close() {
  if (busy.value || !await confirmDiscard(dirty.value)) return;
  visible.value = false;
  hideToken();
  emit('close');
}
async function exportConfig() {
  if (busy.value) return;
  error.value = '';
  busy.value = 'export';
  try {
    const result = await api.post<{ providers: unknown[]; routes: unknown[] }>('/api/export');
    exportText.value = JSON.stringify(result, null, 2);
    const blob = new Blob([exportText.value], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `buddymux-${new Date().toISOString().slice(0, 10)}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
    notify('已生成无秘密配置。导入后需要重新填写凭据。');
  } catch (cause) { error.value = `导出失败。${errorMessage(cause)}`; }
  finally { busy.value = ''; }
}
async function readFile(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  if (file.size > 2 * 1024 * 1024) { error.value = '文件超过 2 MB，请检查是否选中了正确的配置导出文件。'; input.value = ''; return; }
  try { importText.value = await file.text(); error.value = ''; }
  catch { error.value = '无法读取所选文件，请重试。'; }
  finally { input.value = ''; }
}
async function importConfig() {
  if (busy.value || !importText.value.trim()) return;
  error.value = '';
  let payload: unknown;
  try {
    payload = JSON.parse(importText.value);
    if (!payload || typeof payload !== 'object' || !Array.isArray((payload as any).providers) || !Array.isArray((payload as any).routes)) throw new Error('请使用包含 providers 和 routes 的 BuddyMux 安全导出格式');
  } catch (cause) { error.value = `无法读取导入配置。${errorMessage(cause)}`; return; }
  const ok = await confirm({
    title: '导入配置',
    message: '导入将增量合并配置；code、ID 或 alias 碰撞会拒绝，不覆盖现有定义。凭据需另行填写。',
    confirmLabel: '导入并合并',
    cancelLabel: '返回检查',
  });
  if (!ok || busy.value) return;
  busy.value = 'import';
  try {
    const next = parseAppState(await api.post<AppState>('/api/import', payload));
    emit('imported', next);
    importText.value = '';
    notify(`${state.mode === 'demo' ? '演示配置' : '配置'}已导入并保存；尚需检查应用与同步版本。`);
  } catch (cause) { error.value = `导入未完成，输入已保留。${errorMessage(cause)}`; }
  finally { busy.value = ''; }
}
</script>

<template>
  <UiSheet :open="visible" title="设置" eyebrow="RUNTIME & TRANSFER" placement="right" width="640px" @close="close">
    <div class="bm-settings-form">
      <div v-if="error" class="bm-alert bm-alert--error mb-5" role="alert"><span class="bm-alert-mark">!</span><span>{{ error }}</span></div>

      <section class="bm-form-section border-t-0 pt-0 mt-0">
        <span class="bm-section-kicker">01 · Runtime</span><h3>运行与安全</h3>
        <dl class="mt-4 grid grid-cols-[118px_1fr] gap-y-4 text-[12px]">
          <dt class="text-bm-secondary">当前模式</dt><dd class="m-0" :class="state.mode === 'demo' ? 'text-bm-pending' : ''">{{ state.mode === 'demo' ? '演示模式 · 临时数据与内存演示凭据' : '真实模式 · 系统凭据库，不作明文降级' }}</dd>
          <dt class="text-bm-secondary">管理端地址</dt><dd class="bm-break-anywhere m-0 font-mono">{{ managementOrigin }}</dd>
          <dt class="text-bm-secondary">推理端地址</dt><dd class="bm-break-anywhere m-0 font-mono">{{ gatewayAddress }}</dd>
          <dt class="text-bm-secondary">本机网关 Bearer</dt><dd class="m-0"><UiButton v-if="!tokenRevealed" variant="quiet" size="sm" :loading="tokenLoading" @click="revealToken">显示本机网关凭据</UiButton><template v-else><code class="bm-break-anywhere block">{{ gatewayToken }}</code><UiButton variant="quiet" size="sm" @click="copy(gatewayToken)">复制</UiButton><UiButton variant="quiet" size="sm" @click="hideToken">隐藏</UiButton></template></dd>
        </dl>
        <p class="bm-field-help">本机网关 Bearer 就是同步到 WorkBuddy 后模型条目的 apiKey，仅用于本机推理鉴权；它与上游 API Key 是不同凭据，上游秘密本界面仍不回显。关闭管理页不会停止网关。</p>
      </section>

      <section class="bm-form-section">
        <span class="bm-section-kicker">02 · Sync target</span><h3>WorkBuddy 同步位置</h3>
        <p v-if="state.mode === 'demo'" class="mt-2 text-[12px] text-bm-pending">临时演示配置，不是你的 WorkBuddy 配置。</p>
        <div class="bm-readonly mt-4"><span class="block text-[10px] font-semibold">当前同步目标（CLI 指定，只读）</span><code class="bm-break-anywhere mt-2 block text-[11px]">{{ state.workbuddy.path || '未指定同步路径' }}</code><UiButton v-if="state.workbuddy.path" variant="quiet" size="sm" class="mt-2" @click="copy(state.workbuddy.path)">复制路径</UiButton></div>
        <p class="bm-field-help">要更改同步目标，请使用 CLI 的同步路径参数重新启动。界面不会修改同步位置。</p>
        <dl class="mt-4 grid grid-cols-[118px_1fr] gap-y-4 text-[12px]"><dt class="text-bm-secondary">最后同步版本</dt><dd class="m-0">{{ state.versions.synced === null ? '尚未同步' : `v${state.versions.synced}` }}</dd><dt class="text-bm-secondary">真实备份回执</dt><dd class="bm-break-anywhere m-0 font-mono">{{ state.workbuddy.lastBackup || '尚无备份回执' }}<UiButton v-if="state.workbuddy.lastBackup" variant="quiet" size="sm" class="ml-2" @click="copy(state.workbuddy.lastBackup)">复制备份位置</UiButton></dd><dt class="text-bm-secondary">客户端刷新</dt><dd class="m-0">尚未确认</dd></dl>
        <p v-if="state.workbuddy.lastError" class="bm-break-anywhere mt-3 text-[12px] text-bm-danger">未确认上次同步成功：{{ state.workbuddy.lastError }}</p>
      </section>

      <section class="bm-form-section">
        <span class="bm-section-kicker">03 · Transfer</span><h3>导入与导出</h3>
        <p class="bm-field-help">导出只含安全定义，不含 API Key、请求头值或本机网关 token。导入增量合并，不静默覆盖碰撞条目。</p>
        <div class="mt-4 flex flex-wrap gap-2"><UiButton :loading="busy === 'export'" :disabled="!!busy" @click="exportConfig">导出无秘密配置</UiButton><UiButton :disabled="!!busy" @click="fileInput?.click()">选择 JSON 文件</UiButton><input ref="fileInput" type="file" accept=".json,application/json" class="bm-visually-hidden" tabindex="-1" aria-label="导入配置文件" @change="readFile" /></div>
        <details class="mt-4 border-t border-bm-line pt-4"><summary class="cursor-pointer text-[12px] font-semibold text-bm-accent">高级：粘贴配置 JSON</summary>
          <label class="bm-field mt-4"><span class="bm-field-label">导入配置 JSON</span><textarea v-model="importText" class="bm-textarea font-mono" rows="8" spellcheck="false" :disabled="!!busy" aria-describedby="import-help" /><span id="import-help" class="bm-field-help">可先检查内容再导入；失败时保留输入。请勿在这里粘贴秘密。</span></label>
          <UiButton class="mt-3" variant="primary" :loading="busy === 'import'" :disabled="!!busy || !importText.trim()" @click="importConfig">导入并合并</UiButton>
          <details v-if="exportText" class="mt-5"><summary class="cursor-pointer text-[12px] font-semibold text-bm-accent">查看本次导出内容</summary><pre class="bm-readonly mt-2 max-h-[300px] overflow-auto font-mono text-[10px]">{{ exportText }}</pre></details>
        </details>
      </section>
    </div>
    <template #footer><UiButton :disabled="!!busy" @click="close">关闭设置</UiButton></template>
  </UiSheet>
</template>
