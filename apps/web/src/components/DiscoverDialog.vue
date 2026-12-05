<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, reactive, ref, shallowRef, watch } from 'vue';
import { TabsContent, TabsList, TabsRoot, TabsTrigger } from 'reka-ui';
import type { ModelRoute, PublicProvider } from '@buddymux/contracts';
import { api, parseAppState, type AppState } from '../api';
import { buildModelRouteInput, cacheDiscoveryResponse, confirmDiscard, errorMessage, mappingErrors, parseModelIds, pendingMappings, savedFeedback, suggestModelCode, type DiscoveryCache, type DiscoveryResponse, type ModelMapping } from '../model';
import { notify } from '../feedback';
import UiButton from './UiButton.vue';
import UiSheet from './UiSheet.vue';

const props = defineProps<{ provider: PublicProvider; routes: ModelRoute[]; mode: 'demo' | 'real' }>();
const emit = defineEmits<{ close: []; changed: [] }>();
const visible = ref(true);
const addMethod = ref('upstream'); // 模型添加方式
const manualMode = computed(() => addMethod.value === 'manual'); // 当前是否手填模型
const text = ref('');
const query = ref('');
const discovery = shallowRef<DiscoveryCache | null>(null);
const models = computed(() => discovery.value?.models ?? null);
const fetchLabel = computed(() => `${models.value === null ? '获取' : '刷新'}${props.mode === 'demo' ? '演示' : ''}模型列表`);
const endpointChanged = 'Provider 端点已变化。请重新获取模型列表，或切换到手填模型 ID。';
const selected = ref<string[]>([]);
const codes = reactive<Record<string, string>>(Object.create(null));
const results = reactive<Record<string, { ok: boolean; error: string }>>(Object.create(null));
const fetching = ref(false);
const attempted = ref(false);
const cancelled = ref(false);
const saving = ref(false);
const error = ref('');
const discoveryError = ref('');
const dialogError = computed(() => error.value || (manualMode.value ? '' : discoveryError.value));
const fetchedAt = ref('');
const page = ref(1);
watch(addMethod, () => { error.value = ''; });

let controller: AbortController | undefined;
let providerRevision = 0;
const providerSnapshot = () => ({ id: props.provider.id, endpoint: props.provider.endpoint });
const existing = computed(() => props.routes.filter(route => route.providerId === props.provider.id));
const filtered = computed(() => (models.value ?? []).filter(id => id.toLocaleLowerCase().includes(query.value.toLocaleLowerCase())));
const pageModels = computed(() => filtered.value.slice((page.value - 1) * 40, page.value * 40));
const ids = computed(() => manualMode.value ? parseModelIds(text.value) : selected.value);
const mappings = computed<ModelMapping[]>(() => ids.value.map(id => ({ upstreamModelId: id, modelCode: existing.value.find(route => route.upstreamModelId === id)?.modelCode ?? codes[id] ?? suggestModelCode(id) })));
const pending = computed(() => pendingMappings(mappings.value, existing.value, Object.keys(results).filter(id => results[id]?.ok)));
const errors = computed(() => mappingErrors(pending.value, existing.value));
const invalid = computed(() => errors.value.some(Boolean));
const missingEvidence = computed(() => manualMode.value ? new Set<string>() : new Set(
  pending.value.filter(row => !buildModelRouteInput(props.provider, row, discovery.value)).map(row => row.upstreamModelId),
));
const completed = computed(() => Object.values(results).filter(result => result.ok).length);
const dirty = computed(() => pendingMappings([...new Set([...selected.value, ...parseModelIds(text.value)])].map(id => ({ upstreamModelId: id, modelCode: codes[id] ?? suggestModelCode(id) })), existing.value, Object.keys(results).filter(id => results[id]?.ok)).length > 0);

function mappingError(id: string): string {
  const index = pending.value.findIndex(row => row.upstreamModelId === id);
  return index >= 0 ? errors.value[index] ?? '' : '';
}

watch(ids, values => { for (const id of values) if (!(id in codes)) codes[id] = existing.value.find(route => route.upstreamModelId === id)?.modelCode ?? suggestModelCode(id); });
watch(query, () => { page.value = 1; });
watch([() => props.provider.id, () => props.provider.endpoint], ([id], [previousId]) => {
  providerRevision++;
  const hadDiscovery = !!controller || discovery.value !== null || selected.value.length > 0;
  abortDiscovery();
  clearDiscovery();
  if (id !== previousId) for (const key of Object.keys(results)) delete results[key];
  if (hadDiscovery) discoveryError.value = endpointChanged;
});

