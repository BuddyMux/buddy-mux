<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { DropdownMenuItem } from 'reka-ui';
import type { ModelRoute, PublicProvider } from '@buddymux/contracts';
import { api, parseAppState, type AppState } from './api';
import { configurationStatus, errorMessage, filterRoutes, loadView, savedFeedback } from './model';
import { confirm, notify } from './feedback';
import ProviderDialog from './components/ProviderDialog.vue';
import DiscoverDialog from './components/DiscoverDialog.vue';
import RouteDrawer from './components/RouteDrawer.vue';
import SettingsDrawer from './components/SettingsDrawer.vue';
import UpdatePanel from './components/UpdatePanel.vue';
import { acceptUpdateState, updateClient, updateState } from './updates';
import ToolWorkspace from './components/ToolWorkspace.vue';
import { assignmentChanges, removalImpacts, type AssignmentBaseline } from './tool-model';
import StatusStrip from './components/StatusStrip.vue';
import ProviderNav from './components/ProviderNav.vue';
import RouteList from './components/RouteList.vue';
import UiButton from './components/UiButton.vue';
import UiSegmented from './components/UiSegmented.vue';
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
const discovering = ref<PublicProvider | null>(null); // 正在添加模型的目标上游
const editingRoute = ref<ModelRoute | null>(null);
const settingsOpen = ref(false);
const updateOpen = ref(false); // 独立更新窗口，托盘与全局提示共用
const mobileNav = ref(false);
const providerPicker = ref(false);
const pickerId = ref('');
const workspace = ref('models');
const toolModalBusy = ref(false);
const toolsRef = ref<InstanceType<typeof ToolWorkspace> | null>(null);
const assignmentRoute = ref<ModelRoute | null>(null);
const assignmentTargets = ref<string[]>([]);
const assignmentBaseline = ref<AssignmentBaseline[]>([]);
const assignmentBusy = ref(false);
const assignmentError = ref('');
const toolRemovals = computed(() => removalImpacts(state.value?.targets ?? []));
const pendingTargets = computed(() => (state.value?.targets ?? []).filter(target => target.needsUpdate));
const workspaceOptions = [{ value: 'models', label: '模型库' }, { value: 'tools', label: '工具接入' }];
const knownDemoEndpoint = ref('');
let disposed = false;
let refreshController: AbortController | undefined;
let unlistenEvents: (() => void) | undefined;
let requestVersion = 0;
const mutations = ref(0);
let stopObservingMutations: (() => void) | undefined;

