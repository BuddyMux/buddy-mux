<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue';
import { DropdownMenuItem } from 'reka-ui';
import type { ModelRoute, PublicProvider } from '@buddymux/contracts';
import { api, parseAppState, type AppState } from './api';
import { errorMessage, filterRoutes, loadView, versionState } from './model';
import { confirm, notify } from './feedback';
import ProviderDialog from './components/ProviderDialog.vue';
import DiscoverDialog from './components/DiscoverDialog.vue';
import RouteDrawer from './components/RouteDrawer.vue';
import SettingsDrawer from './components/SettingsDrawer.vue';
import StatusStrip from './components/StatusStrip.vue';
import ProviderNav from './components/ProviderNav.vue';
import RouteList from './components/RouteList.vue';
import UiButton from './components/UiButton.vue';
import UiConfirmHost from './components/UiConfirmHost.vue';
import UiIcon from './components/UiIcon.vue';
import UiMenu from './components/UiMenu.vue';
import UiSheet from './components/UiSheet.vue';
import UiToastHost from './components/UiToastHost.vue';

const state = ref<AppState | null>(null);
const loading = ref(true);
const readError = ref('');
const operationError = ref('');
const actionBusy = reactive<Record<string, boolean>>(Object.create(null));
const actionErrors = reactive<Record<string, string>>(Object.create(null));
const rowBusy = reactive<Record<string, boolean>>(Object.create(null));
const rowErrors = reactive<Record<string, string>>(Object.create(null));
const selected = ref('');
const query = ref('');
const status = ref('all');
const providerOpen = ref(false);
const editingProvider = ref<PublicProvider | null>(null);
const discovering = ref<{ provider: PublicProvider; manual: boolean } | null>(null);
const editingRoute = ref<ModelRoute | null>(null);
const settingsOpen = ref(false);
const mobileNav = ref(false);
const providerPicker = ref(false);
const pickerId = ref('');
const pendingManual = ref(false);
const syncOpen = ref(false);
const knownDemoEndpoint = ref('');
let sessionReady = false;
let disposed = false;
let refreshController: AbortController | undefined;
let sessionController: AbortController | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
let requestVersion = 0;
const mutations = ref(0);
let stopObservingMutations: (() => void) | undefined;

const view = computed(() => loadView(state.value, loading.value, readError.value));
const selectedProvider = computed(() => state.value?.providers.find(provider => provider.id === selected.value));
const providerRoutes = computed(() => state.value?.routes.filter(route => !selected.value || route.providerId === selected.value) ?? []);
const visibleRoutes = computed(() => filterRoutes(state.value?.routes ?? [], { providerId: selected.value, query: query.value, status: status.value }));
const enabledCount = computed(() => state.value?.routes.filter(route => route.enabled).length ?? 0);
const versions = computed(() => state.value ? versionState(state.value.versions) : null);
const modalOpen = computed(() => providerOpen.value || !!discovering.value || !!editingRoute.value || settingsOpen.value || syncOpen.value || providerPicker.value || mobileNav.value);
const gatewayLabels = { stopped: '已停止', starting: '启动中…', running: '运行中', stopping: '停止中…', error: '启动失败 / 状态待确认' };
const gatewayBusy = computed(() => !!actionBusy.start || !!actionBusy.stop || !!actionBusy.apply || state.value?.gateway.state === 'starting' || state.value?.gateway.state === 'stopping');
const defaultEndpoint = computed(() => state.value?.mode === 'demo' ? state.value.providers[0]?.endpoint ?? knownDemoEndpoint.value : '');
const selectedProtocol = computed(() => selectedProvider.value?.protocol === 'responses' ? 'OpenAI Responses' : 'OpenAI Chat Completions');
const applyDisabledReason = computed(() => {
  if (!state.value) return '配置尚未读取';
  if (gatewayBusy.value) return '网关操作进行中';
  if (state.value.gateway.state !== 'running') return '网关未运行，请先启动';
  if (modalOpen.value) return '请先关闭当前弹窗';
  if (versions.value?.applied === 'same' && !actionErrors.apply) return '已应用到当前保存版本';
  return '';
});
const syncDisabledReason = computed(() => {
  if (!state.value) return '配置尚未读取';
  if (modalOpen.value) return '请先关闭当前弹窗';
  if (actionBusy.sync) return '正在同步';
  if (!state.value.workbuddy.path) return 'CLI 未指定同步路径';
  return '';
});
const statusOptions = [
  { value: 'all', label: '全部' },
  { value: 'enabled', label: '已启用' },
  { value: 'disabled', label: '已禁用' },
];

