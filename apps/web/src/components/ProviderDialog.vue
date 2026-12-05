<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref } from 'vue';
import { apiKeySchema, codeSchema, endpointSchema, resolveUaTarget, uaClientSchema, uaClients, type PublicProvider } from '@buddymux/contracts';
import { api, parseAppState } from '../api';
import { confirmDiscard, definitionChanged, errorMessage, providerDraft, removeCustomUaCandidate, serializeProvider, setCustomUaCandidate } from '../model';
import { notify } from '../feedback';
import UiButton from './UiButton.vue';
import UiCopyButton from './UiCopyButton.vue';
import UiSheet from './UiSheet.vue';
import UiSwitch from './UiSwitch.vue';

const props = defineProps<{ provider: PublicProvider | null; latest: PublicProvider | null; mode: 'demo' | 'real'; defaultEndpoint: string; existingCodes: string[] }>();
const emit = defineEmits<{ close: []; saved: [id?: string] }>();
const visible = ref(true);
const draft = reactive(providerDraft(props.provider));
if (!props.provider && props.mode === 'demo') draft.endpoint = props.defaultEndpoint;
function draftWithoutApiKey() {
  const { apiKey: _, ...fields } = draft;
  return JSON.stringify(fields);
}
const initial = ref(draftWithoutApiKey());
const loadedApiKey = ref('');
const baseline = ref(props.provider ? JSON.parse(JSON.stringify(props.provider)) as PublicProvider : null);
const conflict = computed(() => !!baseline.value && definitionChanged(baseline.value, props.latest));
const dirty = computed(() => draft.apiKey !== loadedApiKey.value || draftWithoutApiKey() !== initial.value);
const busy = ref(false);
const error = ref('');
const fieldErrors = reactive<Record<string, string>>({});
const uaOptions = uaClientSchema.options.map(id => ({ id, note: '', ...uaClients[id] }));
const uaPresetIds = new Set<string>(uaClientSchema.options);
const uaCustomTargets = computed(() => draft.uaAllowlist.filter(value => !uaPresetIds.has(value)));
// 自定义出站 UA 文本（customUaText）：取消勾选后仍保留输入，便于重新勾选时原样恢复。
const customUaText = ref(uaCustomTargets.value[0] ?? '');
const uaCustom = computed({
  get: () => customUaText.value,
  set: (value: string) => {
    customUaText.value = value;
    if (uaCustomTargets.value.length) draft.uaAllowlist = setCustomUaCandidate(draft.uaAllowlist, value, uaPresetIds);
  },
});
const includeUaCustom = computed({
  get: () => uaCustomTargets.value.length > 0,
  set: (enabled: boolean) => {
    draft.uaAllowlist = enabled
      ? setCustomUaCandidate(draft.uaAllowlist, customUaText.value, uaPresetIds)
      : removeCustomUaCandidate(draft.uaAllowlist, uaPresetIds);
  },
});
const outboundUa = computed(() => draft.uaAllowlist.map(resolveUaTarget).find(Boolean) || '入站 UA（未配置改写）');
const hasLegacyUa = computed(() => baseline.value?.headerNames.some(name => name.toLowerCase() === 'user-agent'));
const showApiKey = ref(false);
const keyLoading = ref(!!props.provider?.hasCredentials);
const keyError = ref('');
let keyController: AbortController | undefined;

async function loadApiKey() {
  keyController?.abort();
  showApiKey.value = false;
  keyError.value = '';
  if (!baseline.value?.hasCredentials) { keyLoading.value = false; return; }
  const controller = new AbortController();
  keyController = controller;
  keyLoading.value = true;
  try {
    const result = await api.request<{ apiKey: string }>(`/api/providers/${encodeURIComponent(baseline.value.id)}/api-key`, { signal: controller.signal });
    if (controller.signal.aborted) return;
    if (typeof result.apiKey !== 'string') throw new Error('API Key 响应无效');
    draft.apiKey = result.apiKey;
    loadedApiKey.value = result.apiKey;
    // 只更新密钥基线，保留用户读取期间对其他字段的修改状态。
  } catch (cause) {
    if (!controller.signal.aborted) keyError.value = `读取 API Key 失败，请重试。${errorMessage(cause)}`;
  } finally {
    if (!controller.signal.aborted) keyLoading.value = false;
  }
}

function clearApiKey() {
  keyController?.abort();
  draft.apiKey = '';
  loadedApiKey.value = '';
  initial.value = '';
  showApiKey.value = false;
}

onMounted(loadApiKey);
onBeforeUnmount(clearApiKey);

