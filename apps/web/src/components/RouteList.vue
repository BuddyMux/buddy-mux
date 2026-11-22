<script setup lang="ts">
import type { ModelRoute, PublicProvider } from '@buddymux/contracts';
import { capabilityStatus, formatTokens, routeCapabilitySource } from '../model';
import UiButton from './UiButton.vue';
import UiCopyButton from './UiCopyButton.vue';
import UiSwitch from './UiSwitch.vue';

const props = defineProps<{ routes: ModelRoute[]; providers: PublicProvider[]; busy: Record<string, boolean>; errors: Record<string, string> }>();
const emit = defineEmits<{ edit: [route: ModelRoute]; assign: [route: ModelRoute]; remove: [route: ModelRoute]; change: [route: ModelRoute, field: 'enabled', value: boolean]; copy: [value: string] }>();

function provider(route: ModelRoute) { return props.providers.find(item => item.id === route.providerId); }
function summary(route: ModelRoute, key: 'tools' | 'reasoning' | 'inputModalities') {
  const value = key === 'inputModalities' ? route.capabilities.inputModalities.includes('image') : route.capabilities[key];
  return capabilityStatus(value, routeCapabilitySource(route, key));
}
function shortSummary(route: ModelRoute, key: 'tools' | 'reasoning' | 'inputModalities') {
  return summary(route, key).split('（')[0];
}
function tokens(route: ModelRoute, key: 'contextWindow' | 'maxOutputTokens') {
  return routeCapabilitySource(route, key) === 'unknown' ? '未知' : formatTokens(route.capabilities[key]);
}
function toggle(route: ModelRoute, value: boolean) { emit('change', route, 'enabled', value); }
</script>