function beginMutation() {
  mutations.value++;
  requestVersion++;
  refreshController?.abort();
  loading.value = false;
}
function finishMutation() {
  mutations.value--;
  if (!mutations.value && !disposed) void refresh();
}
function acceptMutationState(next: AppState) {
  requestVersion++;
  refreshController?.abort();
  loading.value = false;
  setState(next);
}
function setState(next: AppState) {
  state.value = parseAppState(next);
  if (next.mode === 'demo' && next.providers[0]) knownDemoEndpoint.value = next.providers[0].endpoint;
  if (selected.value && !next.providers.some(provider => provider.id === selected.value)) selected.value = '';
}
async function refresh() {
  if (disposed || mutations.value > 0) return;
  const version = ++requestVersion;
  refreshController?.abort();
  refreshController = new AbortController();
  const signal = refreshController.signal;
  loading.value = true;
  try {
    if (!sessionReady) {
      sessionController?.abort();
      sessionController = new AbortController();
      await api.session(window.location.href, url => history.replaceState(history.state, '', url), sessionController.signal);
      sessionReady = true;
    }
    const result = await api.request<AppState>('/api/state', { signal });
    if (version === requestVersion && !disposed) { setState(result); readError.value = ''; }
  } catch (cause) {
    if (!signal.aborted && !sessionController?.signal.aborted && version === requestVersion) readError.value = errorMessage(cause);
  } finally { if (version === requestVersion) loading.value = false; }
}
function schedulePoll() {
  timer = setTimeout(async () => {
    if (disposed) return;
    if (sessionReady && mutations.value === 0 && !document.hidden) await refresh();
    schedulePoll();
  }, 5000);
}
function createProvider() { mobileNav.value = false; editingProvider.value = null; providerOpen.value = true; }
function editProvider() { if (!selectedProvider.value) return; editingProvider.value = JSON.parse(JSON.stringify(selectedProvider.value)) as PublicProvider; providerOpen.value = true; }
async function providerSaved(id?: string) { providerOpen.value = false; editingProvider.value = null; if (id) selected.value = id; await refresh(); notify('Provider 已保存。网关应用与文件同步分别记录。'); }
function chooseProvider(id: string) { selected.value = id; mobileNav.value = false; query.value = ''; }
function addModels(manual: boolean) {
  if (!state.value?.providers.length) { createProvider(); return; }
  if (selectedProvider.value) { discovering.value = { provider: selectedProvider.value, manual }; return; }
  if (state.value.providers.length === 1) { discovering.value = { provider: state.value.providers[0]!, manual }; return; }
  pendingManual.value = manual;
  pickerId.value = '';
  providerPicker.value = true;
}
function confirmProviderPicker() {
  const provider = state.value?.providers.find(item => item.id === pickerId.value);
  if (!provider) return;
  providerPicker.value = false;
  discovering.value = { provider, manual: pendingManual.value };
}
function openRoute(route: ModelRoute) { editingRoute.value = JSON.parse(JSON.stringify(route)) as ModelRoute; }
async function routeSaved() { editingRoute.value = null; await refresh(); notify('能力声明已保存；不代表上游已验证。'); }
async function copy(value: string, successMessage = '已复制完整原值') {
  try { await navigator.clipboard.writeText(value); notify(successMessage); }
  catch { operationError.value = '无法访问剪贴板，请选中文字手动复制。'; }
}
const tokenLoading = ref(false);
async function copyGatewayToken() {
  if (tokenLoading.value) return;
  tokenLoading.value = true;
  try {
    const result = await api.request<{ token: string }>('/api/gateway/token');
    if (typeof result?.token !== 'string' || !result.token) throw new Error('本机服务返回的凭据格式无效');
    await copy(result.token, '已复制本机网关 Bearer（所有模型共用）');
  } catch (cause) { operationError.value = `读取本机网关凭据失败。${errorMessage(cause)}`; }
  finally { tokenLoading.value = false; }
}
async function changeRoute(route: ModelRoute, field: 'enabled', value: boolean) {
  if (rowBusy[route.id]) return;
  rowBusy[route.id] = true;
  rowErrors[route.id] = '';
  try {
    await api.request<AppState>(`/api/routes/${encodeURIComponent(route.id)}`, { method: 'PUT', body: JSON.stringify({ [field]: value }) });
    await refresh();
    notify(value ? '已启用：该路由将进入网关与 WorkBuddy，请查看应用与同步版本。' : '已停用：该路由将从网关与下次同步的 WorkBuddy 配置中移除。');
  } catch (cause) { rowErrors[route.id] = `保存失败，保留最后确认状态。${errorMessage(cause)}`; }
  finally { rowBusy[route.id] = false; }
}
async function removeRoute(route: ModelRoute) {
  if (rowBusy[route.id]) return;
  const ok = await confirm({
    title: `删除 ${route.alias}？`,
    message: '将删除保存的路由。网关需应用、WorkBuddy 需同步后才更新；不会立即撤销外部状态。',
    confirmLabel: '删除路由',
    cancelLabel: '保留路由',
    tone: 'danger',
  });
  if (!ok) return;
  rowBusy[route.id] = true;
  rowErrors[route.id] = '';
  try {
    await api.request<AppState>(`/api/routes/${encodeURIComponent(route.id)}`, { method: 'DELETE' });
    await refresh();
    notify('保存的路由已删除；请检查应用与同步版本。');
    document.querySelector<HTMLElement>('#routes-workspace')?.focus();
  } catch (cause) { rowErrors[route.id] = `删除未获确认，保留最后显示状态。${errorMessage(cause)}`; }
  finally { rowBusy[route.id] = false; }
}
async function removeProvider() {
  const provider = selectedProvider.value;
  if (!provider || actionBusy.deleteProvider) return;
  const routes = state.value!.routes.filter(route => route.providerId === provider.id);
  const ok = await confirm({
    title: '删除 Provider？',
    message: `将删除 Provider ${provider.code} 及 ${routes.length} 条路由，其中 ${routes.filter(route => route.enabled).length} 条已启用。下一次同步将按新的启用状态替换本工具条目。`,
    confirmLabel: '删除 Provider',
    cancelLabel: '保留 Provider',
    tone: 'danger',
  });
  if (!ok) return;
  actionBusy.deleteProvider = true;
  operationError.value = '';
  try {
    await api.request<AppState>(`/api/providers/${encodeURIComponent(provider.id)}`, { method: 'DELETE' });
    await refresh();
    notify('Provider 及关联路由已从保存配置删除。');
    document.querySelector<HTMLElement>('#routes-workspace')?.focus();
  } catch (cause) { operationError.value = `Provider 删除未完成。${errorMessage(cause)}`; }
  finally { actionBusy.deleteProvider = false; }
}
async function gatewayAction(action: 'start' | 'stop' | 'apply') {
  if (!state.value || actionBusy[action] || gatewayBusy.value) return;
  if (action === 'stop') {
    const ok = await confirm({
      title: '停止网关？',
      message: 'WorkBuddy 中已有条目会保留；停止后请求将不可用，活动请求可能结束。',
      confirmLabel: '停止网关',
      cancelLabel: '继续运行',
      tone: 'danger',
    });
    if (!ok) return;
  }
  actionBusy[action] = true;
  actionErrors[action] = '';
  try {
    const result = await api.post<AppState>(`/api/gateway/${action}`);
    await refresh();
    if (action === 'apply') notify(result.versions.applied === null ? '已收到应用回执，请查看版本状态。' : `网关已应用 v${result.versions.applied}。`);
    else if (action === 'start') notify(result.gateway.state === 'running' ? '网关已确认运行。关闭此页面不会停止网关。' : '已收到启动回执，请查看网关状态。');
    else notify(result.gateway.state === 'stopped' ? '网关已停止，已写入 WorkBuddy 的条目保留。' : '已收到停止回执，请查看网关状态。');
  } catch (cause) {
    actionErrors[action] = `${action === 'apply' ? '应用未完成' : action === 'start' ? '启动未完成' : '停止未完成，状态待确认'}。${errorMessage(cause)}`;
    await refresh();
  } finally { actionBusy[action] = false; }
}
function openSync() { if (modalOpen.value || !state.value) return; syncOpen.value = true; }
async function sync() {
  if (actionBusy.sync || !state.value) return;
  actionBusy.sync = true;
  actionErrors.sync = '';
  try {
    const result = await api.post<AppState>('/api/workbuddy/sync');
    syncOpen.value = false;
    notify(result.mode === 'demo' ? '演示同步完成：仅更新临时演示配置，未修改真实 WorkBuddy。' : '已同步到 WorkBuddy 配置文件。客户端是否刷新尚未确认。');
  } catch (cause) { actionErrors.sync = `尚未确认此次写入成功。${errorMessage(cause)}`; await refresh(); }
  finally { actionBusy.sync = false; }
}
function beforeUnload(event: BeforeUnloadEvent) { if (modalOpen.value) event.preventDefault(); }
onMounted(() => {
  stopObservingMutations = api.observeMutations({ start: beginMutation, commit: acceptMutationState, finish: finishMutation });
  void refresh();
  schedulePoll();
  window.addEventListener('beforeunload', beforeUnload);
});
onBeforeUnmount(() => { disposed = true; stopObservingMutations?.(); clearTimeout(timer); refreshController?.abort(); sessionController?.abort(); window.removeEventListener('beforeunload', beforeUnload); });
</script>