function validate(): boolean {
  fieldErrors.name = !draft.name.trim() ? '请填写显示名称' : draft.name.trim().length > 512 ? '显示名称不能超过 512 个字符' : '';
  fieldErrors.code = !props.provider
    ? (!codeSchema.safeParse(draft.code).success
      ? '字母或数字开头，仅含字母、数字、点、下划线和短横线，最多 128 字符'
      : props.existingCodes.includes(draft.code) ? '此 Provider code 已存在' : '')
    : '';
  fieldErrors.endpoint = endpointSchema.safeParse(draft.endpoint.trim()).success ? '' : '请填写不含用户名、密码、查询或片段的 HTTP(S) 基础地址';
  const keyValidation = apiKeySchema.safeParse(draft.apiKey);
  fieldErrors.apiKey = keyValidation.success ? '' : keyValidation.error.issues[0]?.message ?? 'API Key 格式无效';
  for (const key of Object.keys(fieldErrors)) if (!fieldErrors[key]) delete fieldErrors[key];
  return Object.keys(fieldErrors).length === 0;
}

/** copyCode（复制上游稳定代码）。 */
async function copyCode() {
  error.value = '';
  try { await api.writeClipboardText(props.provider?.code ?? draft.code); notify('Provider code 已复制'); }
  catch { error.value = '无法写入系统剪贴板，请重试，或选中 code 手动复制。'; }
}

async function close() {
  if (busy.value || !await confirmDiscard(dirty.value)) return;
  clearApiKey();
  draft.headers = [];
  visible.value = false;
  emit('close');
}

async function reloadLatest() {
  if (busy.value || !props.latest || !await confirmDiscard(dirty.value)) return;
  baseline.value = JSON.parse(JSON.stringify(props.latest)) as PublicProvider;
  Object.assign(draft, providerDraft(props.latest));
  customUaText.value = draft.uaAllowlist.find(value => !uaPresetIds.has(value)) ?? '';
  loadedApiKey.value = '';
  initial.value = draftWithoutApiKey();
  void loadApiKey();
  error.value = '';
  for (const key of Object.keys(fieldErrors)) delete fieldErrors[key];
}

async function save() {
  if (busy.value || conflict.value || keyLoading.value || keyError.value) return;
  error.value = '';
  if (!validate()) {
    await nextTick();
    const first = Object.keys(fieldErrors)[0];
    document.querySelector<HTMLInputElement>(`[name="${first}"]`)?.focus();
    return;
  }
  try {
    const input = serializeProvider(draft, !!props.provider, loadedApiKey.value);
    busy.value = true;
    const result = await api.request<import('../api').AppState>(props.provider ? `/api/providers/${encodeURIComponent(props.provider.id)}` : '/api/providers', { method: props.provider ? 'PUT' : 'POST', body: JSON.stringify(input) });
    parseAppState(result);
    clearApiKey();
    draft.headers = [];
    emit('saved', props.provider?.id ?? result.providers.find(provider => provider.code === draft.code)?.id);
    visible.value = false;
  } catch (cause) { error.value = `保存失败，输入已保留。${errorMessage(cause)}`; }
  finally { busy.value = false; }
}
</script>

