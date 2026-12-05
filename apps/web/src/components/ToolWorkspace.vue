<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import type { ModelOwnershipConflict } from '@buddymux/contracts';
import type { AppState } from '../api';
import { api, ApiError } from '../api';
import { confirm, notify } from '../feedback';
import { errorMessage } from '../model';
import { ownershipConflictGuidance, ownershipConflictReason, targetDraft, targetLabel, serializeTargetDraft, type PublicTarget, type TargetDraft, type TargetPreview, type TargetTool } from '../tool-model';
import UiButton from './UiButton.vue';
import UiSheet from './UiSheet.vue';

const props = defineProps<{ state: AppState }>();
const emit = defineEmits<{ changed: []; 'busy-change': [value: boolean] }>();
const targets = computed(() => props.state.targets ?? []);
const editor = ref(false);
const editingId = ref('');
const draft = ref<TargetDraft>(targetDraft());
const original = ref('');
const sourceRevision = ref<number | null>(null);
const busy = ref(false);
const error = ref('');
const ownershipIssue = ref<{ targetId: string; details: ModelOwnershipConflict; clear: boolean; phase: 'preview' | 'commit' } | null>(null);
const plan = ref<TargetPreview | null>(null);
const emptyConfirmed = ref(false);
const repairConfirmed = ref(false); // 托管标记恢复确认
const previewsBusy = ref('');
const candidates = ref<Array<{ path: string; exists: boolean; format: 'valid' | 'missing' | 'invalid' | 'denied' }>>([]);
const presets = ref<Array<{ tool: TargetTool; name: string; path: string; compatibility: string }>>([]);
const pathTouched = ref(false);
const probeNote = ref('推荐位置尚未检查。探测仅检查已知位置，不扫描磁盘。');
const dirty = computed(() => JSON.stringify(serializeTargetDraft(draft.value)) !== original.value);
const conflict = computed(() => !!editingId.value && targets.value.find(target => target.id === editingId.value)?.revision !== sourceRevision.value);
const planTarget = computed(() => targets.value.find(target => target.id === plan.value?.targetId));
const blockedGateway = computed(() => props.state.gateway.state === 'running' && (!!props.state.gateway.configurationError || props.state.gateway.version !== props.state.versions.saved));
const canCommit = computed(() => !!plan.value && !busy.value && !(plan.value.empty && !plan.value.exists) && (!(plan.value.empty && plan.value.removed.length) || emptyConfirmed.value) && (!plan.value.repaired.length || repairConfirmed.value) && (!blockedGateway.value || plan.value.clear));