<template>
  <a class="bm-skip-link" href="#routes-workspace">跳到路由工作区</a>
  <div class="bm-app-shell flex h-dvh min-h-[660px] flex-col overflow-hidden bg-bm-surface text-bm-ink">
    <header class="bm-system-bar flex min-h-[64px] shrink-0 items-center justify-between gap-4 border-b border-bm-line bg-bm-raised px-6">
      <div class="flex min-w-0 items-center gap-3">
        <svg class="h-8 w-8 shrink-0" viewBox="0 0 36 36" fill="none" aria-hidden="true"><rect x="1" y="1" width="34" height="34" rx="6" stroke="#cbd2d7" /><path d="M9 11h7v7h11M9 25h7v-7h11" stroke="#2457d6" stroke-width="2" /><rect x="7" y="8" width="5" height="5" fill="#2457d6" /><rect x="24" y="15" width="5" height="5" fill="#2457d6" /><rect x="7" y="23" width="5" height="5" fill="#2457d6" /></svg>
        <div><div class="flex items-baseline gap-2"><span class="text-[18px] font-bold tracking-[-0.04em]">BuddyMux</span><span class="hidden font-mono text-[9px] uppercase tracking-[0.14em] text-bm-secondary sm:inline">Local router</span></div></div>
        <span v-if="state" class="ml-2 inline-flex items-center gap-1.5 border border-bm-line bg-bm-demo-soft px-2 py-1 font-mono text-[9px] font-bold uppercase tracking-[0.1em] text-bm-demo"><span class="h-1.5 w-1.5 bg-current" />{{ state.mode === 'demo' ? 'Demo' : 'Real' }}</span>
      </div>
      <div class="flex items-center gap-3" aria-label="网关控制">
        <div class="hidden items-center gap-2 border-r border-bm-line pr-4 md:flex"><span class="h-2 w-2 border" :class="state?.gateway.state === 'running' ? 'border-bm-success bg-bm-success' : state?.gateway.state === 'error' ? 'border-bm-danger bg-bm-danger' : 'border-bm-line-strong'" /><div><p class="font-mono text-[9px] uppercase tracking-[0.12em] text-bm-secondary">Gateway</p><p class="text-[11px] font-semibold">{{ actionBusy.start ? '启动中…' : actionBusy.stop ? '停止中…' : state ? gatewayLabels[state.gateway.state] : '待确认' }}</p></div></div>
        <button v-if="state?.gateway.state === 'running' && state.gateway.port > 0" type="button" class="hidden border-b border-dashed border-bm-accent font-mono text-[11px] text-bm-accent xl:inline" :aria-label="`复制推理端地址 http://127.0.0.1:${state.gateway.port}/v1`" @click="copy(`http://127.0.0.1:${state.gateway.port}/v1`)">127.0.0.1:{{ state.gateway.port }}/v1</button>
        <UiButton v-if="state?.gateway.state === 'running'" :loading="actionBusy.stop" :disabled="gatewayBusy" @click="gatewayAction('stop')"><UiIcon name="stop" :size="13" /><span class="hidden sm:inline">停止网关</span></UiButton>
        <UiButton v-else :loading="actionBusy.start" :disabled="!state || gatewayBusy" @click="gatewayAction('start')"><UiIcon name="play" :size="13" />{{ actionErrors.start ? '重试启动' : '启动网关' }}</UiButton>
        <UiButton :disabled="!state" aria-label="打开设置" title="设置" @click="settingsOpen = true"><UiIcon name="settings" :size="15" /></UiButton>
      </div>
    </header>

    <div v-if="state?.mode === 'demo'" class="flex shrink-0 items-center gap-2 border-b border-[#e2cfaa] bg-bm-demo-soft px-6 py-2 text-[11px] text-bm-demo"><span class="font-mono text-[9px] font-bold uppercase tracking-[0.12em]">Demo</span><span>临时数据、mock 上游与内存凭据；不会操作真实 WorkBuddy。</span></div>

    <div class="flex min-h-0 flex-1">
      <aside v-if="state" class="hidden w-[232px] shrink-0 border-r border-bm-line lg:block"><ProviderNav :providers="state.providers" :routes="state.routes" :selected="selected" @select="chooseProvider" @create="createProvider" /></aside>

      <main id="routes-workspace" class="flex min-w-0 flex-1 flex-col bg-bm-surface outline-none" tabindex="-1" aria-label="路由工作区">
        <StatusStrip v-if="state" class="shrink-0 xl:hidden" :state="state" :apply-error="actionErrors.apply || ''" :sync-error="actionErrors.sync || ''" />
        <section v-else class="flex min-h-14 shrink-0 items-center border-b border-bm-line bg-bm-subtle px-6 text-[12px] text-bm-secondary" aria-live="polite">{{ loading ? '正在读取会话与本地配置…' : '尚未取得配置事实；不会把读取失败视为空配置。' }}</section>

        <div class="min-h-0 flex-1 overflow-y-auto">
          <div v-if="view === 'loading'" class="px-8 py-12" role="status"><span class="bm-section-kicker">Reading local state</span><h1 class="mt-2 text-[28px] font-semibold tracking-[-0.04em]">正在读取配置</h1><p class="mt-2 text-[13px] text-bm-secondary">等待本地管理服务返回真实状态。</p><div class="mt-8 space-y-3"><div v-for="index in 6" :key="index" class="bm-skeleton h-3" :class="index % 3 === 0 ? 'w-1/3' : 'w-2/3'" /></div></div>

          <section v-else-if="view === 'error'" class="max-w-[680px] px-8 py-20" role="alert"><span class="bm-section-kicker !text-bm-danger">Connection interrupted</span><h1 class="mt-2 text-[30px] font-semibold tracking-[-0.04em]">无法读取本地配置</h1><p class="bm-break-anywhere mt-4 text-[14px] leading-7 text-bm-secondary">{{ readError }}</p><p class="mt-3 text-[13px] leading-6 text-bm-secondary">请确认 CLI 仍在运行。登录链接失效时，请从 CLI 重新打开；现有配置没有被当作空配置。</p><UiButton variant="primary" class="mt-6" :loading="loading" @click="refresh">重新读取配置</UiButton></section>

          <template v-else-if="state">
            <div v-if="readError || operationError || state.lastError || actionErrors.start || actionErrors.stop || state.gateway.error" class="space-y-2 px-6 pt-4">
              <div v-if="readError" class="bm-alert bm-alert--error" role="alert"><span class="bm-alert-mark">!</span><span class="min-w-0 flex-1">刷新失败，保留最后确认的配置。{{ readError }}</span><button type="button" class="underline" @click="refresh">重新读取</button></div>
              <div v-if="operationError" class="bm-alert bm-alert--error" role="alert"><span class="bm-alert-mark">!</span><span class="min-w-0 flex-1">{{ operationError }}</span><button type="button" aria-label="关闭提示" @click="operationError = ''">×</button></div>
              <div v-if="state.lastError" class="bm-alert bm-alert--error" role="alert"><span class="bm-alert-mark">!</span><span>{{ state.lastError }}</span></div>
              <div v-if="actionErrors.start || actionErrors.stop || state.gateway.error" class="bm-alert bm-alert--error" role="alert"><span class="bm-alert-mark">!</span><span>{{ actionErrors.start || actionErrors.stop || state.gateway.error }}</span></div>
            </div>

            <div class="flex flex-wrap items-start justify-between gap-5 px-6 pb-6 pt-8">
              <div class="min-w-0 flex-1">
                <div class="flex items-center gap-2"><span class="h-px w-5 bg-bm-line-strong" /><span class="font-mono text-[9px] font-bold uppercase tracking-[0.15em] text-bm-secondary">{{ selectedProvider ? 'Provider routes' : 'Route registry' }}</span></div>
                <h1 class="mt-2 text-[30px] font-semibold leading-tight tracking-[-0.045em]">{{ selectedProvider?.name || '所有路由' }}</h1>
                <p v-if="selectedProvider" class="bm-break-anywhere mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-bm-secondary"><code class="bg-bm-subtle px-1.5 py-0.5">{{ selectedProvider.code }}</code><span>{{ selectedProtocol }}</span><code>{{ selectedProvider.endpoint }}</code><span v-if="!selectedProvider.enabled" class="font-semibold text-bm-pending">Provider 已禁用</span></p>
                <p v-else class="mt-2 text-[12px] text-bm-secondary">{{ state.providers.length }} 家 Provider / {{ state.routes.length }} 条路由<span v-if="loading" class="ml-2">正在刷新…</span></p>
              </div>
              <div class="flex flex-wrap items-center gap-2 pt-2">
                <span class="lg:hidden"><UiButton @click="mobileNav = true"><UiIcon name="menu" :size="14" />Provider</UiButton></span>
                <UiButton v-if="selectedProvider" @click="editProvider">编辑 Provider</UiButton>
                <UiMenu v-if="selectedProvider"><template #trigger><UiButton>•••</UiButton></template><DropdownMenuItem class="bm-menu-item !text-bm-danger" @select="removeProvider"><UiIcon name="trash" :size="14" />删除 Provider</DropdownMenuItem></UiMenu>
                <UiMenu v-if="state.providers.length"><template #trigger><UiButton><UiIcon name="plus" :size="14" />添加模型<UiIcon name="chevron" :size="12" /></UiButton></template><DropdownMenuItem class="bm-menu-item" @select="addModels(false)">从上游导入…</DropdownMenuItem><DropdownMenuItem class="bm-menu-item" @select="addModels(true)">手填模型 ID</DropdownMenuItem></UiMenu>
              </div>
            </div>

            <section v-if="!state.providers.length" class="border-t border-bm-line px-6 py-16"><span class="font-mono text-[10px] tracking-[0.15em] text-bm-secondary">STEP 01 / 02</span><h2 class="mt-5 text-[26px] font-semibold tracking-[-0.035em]">先连接一家上游服务</h2><p class="mt-3 max-w-[560px] text-[14px] leading-7 text-bm-secondary">添加 Provider 后，再选择要提供给 WorkBuddy 的模型。保存、应用到网关、同步文件会分别记录。</p><UiButton variant="primary" class="mt-7" @click="createProvider"><UiIcon name="plus" :size="14" />添加 Provider</UiButton><p v-if="state.mode === 'demo'" class="bm-break-anywhere mt-6 max-w-[600px] text-[12px] leading-6 text-bm-pending">{{ defaultEndpoint ? '已保留本会话确认的 mock 端点，添加 Provider 时会自动填入。' : '本次尚无可用 mock 地址。请停止并重新启动 CLI 演示环境，再从新登录链接进入；不要填写真实端点。' }}</p></section>

            <template v-else>
              <div class="grid grid-cols-1 gap-3 px-6 pb-4 xl:flex xl:flex-wrap xl:items-center">
                <label class="min-w-[180px] flex-1"><span class="bm-visually-hidden">搜索 alias 或模型 ID</span><span class="bm-search-field flex h-9 items-center gap-2 border border-bm-line-strong bg-bm-raised px-2.5 text-bm-secondary"><UiIcon name="search" :size="14" /><input v-model="query" type="search" class="w-full bg-transparent text-[12px] text-bm-ink outline-none placeholder:text-bm-secondary" placeholder="搜索 alias 或上游模型 ID" /></span></label>
                <div class="flex h-9 items-center gap-3" role="group" aria-label="路由状态筛选"><button v-for="option in statusOptions" :key="option.value" type="button" class="flex h-9 items-center border-b-2 px-0.5 text-[11px] font-medium transition-colors" :class="status === option.value ? 'border-bm-accent text-bm-ink' : 'border-transparent text-bm-secondary hover:text-bm-ink'" :aria-pressed="status === option.value" @click="status = option.value">{{ option.label }}</button></div>
                <span class="whitespace-nowrap font-mono text-[10px] text-bm-secondary" aria-live="polite">{{ visibleRoutes.length }} / {{ providerRoutes.length }}</span>
                <UiButton :loading="tokenLoading" title="所有模型共用的本机网关 Bearer" @click="copyGatewayToken"><UiIcon name="key" :size="14" />本机 Bearer</UiButton>
                <UiButton aria-label="刷新配置" title="刷新配置" :loading="loading" :disabled="mutations > 0" @click="refresh"><UiIcon name="refresh" :size="14" /></UiButton>
              </div>
              <div class="px-6 pb-8">
                <RouteList v-if="visibleRoutes.length" :routes="visibleRoutes" :providers="state.providers" :busy="rowBusy" :errors="rowErrors" @edit="openRoute" @remove="removeRoute" @change="changeRoute" @copy="copy" />
                <section v-else-if="query || status !== 'all'" class="border-t border-bm-line py-14"><span class="bm-section-kicker">No matching routes</span><h2 class="mt-3 text-[22px] font-semibold tracking-[-0.025em]">没有匹配的路由</h2><p class="mt-2 text-[13px] text-bm-secondary">搜索与筛选仅影响当前视图，不会删除配置。</p><UiButton class="mt-5" @click="query = ''; status = 'all'">清空筛选</UiButton></section>
                <section v-else class="border-t border-bm-line py-14"><span class="font-mono text-[10px] tracking-[0.15em] text-bm-secondary">STEP 02 / 02</span><h2 class="mt-5 text-[24px] font-semibold tracking-[-0.03em]">{{ selectedProvider ? '此 Provider 尚无模型' : '尚未添加模型路由' }}</h2><p class="mt-3 max-w-[560px] text-[13px] leading-6 text-bm-secondary">从上游导入模型，或手填精确 ID。导入会读取上游列表，不发送推理请求。</p><div class="mt-6 flex flex-wrap gap-2"><UiButton variant="primary" @click="addModels(false)">从上游导入…</UiButton><UiButton @click="addModels(true)">手填模型 ID</UiButton></div></section>
              </div>
            </template>
          </template>
        </div>

        <footer v-if="state" class="bm-command-dock shrink-0 border-t border-bm-line bg-bm-subtle px-6 py-3 xl:hidden">
          <div class="flex flex-wrap items-center gap-3"><div class="min-w-0 flex-1"><strong class="block text-[12px]">将同步全部已启用路由：{{ enabledCount }} 条</strong><span class="mt-0.5 block text-[10px] text-bm-secondary">{{ state.versions.synced === null ? '尚未同步' : `最后确认同步 v${state.versions.synced}` }} · 客户端刷新尚未确认</span></div><div class="flex gap-2"><UiButton :loading="actionBusy.apply" :disabled="!!applyDisabledReason" :title="applyDisabledReason || '应用当前保存版本到网关'" @click="gatewayAction('apply')">{{ actionErrors.apply ? '重试应用' : '应用到网关' }}</UiButton><UiButton variant="primary" :loading="actionBusy.sync" :disabled="!!syncDisabledReason" :title="syncDisabledReason || '同步到 WorkBuddy'" @click="openSync">{{ actionErrors.sync ? '重试同步' : versions?.synced === 'same' ? state.mode === 'demo' ? '重新演示同步…' : '重新同步…' : state.mode === 'demo' ? '演示同步…' : '同步到 WorkBuddy…' }}</UiButton></div></div>
          <p v-if="applyDisabledReason || syncDisabledReason" class="mt-2 text-[10px] leading-4 text-bm-secondary">应用：{{ applyDisabledReason || '可操作' }} · 同步：{{ syncDisabledReason || '可操作' }}</p>
          <p v-if="actionErrors.apply || actionErrors.sync" class="bm-break-anywhere mt-2 text-[11px] text-bm-danger" role="alert">{{ actionErrors.apply || actionErrors.sync }}</p>
        </footer>
      </main>

      <aside v-if="state" class="bm-configuration-rail hidden w-[304px] shrink-0 flex-col border-l border-bm-line bg-bm-subtle xl:flex" aria-label="配置应用与同步">
        <div class="border-b border-bm-line bg-bm-surface px-5 py-5"><span class="bm-section-kicker">Configuration route</span><h2 class="mt-1.5 text-[15px] font-semibold">从定义到可用配置</h2><p class="mt-1 text-[10px] text-bm-secondary">每一步独立确认，不自动推进。</p></div>
        <div class="min-h-0 flex-1 overflow-y-auto"><StatusStrip orientation="vertical" :state="state" :apply-error="actionErrors.apply || ''" :sync-error="actionErrors.sync || ''" /></div>
        <div class="border-t border-bm-line bg-bm-surface p-5">
          <div class="mb-4 border-b border-bm-line pb-3"><div class="flex items-baseline justify-between"><span class="text-[11px] font-semibold">全部已启用路由</span><strong class="font-mono text-[20px] tracking-[-0.04em]">{{ enabledCount }}<span class="ml-1 text-[10px] font-normal text-bm-secondary">条</span></strong></div><p class="mt-1 text-[10px] leading-4 text-bm-secondary">不是本次新增数量；同步会写入当前全部启用路由。</p></div>
          <UiButton v-if="state.gateway.state !== 'running'" class="mb-2 w-full" :loading="actionBusy.start" :disabled="gatewayBusy || modalOpen" @click="gatewayAction('start')">启动网关</UiButton>
          <UiButton class="mb-1 w-full" :loading="actionBusy.apply" :disabled="!!applyDisabledReason" :title="applyDisabledReason || '应用当前保存版本到网关'" @click="gatewayAction('apply')">应用到网关</UiButton>
          <p v-if="applyDisabledReason" class="mb-3 text-[10px] leading-4 text-bm-secondary">原因：{{ applyDisabledReason }}</p>
          <UiButton variant="primary" class="w-full" :loading="actionBusy.sync" :disabled="!!syncDisabledReason" :title="syncDisabledReason || '同步到 WorkBuddy'" @click="openSync">{{ actionErrors.sync ? '重试同步' : versions?.synced === 'same' ? state.mode === 'demo' ? '重新演示同步…' : '重新同步…' : state.mode === 'demo' ? '演示同步…' : '同步到 WorkBuddy…' }}</UiButton>
          <p v-if="syncDisabledReason" class="mt-1 text-[10px] leading-4 text-bm-secondary">原因：{{ syncDisabledReason }}</p>
          <p v-if="actionErrors.apply || actionErrors.sync" class="bm-break-anywhere mt-3 text-[11px] leading-5 text-bm-danger" role="alert">{{ actionErrors.apply || actionErrors.sync }}</p>
          <p class="mt-4 border-t border-bm-line pt-3 text-[10px] leading-5 text-bm-secondary">关闭管理页不会停止网关。同步文件不代表客户端已刷新。</p>
        </div>
      </aside>
    </div>
  </div>

  <ProviderDialog v-if="providerOpen && state" :provider="editingProvider" :latest="state.providers.find(provider => provider.id === editingProvider?.id) ?? null" :mode="state.mode" :default-endpoint="defaultEndpoint" :existing-codes="state.providers.map(provider => provider.code)" @saved="providerSaved" @close="providerOpen = false" />
  <DiscoverDialog v-if="discovering && state" :provider="state.providers.find(provider => provider.id === discovering?.provider.id) ?? discovering.provider" :manual="discovering.manual" :routes="state.routes" :mode="state.mode" @changed="refresh" @close="discovering = null" />
  <RouteDrawer v-if="editingRoute" :route="editingRoute" :latest="state?.routes.find(route => route.id === editingRoute?.id) ?? null" @saved="routeSaved" @close="editingRoute = null" />
  <SettingsDrawer v-if="settingsOpen && state" :state="state" @close="settingsOpen = false" />

  <UiSheet :open="mobileNav" title="Provider index" eyebrow="UPSTREAMS" placement="right" width="320px" @close="mobileNav = false"><ProviderNav v-if="state" :providers="state.providers" :routes="state.routes" :selected="selected" @select="chooseProvider" @create="createProvider" /></UiSheet>

  <UiSheet :open="providerPicker" title="选择目标 Provider" eyebrow="ADD MODEL" width="460px" @close="providerPicker = false">
    <p class="mb-5 text-[13px] leading-6 text-bm-secondary">模型会保存到所选 Provider，并使用其 code 生成完整 alias。</p>
    <label class="bm-field"><span class="bm-field-label">添加到哪个 Provider？</span><select v-model="pickerId" class="bm-select"><option value="" disabled>选择已保存的 Provider</option><option v-for="provider in state?.providers" :key="provider.id" :value="provider.id">{{ provider.code }} · {{ provider.name }}</option></select></label>
    <template #footer><UiButton @click="providerPicker = false">取消</UiButton><UiButton variant="primary" :disabled="!pickerId" @click="confirmProviderPicker">继续<UiIcon name="arrow" :size="14" /></UiButton></template>
  </UiSheet>

  <UiSheet :open="syncOpen" :title="state?.mode === 'demo' ? '同步临时演示配置' : '同步到 WorkBuddy 配置文件'" eyebrow="CONFIGURATION RECEIPT" width="580px" :close-on-backdrop="!actionBusy.sync" :show-close="!actionBusy.sync" @close="syncOpen = false">
    <template v-if="state">
      <div v-if="state.mode === 'demo'" class="bm-alert bm-alert--warning mb-4"><span class="bm-alert-mark">!</span><span>演示操作：只更新临时配置，不是你的 WorkBuddy 配置。</span></div>
      <div v-if="state.gateway.state !== 'running'" class="bm-alert bm-alert--warning mb-4"><span class="bm-alert-mark">!</span><span>网关当前未运行；即使同步文件，WorkBuddy 暂时也无法调用这些路由。可以继续同步。</span></div>
      <div class="bm-readonly"><span class="block text-[10px] font-semibold">同步目标（CLI 指定，只读）</span><code class="bm-break-anywhere mt-2 block text-[11px]">{{ state.workbuddy.path || '未指定同步路径' }}</code></div>
      <div class="my-5 grid grid-cols-2 border-y border-bm-line py-4"><div><span class="block text-[10px] text-bm-secondary">已保存版本</span><strong class="mt-1 block font-mono text-[20px]">v{{ state.versions.saved }}</strong></div><div class="border-l border-bm-line pl-5"><span class="block text-[10px] text-bm-secondary">已启用路由</span><strong class="mt-1 block font-mono text-[20px]">{{ enabledCount }} 条</strong></div></div>
      <p class="text-[13px] leading-6 text-bm-secondary">仅替换本工具条目，保留其他配置。同步不代表客户端界面已经刷新。</p>
      <p v-if="enabledCount === 0" class="mt-3 text-[12px] leading-6 text-bm-pending">当前没有启用的路由；同步将清理本工具管理的条目（如有）。</p>
      <div v-if="actionErrors.sync" class="bm-alert bm-alert--error mt-4" role="alert"><span class="bm-alert-mark">!</span><span>{{ actionErrors.sync }}</span></div>
      <p v-if="!state.workbuddy.path" class="mt-3 text-[12px] text-bm-danger">尚无同步目标，请检查 CLI 同步路径参数。</p>
    </template>
    <template #footer><UiButton :disabled="actionBusy.sync" @click="syncOpen = false">返回检查</UiButton><UiButton variant="primary" :loading="actionBusy.sync" :disabled="!state?.workbuddy.path" @click="sync">{{ actionBusy.sync ? '正在同步…' : '同步配置文件' }}</UiButton></template>
  </UiSheet>

  <UiConfirmHost />
  <UiToastHost />
</template>