<template>
  <UiSheet :open="visible" :title="provider ? `编辑 Provider · ${provider.code}` : '添加 Provider'" width="640px" @close="close">
    <form class="bm-provider-form" novalidate @submit.prevent="save">
      <div v-if="error" class="bm-alert bm-alert--error mb-5" role="alert"><span class="bm-alert-mark">!</span><span>{{ error }}</span></div>
      <div v-if="conflict" class="bm-alert bm-alert--warning mb-5" role="alert"><span class="bm-alert-mark">!</span><span>配置已在其他位置更新，当前输入已保留。请重新读取后检查，不会静默覆盖。<button v-if="latest" type="button" class="ml-2 underline" @click="reloadLatest">重新读取（会确认放弃草稿）</button><template v-else>此 Provider 已被删除，请关闭窗口检查当前配置。</template></span></div>
      <div v-if="mode === 'demo'" class="bm-alert bm-alert--warning mb-5" role="alert"><span class="bm-alert-mark">!</span><span>演示模式：仅存于本次演示内存，不写入系统凭据库。请勿输入真实密钥。端点只允许本次 mock 地址。</span></div>

      <section class="bm-form-section border-t-0 pt-0 mt-0">
        <h3>基本标识</h3>
        <label class="bm-field mt-4"><span class="bm-field-label">显示名称</span><input v-model="draft.name" name="name" data-autofocus class="bm-input" maxlength="512" autocomplete="off" :aria-invalid="!!fieldErrors.name" aria-describedby="provider-name-error" /><span v-if="fieldErrors.name" id="provider-name-error" class="bm-field-error">{{ fieldErrors.name }}</span></label>
        <label class="bm-field mt-4"><span class="bm-field-label">Provider code</span>
          <template v-if="provider"><span class="flex min-w-0 items-center gap-2"><code class="break-all text-ui font-medium">{{ provider.code }}</code><UiCopyButton :value="provider.code" label="复制 Provider code" @copy="copyCode" /></span><span class="bm-field-help">用于完整 alias，创建后不可更改。</span></template>
          <template v-else><input v-model="draft.code" name="code" class="bm-input" maxlength="128" autocomplete="off" spellcheck="false" :aria-invalid="!!fieldErrors.code" aria-describedby="provider-code-help provider-code-error" placeholder="例如 research" /><span id="provider-code-help" class="bm-field-help">用于完整 alias，创建后不可更改。</span><span v-if="fieldErrors.code" id="provider-code-error" class="bm-field-error">{{ fieldErrors.code }}</span></template>
        </label>
      </section>

      <section class="bm-form-section">
        <h3>上游连接</h3>
        <label class="bm-field mt-4"><span class="bm-field-label">上游协议</span><select v-model="draft.protocol" class="bm-select"><option value="chat">OpenAI Chat Completions</option><option value="responses">OpenAI Responses</option></select><span class="bm-field-help">Responses 由网关在内部转换为 Chat 供下游使用，端点仍填基础地址。</span></label>
        <label class="bm-field mt-4"><span class="bm-field-label">上游端点</span><input v-model="draft.endpoint" name="endpoint" class="bm-input" autocomplete="off" spellcheck="false" placeholder="https://api.example.com/v1" :aria-invalid="!!fieldErrors.endpoint" aria-describedby="provider-endpoint-help provider-endpoint-error" /><span id="provider-endpoint-help" class="bm-field-help">填写完整基础地址（通常以 /v1 结尾），不会自动补写路径。</span><span v-if="fieldErrors.endpoint" id="provider-endpoint-error" class="bm-field-error">{{ fieldErrors.endpoint }}</span><span v-if="mode === 'demo' && defaultEndpoint" class="bm-field-help bm-break-anywhere">本次演示端点：<code>{{ defaultEndpoint }}</code></span></label>
      </section>

      <section class="bm-form-section">
        <fieldset aria-describedby="provider-ua-help">
          <legend class="bm-field-label">上游客户端 UA 白名单</legend>
          <p id="provider-ua-help" class="bm-field-help mt-1">勾选该上游允许的客户端。BuddyMux 按勾选顺序取第一个有效 UA 覆盖 CodeBuddy 等客户端发来的 UA，其余作为候选保留；模型发现使用同一 UA。启用自定义完整 UA 时它排到候选首位，之后编辑保持原位。全部留空则透传入站 UA。此设置不是身份验证。</p>
          <div class="mt-3 grid grid-cols-1 gap-x-3 sm:grid-cols-2">
            <label v-for="option in uaOptions" :key="option.id" class="flex cursor-pointer items-start gap-2 py-2 min-h-11 text-caption">
              <input v-model="draft.uaAllowlist" :value="option.id" type="checkbox" class="accent-bm-accent mt-1" />
              <span class="min-w-0"><span class="font-medium">{{ option.label }}</span> <code class="text-bm-secondary break-all">{{ option.ua }}</code><span v-if="option.note" class="bm-field-help block break-words">{{ option.note }}</span></span>
            </label>
          </div>
          <label class="flex cursor-pointer items-center gap-2 py-2 text-caption">
            <input v-model="includeUaCustom" type="checkbox" class="accent-bm-accent" />
            <span>自定义完整 UA</span>
          </label>
          <label v-if="includeUaCustom" class="bm-field mt-2">
            <span class="bm-field-label">自定义出站 UA</span>
            <input v-model="uaCustom" class="bm-input" maxlength="512" autocomplete="off" spellcheck="false" placeholder="例如 codex_cli_rs/0.172.0 (macOS 15.7; arm64)" />
            <span class="bm-field-help">填写上游允许的完整请求头值；不含换行或控制字符。取消勾选只移除候选，保留此处文本；重新勾选后恢复为首位候选。</span>
          </label>
          <p class="bm-field-help mt-3 bm-break-anywhere">实际出站 UA：<code>{{ outboundUa }}</code></p>
        </fieldset>
      </section>

      <section class="bm-form-section">
        <h3>凭据与请求头</h3>
        <div class="bm-field mt-4">
          <label for="provider-api-key" class="bm-field-label">API Key</label>
          <div class="relative">
            <input id="provider-api-key" v-model="draft.apiKey" name="apiKey" :type="showApiKey ? 'text' : 'password'" class="bm-input w-full pr-12" :disabled="keyLoading || !!keyError || busy" maxlength="16384" autocomplete="new-password" spellcheck="false" autocapitalize="off" :aria-invalid="!!fieldErrors.apiKey" aria-describedby="provider-api-key-help provider-api-key-error" />
            <UiButton variant="quiet" size="sm" icon class="absolute right-1 top-1/2 -translate-y-1/2" :disabled="keyLoading || !!keyError" :aria-label="showApiKey ? '隐藏 API Key' : '显示 API Key'" :title="showApiKey ? '隐藏 API Key' : '显示 API Key'" :aria-pressed="showApiKey" aria-controls="provider-api-key" @click="showApiKey = !showApiKey">
              <svg v-if="showApiKey" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3 3 18 18M10.6 10.6a2 2 0 0 0 2.8 2.8M9.9 5.2A12 12 0 0 1 12 5c7 0 10 7 10 7a16 16 0 0 1-3.1 4.2M6.1 6.1C3.4 8.1 2 12 2 12s3 7 10 7a12 12 0 0 0 5.9-1.5" /></svg>
              <svg v-else width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7S2 12 2 12Z" /><circle cx="12" cy="12" r="3" /></svg>
            </UiButton>
          </div>
          <span id="provider-api-key-help" class="bm-field-help">{{ keyLoading ? '正在读取 API Key…' : '直接编辑，保存后更新；清空并保存将移除 API Key。' }}</span>
          <span v-if="fieldErrors.apiKey" id="provider-api-key-error" class="bm-field-error">{{ fieldErrors.apiKey }}</span>
          <span v-if="keyError" class="bm-field-error" role="alert">{{ keyError }}<button type="button" class="ml-2 underline" @click="loadApiKey">重试</button></span>
        </div>
        <div class="mt-5 border-t border-bm-line pt-5"><h3>自定义请求头</h3><p class="bm-field-help">{{ baseline?.headerNames.length ? `已存名称：${baseline.headerNames.join('、')}。头值不会回显。` : '尚无已存自定义请求头。' }}</p>
          <p class="bm-field-help">User-Agent 由上方“出站客户端 UA”管理，不接受同名自定义请求头。<template v-if="hasLegacyUa">已保存的同名请求头不会发送。</template></p>
          <label class="mt-3 flex items-center gap-2 text-caption"><input v-model="draft.replaceHeaders" type="checkbox" class="accent-bm-accent" />{{ provider ? '整体替换已存请求头' : '配置请求头' }}</label>
          <p v-if="draft.replaceHeaders && provider" class="bm-field-help">只保存下面列出的头；空列表将清除已存自定义头，不影响 API Key。</p>
          <div v-if="draft.replaceHeaders" class="mt-4 space-y-3">
            <div v-for="(header, index) in draft.headers" :key="index" class="grid grid-cols-1 items-end gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] border-b border-bm-line pb-3">
              <label class="bm-field"><span class="bm-field-label">头名称 {{ index + 1 }}</span><input v-model="header.name" class="bm-input" autocomplete="off" spellcheck="false" /></label>
              <label class="bm-field"><span class="bm-field-label">头值 {{ index + 1 }}</span><input v-model="header.value" type="password" class="bm-input" autocomplete="new-password" spellcheck="false" /></label>
              <UiButton size="sm" :aria-label="`移除请求头 ${index + 1}`" @click.prevent="draft.headers.splice(index, 1)">移除</UiButton>
            </div>
            <UiButton size="sm" @click.prevent="draft.headers.push({ name: '', value: '' })">添加请求头</UiButton>
          </div>
        </div>
      </section>

      <section class="bm-form-section">
        <h3>启用状态</h3>
        <div class="mt-4"><UiSwitch v-model="draft.enabled" label="启用 Provider" :description="draft.enabled ? '已启用' : '已禁用'" /><p class="bm-field-help ml-11">影响此 Provider 下所有路由，并决定其路由是否进入同步配置。</p></div>
      </section>
    </form>
    <template #footer><div class="bm-sheet-actions"><UiButton :disabled="busy" @click="close">{{ provider ? '放弃更改' : '取消' }}</UiButton><UiButton variant="primary" :loading="busy" :disabled="conflict || keyLoading || !!keyError" @click="save">{{ busy ? '正在保存…' : provider ? '保存更改' : '保存 Provider' }}</UiButton></div></template>
  </UiSheet>
</template>