<template>
  <div class="bm-route-registry min-w-0 border-t border-bm-line">
    <div class="hidden overflow-x-auto md:block">
    <table class="bm-route-table w-full min-w-[960px] table-fixed border-collapse" aria-label="模型路由">
      <colgroup><col /><col class="w-[22%]" /><col class="w-[264px]" /><col class="w-[104px]" /><col class="w-[176px]" /></colgroup>
      <thead>
        <tr class="border-b border-bm-line">
          <th scope="col">路由</th>
          <th scope="col">上游模型</th>
          <th scope="col">能力声明</th>
          <th scope="col">启用</th>
          <th scope="col">操作</th>
        </tr>
      </thead>
      <tbody>
        <template v-for="route in routes" :key="route.id">
          <tr class="bm-route-row">
            <td>
              <div class="bm-route-alias min-w-0">
                <div class="flex min-w-0 items-center gap-1">
                  <code class="bm-route-code font-medium text-bm-strong" :title="route.alias">{{ route.alias }}</code>
                  <UiCopyButton :value="route.alias" label="复制路由" @copy="emit('copy', $event)" />
                </div>
                <p class="bm-route-caption" :title="provider(route)?.name">{{ provider(route)?.name }}</p>
              </div>
            </td>
            <td>
              <div class="flex min-w-0 items-center gap-1">
                <code class="bm-route-code text-bm-ink" :title="route.upstreamModelId">{{ route.upstreamModelId }}</code>
                <UiCopyButton :value="route.upstreamModelId" label="复制上游 ID" @copy="emit('copy', $event)" />
              </div>
              <p v-if="route.name" class="bm-route-caption" :title="route.name">{{ route.name }}</p>
            </td>
            <td>
              <div class="flex flex-wrap gap-x-3 gap-y-1 text-caption"><span class="whitespace-nowrap"><span class="text-bm-secondary">上下文</span> <span class="font-mono">{{ tokens(route, 'contextWindow') }}</span></span><span class="whitespace-nowrap"><span class="text-bm-secondary">输出</span> <span class="font-mono">{{ tokens(route, 'maxOutputTokens') }}</span></span></div>
              <div class="mt-2 grid grid-cols-3 gap-x-2 text-caption text-bm-secondary">
                <span class="min-w-0 truncate" :title="`工具：${summary(route, 'tools')}`">工具 {{ shortSummary(route, 'tools') }}</span>
                <span class="min-w-0 truncate" :title="`视觉：${summary(route, 'inputModalities')}`">视觉 {{ shortSummary(route, 'inputModalities') }}</span>
                <span class="min-w-0 truncate" :title="`思考：${summary(route, 'reasoning')}`">思考 {{ shortSummary(route, 'reasoning') }}</span>
              </div>
            </td>
            <td>
              <UiSwitch :model-value="route.enabled" :busy="busy[route.id]" :label="`启用路由 ${route.alias}`" :description="route.enabled ? '已启用' : '已禁用'" @update:model-value="toggle(route, $event)" />
              <p class="mt-1 text-caption text-bm-secondary" aria-live="polite">{{ busy[route.id] ? '保存中…' : route.enabled ? '纳入同步' : '不纳入同步' }}</p>
              <p v-if="provider(route)?.enabled === false" class="mt-1 text-caption text-bm-pending">Provider 已禁用；路由设置保留</p>
            </td>
            <td>
              <div class="flex items-center justify-end gap-2">
                <UiButton variant="quiet" size="sm" :disabled="busy[route.id]" :aria-label="`配置 ${route.alias} 的能力`" @click="emit('edit', route)">配置</UiButton>
                <UiButton variant="quiet" size="sm" :disabled="busy[route.id]" :aria-label="`分配 ${route.alias} 给工具`" @click="emit('assign', route)">分配</UiButton>
                <UiButton variant="danger-quiet" size="sm" :disabled="busy[route.id]" :aria-label="`删除 ${route.alias}`" @click="emit('remove', route)">删除</UiButton>
              </div>
            </td>
          </tr>
          <tr v-if="errors[route.id]"><td colspan="5" class="border-b border-bm-line bg-bm-danger-soft px-4 py-2 text-caption text-bm-danger" role="alert">{{ errors[route.id] }}</td></tr>
        </template>
      </tbody>
    </table>
    </div>

    <div class="divide-y divide-bm-line md:hidden" aria-label="模型路由">
      <article v-for="route in routes" :key="route.id" class="bm-route-record py-5" :aria-label="route.alias">
        <header>
          <div class="flex min-w-0 items-center justify-between gap-2"><code class="bm-break-anywhere text-ui font-medium">{{ route.alias }}</code><UiCopyButton :value="route.alias" label="复制路由" @copy="emit('copy', $event)" /></div>
          <p class="mt-1 text-caption text-bm-secondary">{{ provider(route)?.name }}</p>
        </header>
        <div class="mt-4 rounded-control bg-bm-canvas px-3 py-3"><span class="block text-caption text-bm-secondary">上游模型 ID</span><div class="mt-1 flex items-center justify-between gap-2"><code class="bm-break-anywhere text-ui">{{ route.upstreamModelId }}</code><UiCopyButton :value="route.upstreamModelId" label="复制上游 ID" @copy="emit('copy', $event)" /></div></div>
        <dl class="mt-4 space-y-3 text-caption">
          <div class="grid grid-cols-[72px_1fr] gap-3"><dt class="text-bm-secondary">能力声明</dt><dd class="m-0"><span class="font-mono">CTX {{ tokens(route, 'contextWindow') }} · OUT {{ tokens(route, 'maxOutputTokens') }}</span><p class="mt-1.5 leading-5 text-bm-secondary">工具：{{ summary(route, 'tools') }}<br />视觉：{{ summary(route, 'inputModalities') }}<br />思考：{{ summary(route, 'reasoning') }}</p></dd></div>
          <div class="grid grid-cols-[72px_1fr] items-center gap-3"><dt class="text-bm-secondary">状态</dt><dd class="m-0"><UiSwitch :model-value="route.enabled" :busy="busy[route.id]" :label="`启用路由 ${route.alias}`" :description="busy[route.id] ? '保存中…' : route.enabled ? '已启用 · 纳入同步' : '已禁用'" @update:model-value="toggle(route, $event)" /><p v-if="provider(route)?.enabled === false" class="mt-1 text-caption text-bm-pending">Provider 已禁用，路由自身设置保留。</p></dd></div>
        </dl>
        <p v-if="errors[route.id]" class="mt-3 text-caption text-bm-danger" role="alert">{{ errors[route.id] }}</p>
        <footer class="mt-4 flex items-center justify-end gap-2 border-t border-bm-line pt-3"><span v-if="busy[route.id]" class="mr-auto text-caption text-bm-secondary">保存中…</span><UiButton variant="quiet" size="sm" :disabled="busy[route.id]" @click="emit('edit', route)">配置</UiButton><UiButton variant="quiet" size="sm" :disabled="busy[route.id]" @click="emit('assign', route)">分配给工具</UiButton><UiButton variant="danger-quiet" size="sm" :disabled="busy[route.id]" @click="emit('remove', route)">删除</UiButton></footer>
      </article>
    </div>
  </div>
</template>