function clearDiscovery() {
  discovery.value = null;
  discoveryError.value = '';
  fetchedAt.value = '';
  cancelled.value = false;
  page.value = 1;
}
function abortDiscovery() {
  const previous = controller;
  controller = undefined;
  fetching.value = false;
  previous?.abort();
}
function alreadyAdded(id: string) { return existing.value.some(route => route.upstreamModelId === id) || results[id]?.ok; }
function selectFiltered() {
  selected.value = [...new Set([...selected.value, ...filtered.value.filter(id => !alreadyAdded(id))])];
}
async function discover() {
  if (fetching.value || saving.value) return;
  error.value = '';
  discoveryError.value = '';
  attempted.value = true;
  cancelled.value = false;
  fetching.value = true;
  const requested = providerSnapshot();
  const request = new AbortController();
  controller = request;
  try {
    const response = await api.post<DiscoveryResponse>(`/api/providers/${encodeURIComponent(requested.id)}/discover`, undefined, request.signal);
    if (controller !== request || request.signal.aborted) return;
    if (!Array.isArray(response?.models) || response.models.some(model => typeof model?.id !== 'string')) throw new Error('无法读取模型列表。已有路由未受影响。');
    const next = cacheDiscoveryResponse(requested, providerSnapshot(), response, discovery.value, selected.value);
    if (!next) { clearDiscovery(); discoveryError.value = endpointChanged; return; }
    discovery.value = next;
    page.value = 1;
    fetchedAt.value = new Date().toLocaleTimeString();
  } catch (cause) {
    if (controller === request && !request.signal.aborted) discoveryError.value = errorMessage(cause);
  } finally {
    if (controller === request) { controller = undefined; fetching.value = false; }
  }
}
function cancelFetch() {
  if (!fetching.value) return;
  abortDiscovery();
  cancelled.value = true;
}
async function close() {
  if (saving.value || !await confirmDiscard(dirty.value)) return;
  cancelFetch();
  visible.value = false;
  emit('close');
}
async function save() {
  if (fetching.value || saving.value || !pending.value.length || invalid.value || missingEvidence.value.size) return;
  const provider = providerSnapshot();
  const revision = providerRevision;
  const cache = manualMode.value ? undefined : discovery.value;
  const submissions = pending.value.map(row => buildModelRouteInput(props.provider, row, cache));
  if (submissions.some(input => input === null)) return;
  saving.value = true;
  error.value = '';
  let changed = false;
  let latest: AppState | null = null;
  try {
    for (const input of submissions) {
      if (input === null || providerRevision !== revision) { error.value = endpointChanged; return; }
      const id = input.upstreamModelId;
      results[id] = { ok: false, error: '' };
      try {
        latest = parseAppState(await api.post('/api/routes', input));
        changed = true;
        if (props.provider.id === provider.id) results[id] = { ok: true, error: '' };
      } catch (cause) {
        const message = errorMessage(cause);
        if (props.provider.id === provider.id) results[id] = { ok: false, error: message };
        if (message.endsWith('[DISCOVERY_ENDPOINT_CHANGED]')) { clearDiscovery(); error.value = message; return; }
      }
      await nextTick();
      if (providerRevision !== revision) { error.value = endpointChanged; return; }
    }
    if (pending.value.some(row => results[row.upstreamModelId]?.error)) error.value = '部分模型未保存。成功项已保留；检查下方错误后只重试未成功项。';
    else if (changed && latest) {
      const feedback = savedFeedback(latest, `${completed.value} 条模型`);
      notify(feedback.message, feedback.tone);
    }
  } finally {
    saving.value = false;
    if (changed) emit('changed');
  }
}
onBeforeUnmount(() => { providerRevision++; abortDiscovery(); });
</script>

