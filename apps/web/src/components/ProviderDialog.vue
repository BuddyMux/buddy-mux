<script setup lang="ts">
import { computed, nextTick, reactive, ref } from 'vue';
import { codeSchema, endpointSchema, type PublicProvider } from '@buddymux/contracts';
import { api, parseAppState } from '../api';
import { confirmDiscard, definitionChanged, errorMessage, providerDraft, serializeProvider } from '../model';
import { notify } from '../feedback';
import UiButton from './UiButton.vue';
import UiSheet from './UiSheet.vue';
import UiSwitch from './UiSwitch.vue';

const props = defineProps<{ provider: PublicProvider | null; latest: PublicProvider | null; mode: 'demo' | 'real'; defaultEndpoint: string; existingCodes: string[] }>();
const emit = defineEmits<{ close: []; saved: [id?: string] }>();
const visible = ref(true);
const draft = reactive(providerDraft(props.provider));
if (!props.provider && props.mode === 'demo') draft.endpoint = props.defaultEndpoint;
const initial = ref(JSON.stringify(draft));
const baseline = ref(props.provider ? JSON.parse(JSON.stringify(props.provider)) as PublicProvider : null);
const conflict = computed(() => !!baseline.value && definitionChanged(baseline.value, props.latest));
const dirty = computed(() => JSON.stringify(draft) !== initial.value);
const busy = ref(false);
const error = ref('');
const fieldErrors = reactive<Record<string, string>>({});

function validate(): boolean {
  fieldErrors.name = !draft.name.trim() ? '请填写显示名称' : draft.name.trim().length > 512 ? '显示名称不能超过 512 个字符' : '';
  fieldErrors.code = !props.provider
    ? (!codeSchema.safeParse(draft.code).success
      ? '字母或数字开头，仅含字母、数字、点、下划线和短横线，最多 128 字符'
      : props.existingCodes.includes(draft.code) ? '此 Provider code 已存在' : '')
    : '';
  fieldErrors.endpoint = endpointSchema.safeParse(draft.endpoint.trim()).success ? '' : '请填写不含用户名、密码、查询或片段的 HTTP(S) 基础地址';
  for (const key of Object.keys(fieldErrors)) if (!fieldErrors[key]) delete fieldErrors[key];
  return Object.keys(fieldErrors).length === 0;
}

async function copyCode() {
  try { await navigator.clipboard.writeText(props.provider?.code ?? draft.code); notify('Provider code 已复制'); }
  catch { error.value = '无法访问剪贴板，请选中 code 手动复制。'; }
}

async function close() {
  if (busy.value || !await confirmDiscard(dirty.value)) return;
  draft.apiKey = '';
  draft.headers = [];
  visible.value = false;
  emit('close');
}

async function reloadLatest() {
  if (busy.value || !props.latest || !await confirmDiscard(dirty.value)) return;
  baseline.value = JSON.parse(JSON.stringify(props.latest)) as PublicProvider;
  Object.assign(draft, providerDraft(props.latest));
  initial.value = JSON.stringify(draft);
  error.value = '';
  for (const key of Object.keys(fieldErrors)) delete fieldErrors[key];
}

async function save() {
  if (busy.value || conflict.value) return;
  error.value = '';
  if (!validate()) {
    await nextTick();
    const first = Object.keys(fieldErrors)[0];
    document.querySelector<HTMLInputElement>(`[name="${first}"]`)?.focus();
    return;
  }
  try {
    const input = serializeProvider(draft, !!props.provider);
    busy.value = true;
    const result = await api.request<import('../api').AppState>(props.provider ? `/api/providers/${encodeURIComponent(props.provider.id)}` : '/api/providers', { method: props.provider ? 'PUT' : 'POST', body: JSON.stringify(input) });
    parseAppState(result);
    draft.apiKey = '';
    draft.headers = [];
    emit('saved', props.provider?.id ?? result.providers.find(provider => provider.code === draft.code)?.id);
    visible.value = false;
  } catch (cause) { error.value = `保存失败，输入已保留。${errorMessage(cause)}`; }
  finally { busy.value = false; }
}
</script>

