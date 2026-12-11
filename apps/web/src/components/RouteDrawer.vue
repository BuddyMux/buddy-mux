<script setup lang="ts">
import { computed, nextTick, reactive, ref } from 'vue';
import type { CapabilityKey, ModelRoute } from '@buddymux/contracts';
import { api, parseAppState } from '../api';
import { canMakeCapabilityManual, capabilitySourceLabel, confirmDiscard, definitionChanged, deriveDefaultEffort, effortOptions, errorMessage, manualCapabilityPatch, routeCapabilitiesDraft, routeCapabilitySource } from '../model';
import UiButton from './UiButton.vue';
import UiSheet from './UiSheet.vue';

const props = defineProps<{ route: ModelRoute; latest: ModelRoute | null }>();
const emit = defineEmits<{ close: []; saved: [] }>();
const visible = ref(true);
const busy = ref(false);
const error = ref('');
const draft = reactive(routeCapabilitiesDraft(props.route));
const touched = reactive(new Set<CapabilityKey>());
const unknownSelected = reactive(new Set<BooleanField>());
const baseline = ref(JSON.parse(JSON.stringify(props.route)) as ModelRoute);
const fieldErrors = reactive<Record<string, string>>({});
const conflict = computed(() => definitionChanged(baseline.value, props.latest));
const dirty = computed(() => touched.size > 0);
const defaultEffort = computed(() => deriveDefaultEffort(effortOptions.filter(effort => draft.reasoningEfforts.includes(effort))));
const allEffortsSelected = computed(() => effortOptions.every(effort => draft.reasoningEfforts.includes(effort)));
const someEffortsSelected = computed(() => draft.reasoningEfforts.some(effort => effortOptions.includes(effort)) && !allEffortsSelected.value);
const modalities = ['text', 'image', 'audio', 'video', 'file', 'pdf'];
const booleanFields = ['tools', 'reasoning', 'canDisableReasoning'] as const;
type BooleanField = (typeof booleanFields)[number];
const source = (key: CapabilityKey) => unknownSelected.has(key as BooleanField) ? 'unknown' : touched.has(key) ? 'manual' : routeCapabilitySource(baseline.value, key);
const sourceText = (key: CapabilityKey) => touched.has(key) ? `${unknownSelected.has(key as BooleanField) ? '未知' : '手工'} · 未保存` : capabilitySourceLabel(source(key));
const showManualAction = (key: CapabilityKey) => canMakeCapabilityManual(key, source(key), draft.reasoning);
const booleanValue = (key: BooleanField) => source(key) === 'unknown' ? undefined : draft[key];

function setBoolean(key: BooleanField, value: unknown) {
  if (value === '') {
    unknownSelected.add(key);
    touched.add(key);
    return;
  }
  if (value !== 'true' && value !== 'false') return;
  unknownSelected.delete(key);
  draft[key] = value === 'true';
  touched.add(key);
}
function markTouched(key: CapabilityKey) { touched.add(key); }
function setAllEfforts(checked: boolean) {
  draft.reasoningEfforts = checked ? [...effortOptions] : [];
  markTouched('reasoningEfforts');
}

function validate(): boolean {
  for (const [key, label] of [['contextWindow', '上下文上限'], ['maxOutputTokens', '最大输出']] as const) {
    const value = draft[key].trim();
    const valid = !value || (/^\d+$/.test(value) && Number.isSafeInteger(Number(value)) && Number(value) > 0);
    if (!valid) fieldErrors[key] = `${label}须为正整数，或留空表示未配置`;
    else delete fieldErrors[key];
  }
  return Object.keys(fieldErrors).length === 0;
}

async function close() {
  if (busy.value || !await confirmDiscard(dirty.value)) return;
  visible.value = false;
  emit('close');
}
async function reloadLatest() {
  if (busy.value || !props.latest || !await confirmDiscard(dirty.value)) return;
  baseline.value = JSON.parse(JSON.stringify(props.latest)) as ModelRoute;
  Object.assign(draft, routeCapabilitiesDraft(props.latest));
  touched.clear();
  unknownSelected.clear();
  error.value = '';
  for (const key of Object.keys(fieldErrors)) delete fieldErrors[key];
}
async function save() {
  if (busy.value || conflict.value || !dirty.value) return;
  error.value = '';
  if (!validate()) {
    await nextTick();
    const first = Object.keys(fieldErrors)[0];
    document.querySelector<HTMLInputElement>(`[name="${first}"]`)?.focus();
    return;
  }
  try {
    const patch = manualCapabilityPatch(draft, touched, unknownSelected);
    busy.value = true;
    parseAppState(await api.request(`/api/routes/${encodeURIComponent(props.route.id)}`, { method: 'PUT', body: JSON.stringify(patch) }));
    emit('saved');
    visible.value = false;
  } catch (cause) { error.value = `保存失败，输入已保留。${errorMessage(cause)}`; }
  finally { busy.value = false; }
}
</script>