<template>
  <UiSheet :open="visible" :title="`添加模型 · ${provider.code}`" width="840px" @close="close">
    <p class="bm-break-anywhere mb-5 text-caption leading-6 text-bm-secondary">API 基础地址：<code>{{ provider.endpoint }}</code></p>
    <div v-if="mode === 'demo'" class="bm-alert bm-alert--warning mb-4"><span class="bm-alert-mark">!</span><span>演示模式：仅访问本次演示上游，不代表真实上游兼容性。</span></div>
    <TabsRoot v-model="addMethod" class="bm-model-add-method" activation-mode="manual" :unmount-on-hide="true">
      <TabsList class="mb-5 flex border-b border-bm-line" aria-label="模型添加方式">
        <TabsTrigger value="upstream" class="min-h-11 border-b-2 border-transparent px-4 text-ui text-bm-secondary hover:text-bm-ink data-[state=active]:border-bm-accent data-[state=active]:font-semibold data-[state=active]:text-bm-accent disabled:cursor-not-allowed disabled:text-bm-disabled-text" :disabled="saving || fetching">从上游导入</TabsTrigger>
        <TabsTrigger value="manual" class="min-h-11 border-b-2 border-transparent px-4 text-ui text-bm-secondary hover:text-bm-ink data-[state=active]:border-bm-accent data-[state=active]:font-semibold data-[state=active]:text-bm-accent disabled:cursor-not-allowed disabled:text-bm-disabled-text" :disabled="saving || fetching">手填模型 ID</TabsTrigger>
      </TabsList>
      <div v-if="dialogError" class="bm-alert bm-alert--error mb-4" role="alert"><span class="bm-alert-mark">!</span><span>{{ dialogError }}</span></div>
      <TabsContent value="manual">
        <p class="mb-4 text-ui leading-6 text-bm-secondary">适合已知模型 ID，或上游不提供模型列表的情况。无需请求上游。</p>
        <label class="bm-field"><span class="bm-field-label">上游模型 ID（每行一个）</span><textarea v-model="text" class="bm-textarea font-mono" rows="6" spellcheck="false" aria-describedby="manual-help" :disabled="saving" /><span id="manual-help" class="bm-field-help">保留大小写、内部字符和斜杠；忽略空行和重复 ID。切换添加方式会保留输入。</span></label>
      </TabsContent>
      <TabsContent value="upstream">
        <p class="mb-4 text-ui leading-6 text-bm-secondary">获取此 Provider 提供的模型列表，再选择要添加的模型。不发送推理请求。</p>
        <div class="mb-4 flex flex-wrap items-center gap-2">
          <UiButton variant="primary" :loading="fetching" :disabled="saving" @click="discover">{{ fetchLabel }}</UiButton>
          <UiButton v-if="fetching" @click="cancelFetch">取消请求</UiButton>
          <span v-if="fetchedAt" class="text-caption text-bm-secondary">最近获取 {{ fetchedAt }}{{ fetching ? ' · 正在更新…' : '' }}</span>
        </div>
        <p v-if="cancelled && !fetching" class="bm-field-help" role="status">本次请求已取消。{{ models === null ? '可以重新获取，或手填模型 ID。' : '保留上次列表和已选模型。' }}</p>
        <div v-if="fetching && models === null" class="bm-discovery-loading py-4" aria-live="polite"><p class="mb-4 text-caption">正在从 {{ provider.code }} 获取模型列表…</p><div class="space-y-2"><div v-for="index in 3" :key="index" class="bm-skeleton h-4" :class="index === 2 ? 'w-1/2' : 'w-3/4'" /></div></div>
        <template v-if="models !== null">
          <label class="bm-field"><span class="bm-field-label">搜索模型 ID</span><input v-model="query" type="search" class="bm-input font-mono" spellcheck="false" /></label>
          <div class="mt-3 flex flex-wrap items-center justify-between gap-2 text-caption text-bm-secondary"><span aria-live="polite">已选 {{ selected.length }} 项 / 找到 {{ filtered.length }} 项</span><UiButton variant="quiet" size="sm" :disabled="saving || !filtered.length" @click="selectFiltered">仅选择当前筛选结果</UiButton></div>
          <div v-if="models.length === 0" class="mt-3 border-y border-bm-line px-2 py-6 text-caption text-bm-secondary">上游未返回模型。可以重新获取，或手填已知模型 ID。</div>
          <div v-else-if="!filtered.length" class="mt-3 border-y border-bm-line px-2 py-6 text-caption text-bm-secondary">没有匹配的模型 ID。<UiButton variant="quiet" size="sm" @click="query = ''">清空搜索</UiButton></div>
          <div v-else class="mt-3 max-h-[260px] overflow-y-auto border-y border-bm-line">
            <label v-for="id in pageModels" :key="id" class="flex min-h-[42px] cursor-pointer items-center gap-2.5 border-b border-bm-line px-2.5 text-ui last:border-b-0 hover:bg-bm-hover"><input v-model="selected" type="checkbox" :value="id" :disabled="!!alreadyAdded(id) || saving" class="accent-bm-accent" /><code class="min-w-0 flex-1 break-all">{{ id }}</code><span v-if="alreadyAdded(id)" class="shrink-0 text-caption text-bm-secondary">已添加</span></label>
          </div>
          <div v-if="filtered.length > 40" class="mt-3 flex items-center gap-2 text-caption"><UiButton size="sm" :disabled="page === 1" @click="page--">上一页</UiButton><span>第 {{ page }} / {{ Math.ceil(filtered.length / 40) }} 页</span><UiButton size="sm" :disabled="page * 40 >= filtered.length" @click="page++">下一页</UiButton></div>
        </template>
        <p v-else-if="!fetching && !attempted" class="bm-field-help">点击「{{ fetchLabel }}」后才会请求上游；打开窗口或切换添加方式不会发起请求。</p>
        <p class="bm-field-help mt-3">能力优先采用列表声明，缺项按精确 ID 补充模型默认，其余保留未知。添加后可调整。</p>
      </TabsContent>
    </TabsRoot>

    <section v-if="mappings.length" class="mt-6 border-t border-bm-line pt-5">
      <h3 class="text-ui font-semibold">确认模型映射</h3><p class="bm-field-help">路由代码（modelCode）用于生成完整别名（alias），与上游 ID 独立。建议值可编辑，冲突不会静默覆盖。</p>
      <div class="mt-4 max-h-[360px] space-y-4 overflow-y-auto pr-1">
        <div v-for="(row, index) in mappings" :key="row.upstreamModelId" class="border-b border-bm-line pb-4 last:border-b-0">
          <p class="mb-2"><span class="block text-caption text-bm-secondary">上游 ID</span><code class="bm-break-anywhere text-caption">{{ row.upstreamModelId }}</code></p>
          <label class="bm-field"><span class="bm-field-label">路由代码（modelCode）· 第 {{ index + 1 }} 项</span><input v-model="codes[row.upstreamModelId]" class="bm-input font-mono" spellcheck="false" :disabled="saving || !!alreadyAdded(row.upstreamModelId)" :aria-invalid="!!mappingError(row.upstreamModelId)" /><span class="bm-field-help">完整 alias：<code>{{ provider.code }}/{{ row.modelCode }}</code></span><span v-if="mappingError(row.upstreamModelId)" class="bm-field-error">{{ mappingError(row.upstreamModelId) }}</span></label>
          <p v-if="results[row.upstreamModelId]?.ok" class="mt-2 text-caption text-bm-success" role="status">此路由已保存并默认启用；网关结果见运行状态。工具若自选模型，需先分配；配置单独预览更新。</p>
          <p v-else-if="alreadyAdded(row.upstreamModelId)" class="mt-2 text-caption text-bm-secondary">此上游模型已添加，不会重复保存。</p>
          <p v-else-if="results[row.upstreamModelId]?.error" class="bm-break-anywhere mt-2 text-caption text-bm-danger" role="alert">{{ results[row.upstreamModelId]?.error }}</p>
          <template v-if="!manualMode && !alreadyAdded(row.upstreamModelId) && !models?.includes(row.upstreamModelId)">
            <p v-if="missingEvidence.has(row.upstreamModelId)" class="mt-2 text-caption text-bm-secondary">当前端点尚未返回该模型，无法按发现结果添加。请重新获取、移除该项，或切换到手填模式。</p>
            <p v-else class="mt-2 text-caption text-bm-secondary">本轮列表未返回该模型，仍可使用同一端点的上次发现结果添加。</p>
            <UiButton variant="quiet" size="sm" class="mt-1" :disabled="saving" :aria-label="`移除已选模型 ${row.upstreamModelId}`" @click="selected = selected.filter(id => id !== row.upstreamModelId)">移除已选模型</UiButton>
          </template>
        </div>
      </div>
    </section>
    <p v-if="mappings.length && !pending.length && !completed" class="bm-field-help">这些模型已添加，不会重复保存。</p>

    <template #footer>
      <span class="text-caption text-bm-secondary" aria-live="polite">{{ completed ? `本次已保存 ${completed} 条` : '新路由默认启用 · 工具按分配更新' }}</span>
      <div class="bm-sheet-actions">
        <UiButton :disabled="saving" @click="close()">{{ completed && !pending.length ? '完成' : '关闭' }}</UiButton>
        <UiButton variant="primary" :loading="saving" :disabled="fetching || !pending.length || invalid || missingEvidence.size > 0" @click="save">{{ saving ? '正在逐项保存…' : completed ? `重试 / 添加 ${pending.length} 个模型` : `添加 ${pending.length} 个模型` }}</UiButton>
      </div>
    </template>
  </UiSheet>
</template>