<template>
  <UiSheet :open="visible" :title="provider ? `编辑 Provider · ${provider.code}` : '添加 Provider'" :eyebrow="provider ? 'UPSTREAM CONFIGURATION' : 'NEW UPSTREAM'" width="640px" @close="close">
    <form class="bm-provider-form" novalidate @submit.prevent="save">
      <div v-if="error" class="bm-alert bm-alert--error mb-5" role="alert"><span class="bm-alert-mark">!</span><span>{{ error }}</span></div>
      <div v-if="conflict" class="bm-alert bm-alert--warning mb-5" role="alert"><span class="bm-alert-mark">!</span><span>配置已在其他位置更新，当前输入已保留。请重新读取后检查，不会静默覆盖。<button v-if="latest" type="button" class="ml-2 underline" @click="reloadLatest">重新读取（会确认放弃草稿）</button><template v-else>此 Provider 已被删除，请关闭窗口检查当前配置。</template></span></div>
      <div v-if="mode === 'demo'" class="bm-alert bm-alert--warning mb-5" role="alert"><span class="bm-alert-mark">!</span><span>演示模式：仅存于本次演示内存，不写入系统凭据库。请勿输入真实密钥。端点只允许本次 mock 地址。</span></div>

      <section class="bm-form-section border-t-0 pt-0 mt-0">
        <span class="bm-section-kicker">01 · Identity</span><h3>基本标识</h3>
        <label class="bm-field mt-4"><span class="bm-field-label">显示名称</span><input v-model="draft.name" name="name" data-autofocus class="bm-input" maxlength="512" autocomplete="off" :aria-invalid="!!fieldErrors.name" aria-describedby="provider-name-error" /><span v-if="fieldErrors.name" id="provider-name-error" class="bm-field-error">{{ fieldErrors.name }}</span></label>
        <label class="bm-field mt-4"><span class="bm-field-label">Provider code</span>
          <template v-if="provider"><span class="flex items-center gap-3"><code class="bm-readonly flex-1">{{ provider.code }}</code><UiButton variant="quiet" size="sm" :aria-label="`复制 Provider code ${provider.code}`" @click.prevent="copyCode">复制</UiButton></span><span class="bm-field-help">用于完整 alias，创建后不可更改。</span></template>
          <template v-else><input v-model="draft.code" name="code" class="bm-input" maxlength="128" autocomplete="off" spellcheck="false" :aria-invalid="!!fieldErrors.code" aria-describedby="provider-code-help provider-code-error" placeholder="例如 research" /><span id="provider-code-help" class="bm-field-help">用于完整 alias，创建后不可更改。</span><span v-if="fieldErrors.code" id="provider-code-error" class="bm-field-error">{{ fieldErrors.code }}</span></template>
        </label>
      </section>

      <section class="bm-form-section">
        <span class="bm-section-kicker">02 · Connection</span><h3>上游连接</h3>
        <label class="bm-field mt-4"><span class="bm-field-label">上游协议</span><select v-model="draft.protocol" class="bm-select"><option value="chat">OpenAI Chat Completions</option><option value="responses">OpenAI Responses</option></select><span class="bm-field-help">Responses 由网关在内部转换为 Chat 供下游使用，端点仍填基础地址。</span></label>
        <label class="bm-field mt-4"><span class="bm-field-label">上游端点</span><input v-model="draft.endpoint" name="endpoint" class="bm-input" autocomplete="off" spellcheck="false" placeholder="https://api.example.com/v1" :aria-invalid="!!fieldErrors.endpoint" aria-describedby="provider-endpoint-help provider-endpoint-error" /><span id="provider-endpoint-help" class="bm-field-help">填写完整基础地址（通常以 /v1 结尾），不会自动补写路径。</span><span v-if="fieldErrors.endpoint" id="provider-endpoint-error" class="bm-field-error">{{ fieldErrors.endpoint }}</span><span v-if="mode === 'demo' && defaultEndpoint" class="bm-field-help bm-break-anywhere">本次演示端点：<code>{{ defaultEndpoint }}</code></span></label>
      </section>

      <section class="bm-form-section">
        <span class="bm-section-kicker">03 · Credentials</span><h3>凭据与请求头</h3>
        <label class="bm-field mt-4"><span class="bm-field-label">{{ baseline?.hasCredentials ? '替换 API Key（凭据已配置）' : 'API Key' }}</span><input v-model="draft.apiKey" type="password" class="bm-input" autocomplete="new-password" spellcheck="false" /><span class="bm-field-help">{{ provider ? '留空保留现有 API Key。已保存秘密不会回显，关闭窗口后清除本次输入。' : '无需认证时可留空；密钥不会保存到浏览器。' }}</span></label>
        <div class="mt-5 border-t border-bm-line pt-5"><h3>自定义请求头</h3><p class="bm-field-help">{{ baseline?.headerNames.length ? `已存名称：${baseline.headerNames.join('、')}。头值不会回显。` : '尚无已存自定义请求头。' }}</p>
          <label class="mt-3 flex items-center gap-2 text-[12px]"><input v-model="draft.replaceHeaders" type="checkbox" class="accent-bm-accent" />{{ provider ? '整体替换已存请求头' : '配置请求头' }}</label>
          <p v-if="draft.replaceHeaders && provider" class="bm-field-help">只保存下面列出的头；空列表将清除已存自定义头，不影响 API Key。</p>
          <div v-if="draft.replaceHeaders" class="mt-4 space-y-3">
            <div v-for="(header, index) in draft.headers" :key="index" class="grid grid-cols-[1fr_1fr_auto] items-end gap-3 border-b border-bm-line pb-3">
              <label class="bm-field"><span class="bm-field-label">头名称 {{ index + 1 }}</span><input v-model="header.name" class="bm-input" autocomplete="off" spellcheck="false" /></label>
              <label class="bm-field"><span class="bm-field-label">头值 {{ index + 1 }}</span><input v-model="header.value" type="password" class="bm-input" autocomplete="new-password" spellcheck="false" /></label>
              <UiButton size="sm" :aria-label="`移除请求头 ${index + 1}`" @click.prevent="draft.headers.splice(index, 1)">移除</UiButton>
            </div>
            <UiButton size="sm" @click.prevent="draft.headers.push({ name: '', value: '' })">添加请求头</UiButton>
          </div>
        </div>
      </section>

      <section class="bm-form-section">
        <span class="bm-section-kicker">04 · State</span><h3>启用状态</h3>
        <div class="mt-4"><UiSwitch v-model="draft.enabled" label="启用 Provider" description="已启用" /><p class="bm-field-help ml-11">影响此 Provider 下所有路由，并决定其路由是否进入同步配置。</p></div>
      </section>
    </form>
    <template #footer><span v-if="dirty" class="text-[11px] text-bm-secondary">有未保存更改；保存不会自动应用或同步。</span><div class="bm-sheet-actions"><UiButton :disabled="busy" @click="close">{{ provider ? '放弃更改' : '取消' }}</UiButton><UiButton variant="primary" :loading="busy" :disabled="conflict" @click="save">{{ busy ? '正在保存…' : provider ? '保存更改' : '保存 Provider' }}</UiButton></div></template>
  </UiSheet>
</template>