<template>
  <UiSheet :open="visible" title="配置能力" placement="right" width="560px" @close="close">
    <div class="bm-capability-form">
      <div class="rounded-control border border-bm-line bg-bm-canvas px-4 py-4"><code class="bm-break-anywhere text-[14px] font-semibold">{{ baseline.alias }}</code><p class="bm-break-anywhere mt-2 text-caption text-bm-secondary">上游 ID：<code>{{ baseline.upstreamModelId }}</code></p></div>
      <div class="bm-alert mt-4" role="note"><span class="bm-alert-mark">i</span><span>这里记录能力声明，不代表已通过真实请求验证。保存只修改你操作过的字段，并保留其它字段的来源。</span></div>
      <div v-if="error" class="bm-alert bm-alert--error mt-4" role="alert"><span class="bm-alert-mark">!</span><span>{{ error }}</span></div>
      <div v-if="conflict" class="bm-alert bm-alert--warning mt-4" role="alert"><span class="bm-alert-mark">!</span><span>配置已在其他位置更新，当前输入已保留。<button v-if="latest" type="button" class="ml-2 underline" @click="reloadLatest">重新读取（会确认放弃草稿）</button><template v-else>此路由已被删除，请关闭窗口检查当前配置。</template></span></div>

      <section class="bm-form-section">
        <h3>上下文与输出</h3>
        <div class="bm-form-grid mt-4">
          <label class="bm-field"><span class="bm-field-label">上下文上限（token）</span><input v-model="draft.contextWindow" name="contextWindow" data-autofocus inputmode="numeric" class="bm-input font-mono" :aria-invalid="!!fieldErrors.contextWindow" aria-describedby="context-error" @input="markTouched('contextWindow')" /><span class="bm-field-help">{{ sourceText('contextWindow') }} <button v-if="showManualAction('contextWindow')" type="button" class="ml-2 text-bm-accent underline" @click="markTouched('contextWindow')">设为手工</button></span><span v-if="fieldErrors.contextWindow" id="context-error" class="bm-field-error">{{ fieldErrors.contextWindow }}</span></label>
          <label class="bm-field"><span class="bm-field-label">最大输出（token）</span><input v-model="draft.maxOutputTokens" name="maxOutputTokens" inputmode="numeric" class="bm-input font-mono" :aria-invalid="!!fieldErrors.maxOutputTokens" aria-describedby="output-error" @input="markTouched('maxOutputTokens')" /><span class="bm-field-help">{{ sourceText('maxOutputTokens') }} <button v-if="showManualAction('maxOutputTokens')" type="button" class="ml-2 text-bm-accent underline" @click="markTouched('maxOutputTokens')">设为手工</button></span><span v-if="fieldErrors.maxOutputTokens" id="output-error" class="bm-field-error">{{ fieldErrors.maxOutputTokens }}</span></label>
        </div>
        <p class="bm-field-help">修改时留空可清除上限。仅接受正整数。</p>
      </section>

      <section class="bm-form-section">
        <h3>输入与输出模态</h3>
        <fieldset class="mt-4"><legend class="bm-field-label">输入模态</legend><div class="bm-choice-row"><label v-for="option in modalities" :key="option" class="bm-choice flex items-center gap-2" :class="{ 'is-active': draft.inputModalities.includes(option) }"><input v-model="draft.inputModalities" type="checkbox" :value="option" class="accent-bm-accent" @change="markTouched('inputModalities')" />{{ option }}</label></div><p class="bm-field-help">{{ sourceText('inputModalities') }} <button v-if="showManualAction('inputModalities')" type="button" class="ml-2 text-bm-accent underline" @click="markTouched('inputModalities')">设为手工</button></p></fieldset>
        <fieldset class="mt-4"><legend class="bm-field-label">输出模态</legend><div class="bm-choice-row"><label v-for="option in modalities" :key="option" class="bm-choice flex items-center gap-2" :class="{ 'is-active': draft.outputModalities.includes(option) }"><input v-model="draft.outputModalities" type="checkbox" :value="option" class="accent-bm-accent" @change="markTouched('outputModalities')" />{{ option }}</label></div><p class="bm-field-help">{{ sourceText('outputModalities') }} <button v-if="showManualAction('outputModalities')" type="button" class="ml-2 text-bm-accent underline" @click="markTouched('outputModalities')">设为手工</button></p></fieldset>
        <p class="bm-field-help">可输入其他模态名称。输入能力不代表输出能力。</p>
      </section>

      <section class="bm-form-section">
        <h3>工具调用</h3>
        <label class="bm-field mt-4"><span class="bm-field-label">工具调用支持</span><select :value="booleanValue('tools') ?? ''" class="bm-select" aria-label="工具调用支持" @change="setBoolean('tools', $event.target.value)"><option value="">未知</option><option value="true">支持</option><option value="false">不支持</option></select><span class="bm-field-help">{{ sourceText('tools') }} <button v-if="showManualAction('tools')" type="button" class="ml-2 text-bm-accent underline" @click="markTouched('tools')">设为手工</button></span></label>
      </section>

      <section class="bm-form-section">
        <h3>思考配置</h3>
        <label class="bm-field mt-4"><span class="bm-field-label">思考支持</span><select :value="booleanValue('reasoning') ?? ''" class="bm-select" aria-label="思考支持" @change="setBoolean('reasoning', $event.target.value)"><option value="">未知</option><option value="true">支持</option><option value="false">不支持</option></select><span class="bm-field-help">{{ sourceText('reasoning') }} <button v-if="showManualAction('reasoning')" type="button" class="ml-2 text-bm-accent underline" @click="markTouched('reasoning')">设为手工</button></span></label>
        <fieldset class="mt-4" :disabled="!draft.reasoning"><legend class="bm-field-label flex w-full items-center justify-between gap-3"><span>可接受的思考强度</span><label class="flex cursor-pointer items-center gap-2 text-caption text-bm-secondary"><input type="checkbox" class="accent-bm-accent" :checked="allEffortsSelected" :indeterminate="someEffortsSelected" @change="setAllEfforts(($event.target as HTMLInputElement).checked)" />全选</label></legend><div class="bm-choice-row mt-3"><label v-for="effort in effortOptions" :key="effort" class="bm-choice flex items-center gap-2" :class="{ 'is-active': draft.reasoningEfforts.includes(effort) }"><input v-model="draft.reasoningEfforts" type="checkbox" :value="effort" class="accent-bm-accent" @change="markTouched('reasoningEfforts')" />{{ effort }}</label></div><p class="bm-field-help">{{ sourceText('reasoningEfforts') }} <button v-if="showManualAction('reasoningEfforts')" type="button" class="ml-2 text-bm-accent underline" @click="markTouched('reasoningEfforts')">设为手工</button></p></fieldset>
        <label class="bm-field mt-4"><span class="bm-field-label">允许关闭思考</span><select :value="booleanValue('canDisableReasoning') ?? ''" class="bm-select" aria-label="允许关闭思考" @change="setBoolean('canDisableReasoning', $event.target.value)"><option value="">未知</option><option value="true" :disabled="!draft.reasoning">允许</option><option value="false" :disabled="!draft.reasoning">不允许</option></select><span class="bm-field-help">{{ sourceText('canDisableReasoning') }} <button v-if="showManualAction('canDisableReasoning')" type="button" class="ml-2 text-bm-accent underline" @click="markTouched('canDisableReasoning')">设为手工</button></span></label>
        <p class="bm-field-help">{{ !draft.reasoning ? '未声明支持思考时，强度和关闭选项不参与 WorkBuddy 投影；原值保留。' : defaultEffort ? `派生默认强度：${defaultEffort}。优先采用 high，否则取已选最高档。` : '没有已知的默认强度。' }}</p>
      </section>

      <p class="bm-field-help mt-6 border-t border-bm-line pt-5">思考、多模态和厂商扩展不保证跨上游一致。下游接口为 Chat Completions，不表示上游协议或能力已验证兼容。</p>
    </div>
    <template #footer><span v-if="dirty" class="text-caption text-bm-secondary">保存后自动更新运行中的网关，不会自动写入工具配置。</span><div class="bm-sheet-actions"><UiButton :disabled="busy" @click="close">放弃更改</UiButton><UiButton variant="primary" :loading="busy" :disabled="conflict || !dirty" @click="save">{{ busy ? '正在保存…' : '保存能力' }}</UiButton></div></template>
  </UiSheet>
</template>