function busyState(value: boolean) { busy.value = value; emit('busy-change', value || editor.value || !!plan.value); }
async function loadPresets() {
  try { const response = await api.request<{ presets: typeof presets.value }>('/api/targets/presets'); presets.value = response.presets; }
  catch (cause) { error.value = `读取推荐位置失败，可手填。${errorMessage(cause)}`; }
}
function openTarget(id?: string) {
  if (busy.value) return;
  const target = targets.value.find(item => item.id === id);
  editingId.value = target?.id ?? '';
  sourceRevision.value = target?.revision ?? null;
  draft.value = targetDraft(target);
  if (!target) {
    draft.value.tool = 'codebuddy-cn';
    draft.value.name = 'CodeBuddy 国内版';
    draft.value.path = presets.value.find(item => item.tool === draft.value.tool)?.path ?? '';
  }
  original.value = JSON.stringify(serializeTargetDraft(draft.value));
  pathTouched.value = !!target;
  candidates.value = [];
  error.value = '';
  editor.value = true;
  emit('busy-change', true);
}
async function closeEditor() {
  if (busy.value) return;
  if (dirty.value && !await confirm({ title: '放弃未保存的接入设置？', message: '外部配置文件尚未修改。', confirmLabel: '放弃更改', cancelLabel: '继续编辑' })) return;
  editor.value = false;
  emit('busy-change', false);
}
function chooseTool() {
  if (editingId.value) return;
  if (!pathTouched.value) draft.value.path = presets.value.find(item => item.tool === draft.value.tool)?.path ?? '';
  candidates.value = [];
  probeNote.value = '已切换工具。推荐位置尚未检查；手填内容不会被替换。';
}
async function detect() {
  busyState(true); error.value = '';
  try {
    const result = await api.post<{ candidates: typeof candidates.value }>('/api/targets/detect', { tool: draft.value.tool });
    candidates.value = result.candidates;
    probeNote.value = '探测完成。请自行选择候选；不会替换当前输入。格式通过不代表客户端已加载。';
  } catch (cause) { error.value = errorMessage(cause); }
  finally { busyState(false); }
}
async function save() {
  if (busy.value || conflict.value) return;
  busyState(true); error.value = '';
  try {
    const data = serializeTargetDraft(draft.value);
    const next = editingId.value
      ? await api.request<AppState>(`/api/targets/${encodeURIComponent(editingId.value)}`, { method: 'PUT', body: JSON.stringify({ name: data.name, selection: data.selection, expectedRevision: sourceRevision.value }) })
      : await api.post<AppState>('/api/targets', data);
    editor.value = false;
    const saved = editingId.value ? next.targets?.find(target => target.id === editingId.value) : next.targets?.find(target => !targets.value.some(old => old.id === target.id));
    notify('接入设置已保存，尚未写入工具配置。');
    emit('changed');
    if (saved) notify(`${saved.name}：可点击「预览并更新」检查配置差异。`);
  } catch (cause) { error.value = errorMessage(cause); }
  finally { busyState(false); }
}
async function previewTarget(id: string, clear = false) {
  if (busy.value || editor.value) return;
  error.value = ''; ownershipIssue.value = null; emptyConfirmed.value = false; repairConfirmed.value = false; previewsBusy.value = id;
  busyState(true);
  try { plan.value = await api.post<TargetPreview>(`/api/targets/${encodeURIComponent(id)}/preview`, { clear }); }
  catch (cause) {
    if (cause instanceof ApiError && cause.details) ownershipIssue.value = { targetId: id, details: cause.details, clear, phase: 'preview' };
    else error.value = `预览未完成。${errorMessage(cause)}`;
  }
  finally { previewsBusy.value = ''; busyState(false); }
}
function closePlan() { if (!busy.value) { plan.value = null; emit('busy-change', false); } }
async function commit() {
  if (!canCommit.value || !plan.value) return;
  busyState(true); error.value = ''; ownershipIssue.value = null;
  try {
    await api.post<AppState>(`/api/targets/${encodeURIComponent(plan.value.targetId)}/commit`, { approvalId: plan.value.approvalId, confirmEmpty: emptyConfirmed.value, confirmRepair: repairConfirmed.value });
    const clear = plan.value.clear;
    plan.value = null;
    notify(clear ? '已清理托管条目并停止管理；其他配置保留。' : '配置文件已确认更新；工具是否刷新仍需在客户端确认。');
    emit('changed');
  } catch (cause) {
    if (cause instanceof ApiError && cause.details && plan.value) ownershipIssue.value = { targetId: plan.value.targetId, details: cause.details, clear: plan.value.clear, phase: 'commit' };
    else error.value = `更新未获确认。${errorMessage(cause)} 请重新预览后再确认。`;
    // Approvals are single-use; never blindly resubmit a failed file write.
    plan.value = null;
    emit('changed');
  } finally { busyState(false); }
}
async function detach(target: PublicTarget) {
  if (busy.value) return;
  if (!await confirm({ title: `停止管理 ${target.name}？`, message: '不会删除或恢复外部文件，已写入的模型条目会保留。若希望先移除本工具条目，请取消并选择「清理后退出」。', confirmLabel: '仅停止管理', cancelLabel: '返回检查', tone: 'danger' })) return;
  busyState(true); error.value = '';
  try { await api.request(`/api/targets/${encodeURIComponent(target.id)}`, { method: 'DELETE' }); emit('changed'); notify('已停止管理，外部配置保留。'); }
  catch (cause) { error.value = errorMessage(cause); }
  finally { busyState(false); }
}
function unload(event: BeforeUnloadEvent) { if (editor.value || plan.value || busy.value) event.preventDefault(); }
onMounted(() => { void loadPresets(); window.addEventListener('beforeunload', unload); });
onBeforeUnmount(() => window.removeEventListener('beforeunload', unload));
defineExpose({ openTarget, previewTarget });
</script>