const view = computed(() => loadView(state.value, loading.value, readError.value));
const selectedProvider = computed(() => state.value?.providers.find(provider => provider.id === selected.value));
const providerRoutes = computed(() => state.value?.routes.filter(route => !selected.value || route.providerId === selected.value) ?? []);
const visibleRoutes = computed(() => filterRoutes(state.value?.routes ?? [], { providerId: selected.value, query: query.value, status: status.value }));
const enabledCount = computed(() => state.value?.routes.filter(route => route.enabled && state.value?.providers.some(provider => provider.id === route.providerId && provider.enabled)).length ?? 0);
const connection = computed(() => state.value ? configurationStatus(state.value) : null);
const modalOpen = computed(() => toolModalBusy.value || providerOpen.value || !!discovering.value || !!editingRoute.value || !!assignmentRoute.value || settingsOpen.value || updateOpen.value || providerPicker.value || mobileNav.value);
const updateInstallBlock = computed(() => { // 安装更新前保留未完成的配置编辑与写入
  if (toolModalBusy.value || providerOpen.value || discovering.value || editingRoute.value || assignmentRoute.value || settingsOpen.value || providerPicker.value || mobileNav.value) return '请先完成并关闭配置编辑窗口，再安装更新。';
  if (mutations.value > 0 || Object.values(actionBusy).some(Boolean) || Object.values(rowBusy).some(Boolean)) return '请等待当前配置操作完成，再安装更新。';
  return '';
});
const gatewayLabels = { stopped: '已停止', starting: '启动中…', running: '运行中', stopping: '停止中…', error: '启动失败 / 状态待确认' };
const gatewayBusy = computed(() => !!actionBusy.start || !!actionBusy.stop || !!actionBusy.apply || state.value?.gateway.state === 'starting' || state.value?.gateway.state === 'stopping');
const defaultEndpoint = computed(() => state.value?.mode === 'demo' ? state.value.providers[0]?.endpoint ?? knownDemoEndpoint.value : '');
const selectedProtocol = computed(() => selectedProvider.value?.protocol === 'responses' ? 'OpenAI Responses' : 'OpenAI Chat Completions');
const applyDisabledReason = computed(() => {
  if (!state.value) return '配置尚未读取';
  if (gatewayBusy.value || mutations.value > 0) return '正在处理配置';
  if (state.value.gateway.state !== 'running') return '请启动网关以使用已保存配置';
  if (modalOpen.value) return '请先完成当前编辑';
  return '';
});
const syncDisabledReason = computed(() => {
  if (!state.value) return '配置尚未读取';
  if (modalOpen.value) return '请先关闭当前弹窗';
  if (actionBusy.sync || gatewayBusy.value || mutations.value > 0) return '正在处理配置';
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
    const result = await api.request<AppState>('/api/state', { signal });
    if (version === requestVersion && !disposed) { setState(result); readError.value = ''; }
  } catch (cause) {
    if (!signal.aborted && version === requestVersion) readError.value = errorMessage(cause);
  } finally { if (version === requestVersion) loading.value = false; }
}
/** 订阅内核事件（零轮询）：网关状态变化与配置变更由 Rust 主动推送 */
async function subscribeEvents() {
  const offGateway = await listen<AppState['gateway']>('gateway://state-changed', event => {
    if (disposed || mutations.value > 0 || !state.value) return;
    state.value = { ...state.value, gateway: event.payload };
  });
  const offConfig = await listen('config://mutated', () => {
    if (!disposed) void refresh();
  });
  const offError = await listen<{ code: string; message: string }>('app://error', event => {
    if (!disposed) operationError.value = event.payload.message;
  });
  const offUpdate = await listen('update://state', event => { // 更新状态推送，独立于业务配置回执
    if (disposed) return;
    try { acceptUpdateState(event.payload); } catch { /* 无效回执不覆盖最后确认状态 */ }
  });
  const offUpdateOpen = await listen('update://open', () => { // 托盘主动打开更新详情，不关闭正在编辑的配置
    if (!disposed) updateOpen.value = true;
  });
  unlistenEvents = () => { offGateway(); offConfig(); offError(); offUpdate(); offUpdateOpen(); };
  try { acceptUpdateState(await updateClient.getState()); } catch { /* 不因更新状态读取失败阻断管理台 */ }
}
function createProvider() { mobileNav.value = false; editingProvider.value = null; providerOpen.value = true; }
function editProvider() { if (!selectedProvider.value) return; editingProvider.value = JSON.parse(JSON.stringify(selectedProvider.value)) as PublicProvider; providerOpen.value = true; }
function notifySaved(subject: string) {
  if (!state.value) return;
  const feedback = savedFeedback(state.value, subject);
  notify(feedback.message, feedback.tone);
}
async function providerSaved(id?: string) { providerOpen.value = false; editingProvider.value = null; if (id) selected.value = id; notifySaved('Provider'); await refresh(); }
function chooseProvider(id: string) { selected.value = id; mobileNav.value = false; query.value = ''; }
/** 打开统一的模型添加窗口。 */
function addModels() {
  if (!state.value?.providers.length) { createProvider(); return; }
  if (selectedProvider.value) { discovering.value = selectedProvider.value; return; }
  if (state.value.providers.length === 1) { discovering.value = state.value.providers[0]!; return; }
  pickerId.value = '';
  providerPicker.value = true;
}
function confirmProviderPicker() {
  const provider = state.value?.providers.find(item => item.id === pickerId.value);
  if (!provider) return;
  providerPicker.value = false;
  discovering.value = provider;
}
function openRoute(route: ModelRoute) { editingRoute.value = JSON.parse(JSON.stringify(route)) as ModelRoute; }
async function routeSaved() { editingRoute.value = null; notifySaved('能力声明'); await refresh(); }
/** copy（复制完整原值）：value 为待复制内容，successMessage 为写入成功提示。 */
async function copy(value: string, successMessage = '已复制完整原值') {
  operationError.value = '';
  try { await api.writeClipboardText(value); notify(successMessage); }
  catch { operationError.value = '无法写入系统剪贴板，请重试。'; }
}
const tokenLoading = ref(false);
/** copyGatewayToken（复制完整本机网关凭据）：先读取，再等待系统复制回执。 */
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
    notifySaved(value ? '启用设置' : '停用设置');
  } catch (cause) { rowErrors[route.id] = `保存失败，保留最后确认状态。${errorMessage(cause)}`; }
  finally { rowBusy[route.id] = false; }
}
async function removeRoute(route: ModelRoute) {
  if (rowBusy[route.id]) return;
  const ok = await confirm({
    title: `删除 ${route.alias}？`,
    message: '删除后，运行中的网关将自动更新，新请求不能再使用此路由。同步到 WorkBuddy 后，才会移除客户端配置中的本工具条目。',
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
    notifySaved('路由删除');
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
    notifySaved('Provider 及关联路由删除');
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
    if (action === 'apply') { actionErrors.start = ''; notify('网关已确认使用最新配置。'); }
    else if (action === 'start') notify(result.gateway.state === 'running' ? '网关已确认运行。关闭此页面不会停止网关。' : '已收到启动回执，请查看网关状态。');
    else notify(result.gateway.state === 'stopped' ? '网关已停止，已写入 WorkBuddy 的条目保留。' : '已收到停止回执，请查看网关状态。');
  } catch (cause) {
    actionErrors[action] = `${action === 'apply' ? '应用未完成' : action === 'start' ? '启动未完成' : '停止未完成，状态待确认'}。${errorMessage(cause)}`;
    await refresh();
  } finally { actionBusy[action] = false; }
}
function openSync() { if (modalOpen.value || !state.value) return; workspace.value = 'tools'; }
function previewTool(id: string) { workspace.value = 'tools'; toolsRef.value?.previewTarget(id); }
async function closeAssignments() {
  if (assignmentBusy.value) return;
  if (!await confirm({ title: '关闭模型分配？', message: '未保存的勾选不会写入工具或接入设置。', confirmLabel: '关闭', cancelLabel: '继续编辑' })) return;
  assignmentRoute.value = null;
}
function assignRoute(route: ModelRoute) {
  assignmentRoute.value = route;
  assignmentError.value = '';
  assignmentBaseline.value = (state.value?.targets ?? []).map(target => ({ id: target.id, selected: target.selection.mode === 'all' || target.selection.routeIds.includes(route.id), revision: target.revision, routeIds: [...target.selection.routeIds], mode: target.selection.mode }));
  assignmentTargets.value = assignmentBaseline.value.filter(target => target.selected).map(target => target.id);
}
async function saveAssignments() {
  if (!assignmentRoute.value || !state.value || assignmentBusy.value) return;
  assignmentBusy.value = true;
  assignmentError.value = '';
  try {
    for (const change of assignmentChanges(assignmentBaseline.value, assignmentTargets.value, assignmentRoute.value.id)) {
      await api.request(`/api/targets/${encodeURIComponent(change.targetId)}`, { method: 'PUT', body: JSON.stringify({ selection: change.selection, expectedRevision: change.expectedRevision }) });
      // Preserve acknowledged partial progress so a retry does not resend a stale revision.
      const baseline = assignmentBaseline.value.find(target => target.id === change.targetId)!;
      baseline.selected = change.selected;
      baseline.routeIds = change.selection.routeIds;
      baseline.revision++;
    }
    assignmentRoute.value = null;
    notify('模型分配已保存；外部工具配置尚未写入。');
  } catch (cause) { assignmentError.value = `部分分配可能已经保存，请按当前结果重试。${errorMessage(cause)}`; }
  finally { assignmentBusy.value = false; await refresh(); }
}
function beforeUnload(event: BeforeUnloadEvent) { if (modalOpen.value) event.preventDefault(); }
onMounted(() => {
  // 主窗口默认隐藏防首帧闪烁；WebView 挂载后立即显示，避免只有托盘可用。
  void getCurrentWindow().show();
  void getCurrentWindow().setFocus();
  stopObservingMutations = api.observeMutations({ start: beginMutation, commit: acceptMutationState, finish: finishMutation });
  // 先订阅状态事件，再读取状态；否则启动恢复推送可能先于订阅发出而被错过。
  void (async () => {
    try {
      await subscribeEvents();
      await refresh();
    } catch {
      void refresh();
    }
  })();
  window.addEventListener('beforeunload', beforeUnload);
});
onBeforeUnmount(() => { disposed = true; stopObservingMutations?.(); unlistenEvents?.(); refreshController?.abort(); window.removeEventListener('beforeunload', beforeUnload); });
</script>

<template>
  <a class="bm-skip-link" href="#routes-workspace">跳到路由工作区</a>
  <div class="bm-app-shell flex h-dvh min-h-0 flex-col overflow-hidden bg-bm-surface text-bm-ink">
    <header class="bm-system-bar flex min-h-header shrink-0 flex-wrap items-center justify-between gap-3 border-b border-bm-line bg-bm-raised px-4 py-3 sm:flex-nowrap sm:px-6 sm:py-0">
      <div class="flex min-w-0 items-center gap-3">
        <svg class="h-6 w-6 shrink-0" viewBox="0 0 40 40" fill="none" aria-hidden="true"><defs><linearGradient id="bmMarkBrand" x1="2" y1="4" x2="38" y2="36" gradientUnits="userSpaceOnUse"><stop stop-color="#20BCA8"/><stop offset=".5" stop-color="#3B86BD"/><stop offset="1" stop-color="#7657EA"/></linearGradient><mask id="bmMarkHead"><rect width="40" height="40" fill="#000"/><g transform="translate(22.7 24) rotate(-23)"><path d="M-15-5.8-14.9-15.5Q-14.8-17.3-13.2-16.2L-6.2-11.4Q0-13 6.2-11.4L13.2-16.2Q14.8-17.3 14.9-15.5L15-5.8Q18.6-2.6 18.6 3.2V7.3Q18.6 15 10.1 15H-10.1Q-18.6 15-18.6 7.3V3.2Q-18.6-2.6-15-5.8Z" fill="#FFF"/><rect x="-20.4" y="-.2" width="4.8" height="9.6" rx="2.4" fill="#FFF"/><rect x="15.6" y="-.2" width="4.8" height="9.6" rx="2.4" fill="#FFF"/><rect x="-14" y="-6.4" width="28" height="17.4" rx="7.2" fill="#000"/></g></mask><clipPath id="bmMarkTile"><rect width="40" height="40" rx="8.63"/></clipPath></defs><g clip-path="url(#bmMarkTile)"><rect width="40" height="40" rx="8.63" fill="url(#bmMarkBrand)"/><rect width="40" height="40" fill="#FFF" mask="url(#bmMarkHead)"/><g transform="translate(22.7 24) rotate(-23)"><rect x="-8.1" y="-2" width="3.4" height="7.7" rx="1.7" fill="#C0FFF1"/><rect x="4.7" y="-2" width="3.4" height="7.7" rx="1.7" fill="#E4DAFF"/><path d="M-1.6 7.1 0 8.4 1.6 7.1" stroke="#FFF" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></g></g></svg>
        <span class="text-[18px] font-semibold tracking-tight">BuddyMux</span>
        <span v-if="state" class="rounded-control px-2 py-1 text-caption" :class="state.mode === 'demo' ? 'bg-bm-demo-soft text-bm-demo' : 'bg-bm-tag text-bm-secondary'">{{ state.mode === 'demo' ? '演示模式' : '本机模式' }}</span>
      </div>
      <div :inert="modalOpen || mutations > 0"><UiSegmented v-model="workspace" label="工作区" :options="workspaceOptions" /></div>
      <div class="flex items-center gap-3" aria-label="网关控制">
        <div class="hidden items-center gap-2 border-r border-bm-line pr-4 md:flex"><span class="h-1.5 w-1.5 rounded-full" :class="state?.gateway.state === 'running' ? 'bg-bm-success' : state?.gateway.state === 'error' ? 'bg-bm-danger' : 'bg-bm-secondary'" /><span class="text-caption text-bm-secondary">网关</span><span class="text-ui font-medium">{{ actionBusy.start ? '启动中…' : actionBusy.stop ? '停止中…' : state ? gatewayLabels[state.gateway.state] : '待确认' }}</span></div>
        <button v-if="state?.gateway.state === 'running' && state.gateway.port > 0" type="button" class="hidden border-b border-dashed border-bm-accent font-mono text-caption text-bm-accent xl:inline" :aria-label="`复制推理端地址 http://127.0.0.1:${state.gateway.port}/v1`" @click="copy(`http://127.0.0.1:${state.gateway.port}/v1`)">127.0.0.1:{{ state.gateway.port }}/v1</button>
        <UiButton v-if="state?.gateway.state === 'running'" aria-label="停止网关" :loading="actionBusy.stop" :disabled="gatewayBusy" @click="gatewayAction('stop')"><UiIcon name="stop" :size="13" /><span class="hidden sm:inline">停止网关</span></UiButton>
        <UiButton v-else :loading="actionBusy.start" :disabled="!state || gatewayBusy" @click="gatewayAction('start')"><UiIcon name="play" :size="13" />{{ actionErrors.start ? '重试启动' : '启动网关' }}</UiButton>
        <UiButton variant="quiet" icon :disabled="!state" aria-label="打开设置" title="设置" @click="settingsOpen = true"><UiIcon name="settings" :size="15" /></UiButton>
      </div>
    </header>

    <div v-if="updateState?.version && ['available', 'downloading', 'ready'].includes(updateState.phase)" class="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-bm-line bg-bm-subtle px-6 py-2" role="status">
      <span class="text-caption">{{ updateState.phase === 'ready' ? '更新已通过签名验证，可在合适时机安装。' : updateState.phase === 'downloading' ? '正在下载新版，网关继续运行。' : `BuddyMux ${updateState.version} 已发布。` }}</span>
      <UiButton size="xs" :disabled="updateOpen" @click="updateOpen = true">{{ updateState.phase === 'ready' ? '查看并安装' : '查看更新' }}</UiButton>
    </div>
    <div v-if="state?.mode === 'demo'" class="flex shrink-0 items-center gap-2 border-b border-bm-line bg-bm-demo-soft px-6 py-2 text-caption text-bm-demo"><span class="font-medium">演示</span><span>临时数据、mock 上游与内存凭据；不会操作真实 WorkBuddy。</span></div>

    <div v-if="state" v-show="workspace === 'tools'" class="min-h-0 flex-1 overflow-y-auto"><ToolWorkspace ref="toolsRef" :state="state" @changed="refresh" @busy-change="toolModalBusy = $event" /></div>
    <div v-show="workspace === 'models'" class="flex min-h-0 flex-1">
      <aside v-if="state" class="bm-provider-rail hidden w-[232px] shrink-0 border-r border-bm-line xl:block"><ProviderNav :providers="state.providers" :routes="state.routes" :selected="selected" @select="chooseProvider" @create="createProvider" /></aside>

      <main id="routes-workspace" class="flex min-w-0 flex-1 flex-col bg-bm-surface outline-none" tabindex="-1" aria-label="路由工作区">
        <StatusStrip v-if="state" class="shrink-0 workspace:hidden" :state="state" :apply-error="actionErrors.apply || ''" :sync-error="actionErrors.sync || ''" />
        <section v-else class="flex min-h-14 shrink-0 items-center border-b border-bm-line bg-bm-subtle px-6 text-caption text-bm-secondary" aria-live="polite">{{ loading ? '正在读取本地配置…' : '尚未取得配置事实；不会把读取失败视为空配置。' }}</section>

        <div class="min-h-0 flex-1 overflow-y-auto">
          <div v-if="view === 'loading'" class="px-8 py-12" role="status"><h1 class="mt-2 text-[28px] font-semibold tracking-[-0.04em]">正在读取配置</h1><p class="mt-2 text-ui text-bm-secondary">等待本地管理服务返回真实状态。</p><div class="mt-8 space-y-3"><div v-for="index in 6" :key="index" class="bm-skeleton h-3" :class="index % 3 === 0 ? 'w-1/3' : 'w-2/3'" /></div></div>

          <section v-else-if="view === 'error'" class="max-w-[680px] px-8 py-20" role="alert"><h1 class="mt-2 text-[30px] font-semibold tracking-[-0.04em]">无法读取本地配置</h1><p class="bm-break-anywhere mt-4 text-[14px] leading-7 text-bm-secondary">{{ readError }}</p><p class="mt-3 text-ui leading-6 text-bm-secondary">请确认 BuddyMux 桌面 APP 仍在运行；如已退出，请从托盘重新打开。现有配置没有被当作空配置。</p><UiButton variant="primary" class="mt-6" :loading="loading" @click="refresh">重新读取配置</UiButton></section>

          <template v-else-if="state">
            <div v-if="readError || operationError || state.lastError || actionErrors.start || actionErrors.stop || state.gateway.error" class="space-y-2 px-6 pt-4">
              <div v-if="readError" class="bm-alert bm-alert--error" role="alert"><span class="bm-alert-mark">!</span><span class="min-w-0 flex-1">刷新失败，保留最后确认的配置。{{ readError }}</span><button type="button" class="underline" @click="refresh">重新读取</button></div>
              <div v-if="operationError" class="bm-alert bm-alert--error" role="alert"><span class="bm-alert-mark">!</span><span class="min-w-0 flex-1">{{ operationError }}</span><button type="button" aria-label="关闭提示" @click="operationError = ''">×</button></div>
              <div v-if="state.lastError" class="bm-alert bm-alert--error" role="alert"><span class="bm-alert-mark">!</span><span>{{ state.lastError }}</span></div>
              <div v-if="actionErrors.start || actionErrors.stop || state.gateway.error" class="bm-alert bm-alert--error" role="alert"><span class="bm-alert-mark">!</span><span>{{ actionErrors.start || actionErrors.stop || state.gateway.error }}</span></div>
            </div>

            <div v-if="toolRemovals.length" class="mx-6 mt-4 space-y-3 rounded-control border border-bm-line bg-bm-pending-soft p-4" role="status">
              <p class="text-ui font-medium">工具中的旧模型需要更新</p>
              <p class="text-caption text-bm-secondary">数量基于上次写入记录，不是刚读取的客户端事实。预览时会重新检查目标文件。</p>
              <div v-for="impact in toolRemovals" :key="impact.targetId" class="flex flex-wrap items-center justify-between gap-2">
                <span class="text-ui">{{ impact.name }}：{{ impact.count === null ? '历史条目待检查' : `${impact.count} 个模型待移除` }}</span>
                <UiButton size="sm" :disabled="gatewayBusy || mutations > 0 || !!connection?.gateway.needsRetry" @click="previewTool(impact.targetId)">预览并更新</UiButton>
              </div>
              <p v-if="connection?.gateway.needsRetry" class="text-caption text-bm-pending">网关配置更新未确认，请先重试更新网关。</p>
            </div>
            <div class="flex flex-wrap items-start justify-between gap-5 px-6 pb-6 pt-8">
              <div class="min-w-0 flex-1">
                <h1 class="text-page font-semibold tracking-tight">{{ selectedProvider?.name || '所有路由' }}</h1>
                <p v-if="selectedProvider" class="bm-break-anywhere mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-caption text-bm-secondary"><code class="bg-bm-subtle px-1.5 py-0.5">{{ selectedProvider.code }}</code><span>{{ selectedProtocol }}</span><code>{{ selectedProvider.endpoint }}</code><span v-if="!selectedProvider.enabled" class="font-semibold text-bm-pending">Provider 已禁用</span></p>
                <p v-else class="mt-2 text-caption text-bm-secondary">{{ state.providers.length }} 家 Provider / {{ state.routes.length }} 条路由<span v-if="loading" class="ml-2">正在刷新…</span></p>
              </div>
              <div class="flex flex-wrap items-center gap-2 pt-2">
                <span class="xl:hidden"><UiButton @click="mobileNav = true"><UiIcon name="menu" :size="14" />Provider</UiButton></span>
                <UiButton v-if="selectedProvider" @click="editProvider">编辑 Provider</UiButton>
                <UiMenu v-if="selectedProvider"><template #trigger><UiButton variant="quiet" aria-label="Provider 更多操作">更多</UiButton></template><DropdownMenuItem class="bm-menu-item bm-menu-item--danger" @select="removeProvider"><UiIcon name="trash" :size="14" />删除 Provider</DropdownMenuItem></UiMenu>
                <UiButton v-if="state.providers.length" @click="addModels"><UiIcon name="plus" :size="14" />添加模型</UiButton>
              </div>
            </div>

            <section v-if="!state.providers.length" class="border-t border-bm-line px-6 py-16"><h2 class="mt-5 text-[26px] font-semibold tracking-[-0.035em]">先连接一家上游服务</h2><p class="mt-3 max-w-[560px] text-[14px] leading-7 text-bm-secondary">添加 Provider 后，再选择共享模型并分配给 WorkBuddy 或 CodeBuddy。保存后自动更新运行中的网关；工具配置经预览确认后单独写入。</p><UiButton variant="primary" class="mt-7" @click="createProvider"><UiIcon name="plus" :size="14" />添加 Provider</UiButton><p v-if="state.mode === 'demo'" class="bm-break-anywhere mt-6 max-w-[600px] text-caption leading-6 text-bm-pending">{{ defaultEndpoint ? '已保留本会话确认的 mock 端点，添加 Provider 时会自动填入。' : '本次尚无可用 mock 地址。请重新启动演示环境；不要填写真实端点。' }}</p></section>

            <template v-else>
              <div class="flex flex-wrap items-center gap-3 px-6 pb-5">
                <label class="bm-search-field min-w-[220px] flex-1"><span class="bm-visually-hidden">搜索 alias 或模型 ID</span><UiIcon name="search" :size="15" /><input v-model="query" type="search" placeholder="搜索 alias 或上游模型 ID" /></label>
                <UiSegmented v-model="status" label="路由状态筛选" :options="statusOptions" />
                <span class="whitespace-nowrap font-mono text-caption text-bm-secondary" aria-live="polite">{{ visibleRoutes.length }} / {{ providerRoutes.length }}</span>
                <UiButton variant="quiet" :loading="tokenLoading" title="所有模型共用的本机网关 Bearer" @click="copyGatewayToken"><UiIcon name="key" :size="15" />本机 Bearer</UiButton>
                <UiButton variant="quiet" icon aria-label="刷新配置" title="刷新配置" :loading="loading" :disabled="mutations > 0" @click="refresh"><UiIcon name="refresh" :size="15" /></UiButton>
              </div>
              <div class="px-6 pb-8">
                <RouteList v-if="visibleRoutes.length" :routes="visibleRoutes" :providers="state.providers" :busy="rowBusy" :errors="rowErrors" @edit="openRoute" @assign="assignRoute" @remove="removeRoute" @change="changeRoute" @copy="copy" />
                <section v-else-if="query || status !== 'all'" class="border-t border-bm-line py-14"><h2 class="mt-3 text-[22px] font-semibold tracking-[-0.025em]">没有匹配的路由</h2><p class="mt-2 text-ui text-bm-secondary">搜索与筛选仅影响当前视图，不会删除配置。</p><UiButton class="mt-5" @click="query = ''; status = 'all'">清空筛选</UiButton></section>
                <section v-else class="border-t border-bm-line py-14"><h2 class="mt-5 text-[24px] font-semibold tracking-[-0.03em]">{{ selectedProvider ? '此 Provider 尚无模型' : '尚未添加模型路由' }}</h2><p class="mt-3 max-w-[560px] text-ui leading-6 text-bm-secondary">添加模型后，即可配置路由并分配给工具。支持从上游列表导入，也可手填已知模型 ID。</p><UiButton variant="primary" class="mt-6" @click="addModels"><UiIcon name="plus" :size="14" />添加模型</UiButton></section>
              </div>
            </template>
          </template>
        </div>

        <footer v-if="state" class="bm-command-dock shrink-0 border-t border-bm-line bg-bm-canvas px-6 py-4 workspace:hidden">
          <div class="flex flex-wrap items-center gap-3">
            <div class="min-w-0 flex-1"><strong class="block text-caption">{{ pendingTargets.length }} 个工具待更新 · {{ enabledCount }} 条可用路由</strong><span class="mt-1 block text-caption text-bm-secondary">保存后自动更新运行中的网关</span></div>
            <UiButton v-if="connection?.gateway.needsRetry && state.gateway.state === 'running'" :loading="actionBusy.apply" :disabled="!!applyDisabledReason" @click="gatewayAction('apply')">重试更新网关</UiButton>
            <UiButton variant="primary" :loading="actionBusy.sync" :disabled="!!syncDisabledReason" :title="syncDisabledReason || '同步到 WorkBuddy'" @click="openSync">管理工具接入</UiButton>
          </div>
          <p v-if="syncDisabledReason" class="mt-2 text-caption text-bm-secondary">{{ syncDisabledReason }}</p>
          <p v-if="actionErrors.apply || actionErrors.sync" class="bm-break-anywhere mt-2 text-caption text-bm-danger" role="alert">{{ actionErrors.apply || actionErrors.sync }}</p>
        </footer>
      </main>

      <aside v-if="state" class="bm-configuration-rail hidden w-[280px] shrink-0 flex-col border-l border-bm-line bg-bm-canvas workspace:flex" aria-label="运行与接入">
        <div class="border-b border-bm-line px-5 py-5"><h2 class="text-ui font-semibold">运行与接入</h2><p class="mt-1.5 text-caption leading-5 text-bm-secondary">保存即更新，无需手动应用。</p></div>
        <div class="min-h-0 flex-1 overflow-y-auto">
          <StatusStrip orientation="vertical" :state="state" :apply-error="actionErrors.apply || ''" :sync-error="actionErrors.sync || ''" />
          <div v-if="connection?.gateway.needsRetry && state.gateway.state === 'running'" class="px-5 pb-5"><UiButton class="w-full" :loading="actionBusy.apply" :disabled="!!applyDisabledReason" @click="gatewayAction('apply')">重试更新网关</UiButton></div>
          <div v-else-if="state.gateway.state === 'stopped' || state.gateway.state === 'error'" class="px-5 pb-5"><UiButton class="w-full" :loading="actionBusy.start" :disabled="gatewayBusy || modalOpen || mutations > 0" @click="gatewayAction('start')">{{ state.gateway.state === 'error' ? '重新启动网关' : '启动网关' }}</UiButton></div>
        </div>
        <div class="border-t border-bm-line bg-bm-surface p-5">
          <p class="mb-3 text-caption text-bm-secondary">{{ state.targets?.length ?? 0 }} 个接入目标 · {{ pendingTargets.length }} 个待更新</p>
          <UiButton variant="primary" class="w-full" :loading="actionBusy.sync" :disabled="!!syncDisabledReason" :title="syncDisabledReason || '同步到 WorkBuddy'" @click="openSync">管理工具接入</UiButton>
          <p v-if="syncDisabledReason" class="mt-1 text-caption leading-4 text-bm-secondary">原因：{{ syncDisabledReason }}</p>
          <p v-if="actionErrors.apply || actionErrors.sync" class="bm-break-anywhere mt-3 text-caption leading-5 text-bm-danger" role="alert">{{ actionErrors.apply || actionErrors.sync }}</p>
          <p class="mt-4 border-t border-bm-line pt-3 text-caption leading-5 text-bm-secondary">关闭管理页不会停止网关。同步文件不代表客户端已刷新。</p>
        </div>
      </aside>
    </div>
  </div>

  <ProviderDialog v-if="providerOpen && state" :provider="editingProvider" :latest="state.providers.find(provider => provider.id === editingProvider?.id) ?? null" :mode="state.mode" :default-endpoint="defaultEndpoint" :existing-codes="state.providers.map(provider => provider.code)" @saved="providerSaved" @close="providerOpen = false" />
  <DiscoverDialog v-if="discovering && state" :provider="state.providers.find(provider => provider.id === discovering?.id) ?? discovering" :routes="state.routes" :mode="state.mode" @changed="refresh" @close="discovering = null" />
  <RouteDrawer v-if="editingRoute" :route="editingRoute" :latest="state?.routes.find(route => route.id === editingRoute?.id) ?? null" @saved="routeSaved" @close="editingRoute = null" />
  <SettingsDrawer v-if="settingsOpen && state" :state="state" @close="settingsOpen = false" />
  <UiSheet :open="updateOpen" title="应用更新" width="600px" :show-close="updateState?.phase !== 'installing'" :close-on-backdrop="false" @close="updateState?.phase !== 'installing' && (updateOpen = false)">
    <UpdatePanel v-if="updateOpen" :blocked-reason="updateInstallBlock" />
    <template #footer><UiButton :disabled="updateState?.phase === 'installing'" @click="updateOpen = false">{{ updateState?.phase === 'downloading' ? '后台继续下载' : '关闭' }}</UiButton></template>
  </UiSheet>

  <UiSheet :open="mobileNav" title="上游服务" placement="right" width="320px" @close="mobileNav = false"><ProviderNav v-if="state" :providers="state.providers" :routes="state.routes" :selected="selected" @select="chooseProvider" @create="createProvider" /></UiSheet>

  <UiSheet :open="providerPicker" title="选择目标 Provider" width="460px" @close="providerPicker = false">
    <p class="mb-5 text-ui leading-6 text-bm-secondary">模型会保存到所选 Provider，并使用其 code 生成完整 alias。</p>
    <label class="bm-field"><span class="bm-field-label">添加到哪个 Provider？</span><select v-model="pickerId" class="bm-select"><option value="" disabled>选择已保存的 Provider</option><option v-for="provider in state?.providers" :key="provider.id" :value="provider.id">{{ provider.code }} · {{ provider.name }}</option></select></label>
    <template #footer><UiButton @click="providerPicker = false">取消</UiButton><UiButton variant="primary" :disabled="!pickerId" @click="confirmProviderPicker">继续<UiIcon name="arrow" :size="14" /></UiButton></template>
  </UiSheet>

  <UiSheet :open="!!assignmentRoute" :title="`分配模型 ${assignmentRoute?.alias ?? ''}`" width="560px" :show-close="!assignmentBusy" :close-on-backdrop="false" @close="closeAssignments">
    <p class="mb-4 text-ui text-bm-secondary">这里只保存分配关系，不写入工具配置。跟随全部模型的目标已自动包含此路由，若要单独排除，请到工具接入改为自选。</p>
    <label v-for="target in state?.targets ?? []" :key="target.id" class="mb-3 flex items-start gap-3 rounded-control border border-bm-line p-3">
      <input v-model="assignmentTargets" type="checkbox" :value="target.id" :disabled="assignmentBusy || target.selection.mode === 'all'" class="mt-1" />
      <span class="min-w-0"><strong class="text-ui">{{ target.name }}</strong><span class="ml-2 text-caption text-bm-secondary">{{ target.selection.mode === 'all' ? '跟随全部已启用模型' : '自选模型' }}</span><code class="bm-break-anywhere mt-1 block text-caption text-bm-secondary">{{ target.path }}</code></span>
    </label>
    <p v-if="!state?.targets?.length" class="text-ui text-bm-secondary">请先到工具接入添加目标。</p>
    <p v-if="assignmentError" class="mt-3 text-ui text-bm-danger" role="alert">{{ assignmentError }}</p>
    <template #footer><UiButton :disabled="assignmentBusy" @click="closeAssignments">取消</UiButton><UiButton variant="primary" :loading="assignmentBusy" @click="saveAssignments">保存分配</UiButton></template>
  </UiSheet>
  <UiConfirmHost />
  <UiToastHost />
</template>