<template>
  <section class="bg-bm-surface px-4 py-7 sm:px-8" aria-label="工具接入">
    <div class="mx-auto max-w-[1120px]">
      <header class="flex flex-wrap items-start justify-between gap-4">
        <div><h1 class="text-page font-semibold tracking-tight">工具接入</h1><p class="mt-2 text-ui leading-6 text-bm-secondary">共用一份模型库，各工具独立分配。保存设置不写文件，预览确认后才更新。</p></div>
        <UiButton variant="primary" :disabled="busy" @click="openTarget()">添加工具</UiButton>
      </header>
      <p v-if="state.mode === 'demo'" class="mt-4 text-caption text-bm-demo">演示模式：推荐位置、探测与写入均限制在本次临时目录，不读取真实客户端配置。</p>
      <p v-if="error && !editor && !plan" class="bm-alert bm-alert--error mt-4" role="alert">{{ error }}</p>
      <p class="mt-5 border-y border-bm-line py-3 text-caption leading-6 text-bm-secondary">模型分配决定工具菜单，不是访问授权。停止网关不删除条目；文件已写入、客户端已刷新、调用成功是三件事。</p>
      <div v-if="!targets.length" class="py-14"><h2 class="text-[23px] font-semibold">还没有接入目标</h2><p class="mt-3 text-ui text-bm-secondary">选择 WorkBuddy 或 CodeBuddy 国内版，确认位置并分配模型。</p></div>
      <article v-for="target in targets" :key="target.id" class="border-b border-bm-line py-6">
        <div class="flex flex-wrap items-start justify-between gap-4">
          <div class="min-w-0 flex-1"><h2 class="text-[17px] font-semibold">{{ targetLabel(target) }}</h2><code class="bm-break-anywhere mt-2 block text-caption text-bm-secondary">{{ target.path }}</code></div>
          <div class="flex flex-wrap gap-2"><UiButton :disabled="busy" @click="openTarget(target.id)">配置与分配</UiButton><UiButton variant="primary" :loading="previewsBusy === target.id" :disabled="busy" @click="previewTarget(target.id)">预览并更新</UiButton></div>
        </div>
        <div class="mt-4 flex flex-wrap gap-x-6 gap-y-2 text-ui"><span>{{ target.selection.mode === 'all' ? '跟随全部已启用模型' : `自选 ${target.selection.routeIds.length} 个模型` }} · 当前可写入 {{ target.desiredModels.length }} 个</span><strong :class="target.lastError || ownershipIssue?.targetId === target.id ? 'text-bm-danger' : target.needsUpdate ? 'text-bm-pending' : 'text-bm-success'">{{ ownershipIssue?.targetId === target.id ? '归属冲突，未更新' : target.lastError ? '更新未完成' : target.needsUpdate ? '需要预览更新' : '期望配置无变化' }}</strong></div>
        <p v-if="target.receipt" class="mt-2 text-caption leading-6 text-bm-secondary">上次写入 {{ target.receipt.writtenAt }}；外部文件未重新检查，客户端刷新未验证。<span v-if="target.receipt.backupPath">备份：<code class="bm-break-anywhere">{{ target.receipt.backupPath }}</code></span></p>
        <p v-else class="mt-2 text-caption text-bm-secondary">{{ target.legacySyncedVersion !== null ? '保留原 WorkBuddy 的历史同步记录，尚无目标级文件核对证据。' : '尚未写入目标配置。' }}</p>
        <p v-if="target.lastError" class="mt-2 text-caption text-bm-danger" role="alert">{{ target.lastError }}</p>
        <div v-if="ownershipIssue?.targetId === target.id" class="bm-alert bm-alert--error mt-4" role="alert">
          <span class="bm-alert-mark" aria-hidden="true">!</span>
          <div class="min-w-0 flex-1">
            <h3 class="text-ui font-semibold">{{ ownershipIssue.details.scope === 'managed_history' ? '托管模型归属已变化，无法安全更新或清理' : '发现同 ID 模型，已阻止覆盖' }}</h3>
            <p class="mt-1">{{ ownershipIssue.phase === 'preview' ? '本次预览未修改配置文件。' : '本次更新因归属冲突已停止，未覆盖冲突条目。' }}请先处理以下 {{ ownershipIssue.details.conflicts.length }} 项归属冲突。</p>
            <ul class="mt-3 max-h-60 space-y-2 overflow-y-auto" aria-label="冲突模型及原因">
              <li v-for="item in ownershipIssue.details.conflicts" :key="`${item.id}:${item.reason}`">
                <code class="bm-break-anywhere font-semibold">{{ item.id }}</code>
                <span class="mt-0.5 block">{{ ownershipConflictReason(item.reason) }}</span>
              </li>
            </ul>
            <div class="mt-3 space-y-2"><p v-for="tip in ownershipConflictGuidance(ownershipIssue.details.scope, ownershipIssue.clear)" :key="tip">{{ tip }}</p></div>
            <div class="mt-3 flex flex-wrap gap-2">
              <UiButton size="sm" :disabled="busy" @click="previewTarget(target.id, ownershipIssue.clear)">我已处理，重新预览</UiButton>
              <UiButton v-if="ownershipIssue.details.scope === 'duplicate_id'" size="sm" :disabled="busy" @click="openTarget(target.id)">调整模型分配</UiButton>
              <UiButton variant="quiet" size="sm" :disabled="busy" @click="ownershipIssue = null">收起提示</UiButton>
            </div>
            <p class="mt-2 text-caption text-bm-secondary">错误码：CONFIG_CONFLICT</p>
          </div>
        </div>
        <p v-if="target.tool === 'codebuddy-cn'" class="mt-3 text-caption leading-6 text-bm-secondary">本机 CodeBuddy 国内版 4.12.4 已实机验证可用；不代表仅支持此版本。项目级 .codebuddy/models.json 可覆盖用户配置；客户端编辑模型可能移除托管标记；有本目标历史回执且网关连接信息匹配时，可在预览中确认恢复，无需手改文件；证据不足时仍拒绝接管。</p>
        <div class="mt-4 flex flex-wrap gap-3"><UiButton variant="quiet" size="sm" :disabled="busy" @click="detach(target)">仅停止管理</UiButton><UiButton variant="danger-quiet" size="sm" :disabled="busy" @click="previewTarget(target.id, true)">清理托管项后退出…</UiButton></div>
      </article>
    </div>
  </section>

  <UiSheet :open="editor" :title="editingId ? '配置工具接入' : '添加工具接入'" width="680px" :show-close="!busy" :close-on-backdrop="false" @close="closeEditor">
    <div class="space-y-5">
      <p v-if="error" class="bm-alert bm-alert--error" role="alert">{{ error }}</p>
      <p v-if="conflict" class="bm-alert bm-alert--warning" role="alert">目标已经变化，请关闭并重新编辑，避免覆盖较新的设置。</p>
      <label class="bm-field"><span class="bm-field-label">目标名称</span><input v-model="draft.name" class="bm-input" :disabled="busy" maxlength="512" /></label>
      <label class="bm-field"><span class="bm-field-label">工具与发行形态</span><select v-model="draft.tool" class="bm-select" :disabled="busy || !!editingId" @change="chooseTool"><option value="workbuddy">WorkBuddy</option><option value="codebuddy-cn">CodeBuddy 国内版</option></select></label>
      <label class="bm-field"><span class="bm-field-label">配置文件绝对路径</span><input v-model="draft.path" class="bm-input font-mono" :readonly="!!editingId" :disabled="busy" @input="pathTouched = true" /></label>
      <p v-if="editingId" class="text-caption leading-6 text-bm-secondary">位置固定以保留旧文件归属。换位置请新增目标，验证后再退出旧目标；不静默删除旧文件。</p>
      <template v-else><UiButton :loading="busy" :disabled="busy" @click="detect">探测已知位置</UiButton><p class="text-caption leading-6 text-bm-secondary">{{ probeNote }}</p><div v-for="candidate in candidates" :key="candidate.path" class="rounded-control border border-bm-line p-3"><code class="bm-break-anywhere text-caption">{{ candidate.path }}</code><p class="mt-1 text-caption">{{ candidate.format === 'valid' ? '找到文件，格式检查通过' : candidate.format === 'missing' ? '推荐位置未找到文件' : candidate.format === 'denied' ? '没有读取权限' : '格式或路径不支持' }}</p><UiButton size="sm" class="mt-2" :disabled="candidate.format === 'invalid' || candidate.format === 'denied'" @click="draft.path = candidate.path; pathTouched = true">使用此位置</UiButton></div></template>
      <fieldset class="border-t border-bm-line pt-4"><legend class="px-0 text-ui font-semibold">提供给此工具的模型</legend><label class="mt-3 flex items-start gap-2 text-ui"><input v-model="draft.selection.mode" type="radio" value="selected" :disabled="busy" class="mt-1" /><span>自选模型（默认）</span></label><label class="mt-3 flex items-start gap-2 text-ui"><input v-model="draft.selection.mode" type="radio" value="all" :disabled="busy" class="mt-1" /><span>跟随全部已启用模型<span class="mt-1 block text-caption text-bm-secondary">未来新增、重新启用的模型也会纳入待更新，但不会自动写文件。</span></span></label>
        <div v-if="draft.selection.mode === 'selected'" class="mt-4 max-h-64 space-y-2 overflow-y-auto rounded-control border border-bm-line p-3"><label v-for="route in state.routes" :key="route.id" class="flex items-start gap-2 text-ui"><input v-model="draft.selection.routeIds" type="checkbox" :value="route.id" :disabled="busy" class="mt-1" /><span class="min-w-0"><code class="bm-break-anywhere">{{ route.alias }}</code><span v-if="!route.enabled || !state.providers.some(p => p.id === route.providerId && p.enabled)" class="ml-2 text-caption text-bm-pending">暂不可用，分配保留，不写入工具</span></span></label><p v-if="!state.routes.length" class="text-caption text-bm-secondary">模型库尚无路由，可以先保存空分配，不创建外部空文件。</p></div>
      </fieldset>
      <p class="text-caption leading-6 text-bm-secondary">保存仅记录接入与分配，不改外部文件。写入前会重新校验格式、非托管冲突和文件变化。</p>
    </div>
    <template #footer><UiButton :disabled="busy" @click="closeEditor">取消</UiButton><UiButton variant="primary" :loading="busy" :disabled="conflict || !draft.name.trim() || !draft.path.trim()" @click="save">保存接入设置</UiButton></template>
  </UiSheet>

  <UiSheet :open="!!plan" :title="plan?.clear ? '清理托管条目并退出' : '预览工具配置更新'" width="680px" :show-close="!busy" :close-on-backdrop="false" @close="closePlan">
    <template v-if="plan">
      <h2 class="text-ui font-semibold">{{ planTarget?.name }}</h2><code class="bm-break-anywhere mt-2 block text-caption text-bm-secondary">{{ plan.path }}</code>
      <p class="mt-4 text-ui leading-6 text-bm-secondary">只更新 BuddyMux 托管条目，保留其他配置。本预览绑定当前目标、期望模型和文件内容，有效期 5 分钟；发生变化必须重新预览。</p>
      <p v-if="state.gateway.state !== 'running'" class="bm-alert bm-alert--warning mt-4">网关未运行；可以写入配置，但工具暂时无法调用模型。</p>
      <p v-if="blockedGateway && !plan.clear" class="bm-alert bm-alert--warning mt-4">网关尚未确认使用最新配置，请先返回模型库重试更新。</p>
      <div class="mt-5 grid gap-3 sm:grid-cols-2"><section v-for="group in [{ label: '新增', values: plan.added }, { label: '移除', values: plan.removed }, { label: '更新', values: plan.updated }, { label: '保留不变', values: plan.unchanged }]" :key="group.label" class="rounded-control border border-bm-line p-3"><h3 class="text-ui font-semibold">{{ group.label }} {{ group.values.length }}</h3><ul class="mt-2 space-y-1"><li v-for="id in group.values" :key="id"><code class="bm-break-anywhere text-caption">{{ id }}</code></li></ul></section></div>
      <section v-if="plan.repaired.length" class="bm-alert bm-alert--warning mt-4">
        <div><h3 class="font-semibold">恢复托管标记 {{ plan.repaired.length }} 项</h3><p class="mt-2">这些模型有本目标写入回执，且模型 ID、本机网关地址和凭据一致，可能由客户端编辑丢失标记。确认后会恢复归属并按上方预览更新或移除；客户端对托管字段的修改会被当前模型库覆盖，其他字段保留。</p><ul class="mt-2"><li v-for="id in plan.repaired" :key="id"><code class="bm-break-anywhere">{{ id }}</code></li></ul><label class="mt-3 flex items-start gap-2"><input v-model="repairConfirmed" type="checkbox" :disabled="busy" class="mt-1" /><span>确认这些是本目标原先托管的模型，允许恢复标记并执行本次预览。</span></label></div>
      </section>
      <p v-if="!plan.changed" class="mt-4 text-ui text-bm-secondary">当前文件没有模型或名单差异。确认只记录核对回执，不重写文件。</p>
      <p v-if="plan.empty && !plan.exists" class="bm-alert bm-alert--warning mt-4">没有模型且目标文件不存在，不会创建空文件。请返回分配模型。</p>
      <label v-if="plan.empty && plan.removed.length" class="mt-5 flex items-start gap-2 text-ui text-bm-danger"><input v-model="emptyConfirmed" type="checkbox" :disabled="busy" class="mt-1" /><span>确认移除此目标的全部 {{ plan.removed.length }} 个托管模型，其他条目保留{{ plan.clear ? '，然后停止管理此目标' : '' }}。</span></label>
      <p class="mt-4 text-caption leading-6 text-bm-secondary">已有文件会私密备份后原子替换。写入成功不代表客户端已刷新；请在工具内确认模型可见及实际调用。文件与备份含本机网关凭据，请妥善保管。</p>
    </template>
    <template #footer><UiButton :disabled="busy" @click="closePlan">返回检查</UiButton><UiButton variant="primary" :loading="busy" :disabled="!canCommit" @click="commit">{{ plan?.clear ? '确认清理并退出' : '确认更新配置' }}</UiButton></template>
  </UiSheet>
</template>
