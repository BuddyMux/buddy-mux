<script setup lang="ts">
import type { ModelRoute, PublicProvider } from '@buddymux/contracts';
import { capabilityStatus, formatTokens, routeCapabilitySource } from '../model';
import UiButton from './UiButton.vue';
import UiIcon from './UiIcon.vue';
import UiSwitch from './UiSwitch.vue';

const props = defineProps<{ routes: ModelRoute[]; providers: PublicProvider[]; busy: Record<string, boolean>; errors: Record<string, string> }>();
const emit = defineEmits<{ edit: [route: ModelRoute]; remove: [route: ModelRoute]; change: [route: ModelRoute, field: 'enabled', value: boolean]; copy: [value: string] }>();

function provider(route: ModelRoute) { return props.providers.find(item => item.id === route.providerId); }
function summary(route: ModelRoute, key: 'tools' | 'reasoning' | 'inputModalities') {
  const value = key === 'inputModalities' ? route.capabilities.inputModalities.includes('image') : route.capabilities[key];
  return capabilityStatus(value, routeCapabilitySource(route, key));
}
function tokens(route: ModelRoute, key: 'contextWindow' | 'maxOutputTokens') {
  return routeCapabilitySource(route, key) === 'unknown' ? '未知' : formatTokens(route.capabilities[key]);
}
function toggle(route: ModelRoute, value: boolean) { emit('change', route, 'enabled', value); }
</script>

<template>
  <div class="bm-route-registry min-w-0 border-t border-bm-line">
    <table class="hidden w-full table-fixed border-collapse md:table" aria-label="模型路由">
      <colgroup><col class="w-[29%]" /><col class="w-[23%]" /><col class="w-[23%]" /><col class="w-[15%]" /><col class="w-[10%]" /></colgroup>
      <thead>
        <tr class="border-b border-bm-line text-left">
          <th class="px-3 py-3 font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-bm-secondary" scope="col">Route alias</th>
          <th class="px-3 py-3 font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-bm-secondary" scope="col">Upstream model</th>
          <th class="px-3 py-3 font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-bm-secondary" scope="col">Declared capabilities</th>
          <th class="px-3 py-3 font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-bm-secondary" scope="col">Route state</th>
          <th class="px-3 py-3 text-right font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-bm-secondary" scope="col">Actions</th>
        </tr>
      </thead>
      <tbody>
        <template v-for="route in routes" :key="route.id">
          <tr class="bm-route-row border-b border-[#dfe4e7] align-top hover:bg-[#f0f3f4]">
            <td class="px-3 py-6">
              <div class="bm-route-alias flex items-start gap-2">
                <span class="mt-2 h-2 w-2 shrink-0 border" :class="route.enabled ? 'border-bm-accent bg-bm-accent' : 'border-bm-line-strong'" />
                <div class="min-w-0">
                  <div class="flex items-center gap-2"><code class="truncate text-[14px] font-semibold text-bm-ink" :title="route.alias">{{ route.alias }}</code><UiButton variant="quiet" size="sm" class="!min-h-0 !px-0 !text-[10px] !text-bm-accent" :aria-label="`复制 ${route.alias}`" :title="`复制 ${route.alias}`" @click="emit('copy', route.alias)">复制</UiButton></div>
                  <p class="mt-1.5 truncate text-[10px] text-bm-secondary" :title="provider(route)?.name">{{ provider(route)?.name }}</p>
                </div>
              </div>
            </td>
            <td class="px-3 py-6">
              <div class="flex items-start gap-1.5"><UiIcon name="arrow" :size="13" class="mt-1 shrink-0 text-bm-line-strong" /><div class="min-w-0"><div class="flex items-center gap-2"><code class="break-all text-[12px] text-[#34434d]" :title="route.upstreamModelId">{{ route.upstreamModelId }}</code><UiButton variant="quiet" size="sm" class="!min-h-0 !px-0 !text-[10px] !text-bm-accent" :aria-label="`复制上游 ID ${route.upstreamModelId}`" @click="emit('copy', route.upstreamModelId)">复制</UiButton></div><p class="mt-1.5 truncate text-[10px] text-bm-secondary" :title="route.name">{{ route.name }}</p></div></div>
            </td>
            <td class="px-3 py-6">
              <div class="flex flex-wrap gap-x-3 font-mono text-[10px] text-[#34434d]"><span><span class="text-bm-secondary">CTX</span> {{ tokens(route, 'contextWindow') }}</span><span><span class="text-bm-secondary">OUT</span> {{ tokens(route, 'maxOutputTokens') }}</span></div>
              <div class="mt-2.5 flex flex-wrap gap-1 text-[10px]">
                <span class="border border-bm-line bg-bm-raised px-1.5 py-0.5 text-bm-secondary" :title="`工具：${summary(route, 'tools')}`">工具 · {{ summary(route, 'tools') }}</span>
                <span class="border border-bm-line bg-bm-raised px-1.5 py-0.5 text-bm-secondary" :title="`视觉：${summary(route, 'inputModalities')}`">视觉 · {{ summary(route, 'inputModalities') }}</span>
                <span class="border border-bm-line bg-bm-raised px-1.5 py-0.5 text-bm-secondary" :title="`思考：${summary(route, 'reasoning')}`">思考 · {{ summary(route, 'reasoning') }}</span>
              </div>
            </td>
            <td class="px-3 py-6">
              <UiSwitch :model-value="route.enabled" :busy="busy[route.id]" :label="`启用路由 ${route.alias}`" :description="busy[route.id] ? '正在保存…' : route.enabled ? '已启用 · 将同步' : '已禁用'" @update:model-value="toggle(route, $event)" />
              <p v-if="provider(route)?.enabled === false" class="mt-2 text-[10px] text-bm-pending">Provider 已禁用，路由自身设置保留</p>
            </td>
            <td class="px-3 py-6 text-right">
              <div class="flex justify-end gap-1">
                <UiButton variant="quiet" size="sm" :disabled="busy[route.id]" :aria-label="`配置 ${route.alias} 的能力`" @click="emit('edit', route)">配置</UiButton>
                <UiButton variant="quiet" size="sm" class="!text-bm-danger" :disabled="busy[route.id]" :aria-label="`删除 ${route.alias}`" @click="emit('remove', route)"><UiIcon name="trash" :size="14" /></UiButton>
              </div>
            </td>
          </tr>
          <tr v-if="errors[route.id]"><td colspan="5" class="border-b border-bm-line bg-bm-danger-soft px-4 py-2 text-[11px] text-bm-danger" role="alert">{{ errors[route.id] }}</td></tr>
        </template>
      </tbody>
    </table>

    <div class="space-y-3 py-3 md:hidden" aria-label="模型路由">
      <article v-for="route in routes" :key="route.id" class="bm-route-record border border-bm-line bg-bm-raised p-4" :aria-label="route.alias">
        <header class="flex items-start gap-2">
          <span class="mt-1.5 h-2 w-2 shrink-0 border" :class="route.enabled ? 'border-bm-accent bg-bm-accent' : 'border-bm-line-strong'" />
          <div class="min-w-0 flex-1"><div class="flex items-center gap-2"><code class="bm-break-anywhere text-[13px] font-semibold">{{ route.alias }}</code><UiButton variant="quiet" size="sm" class="!min-h-0 !px-0 !text-[10px] !text-bm-accent" :aria-label="`复制 ${route.alias}`" @click="emit('copy', route.alias)">复制</UiButton></div><p class="mt-1 text-[10px] text-bm-secondary">{{ provider(route)?.name }}</p></div>
        </header>
        <div class="mt-4 flex items-start gap-2 border-y border-bm-line bg-bm-subtle px-3 py-2.5"><UiIcon name="arrow" :size="14" class="mt-0.5 shrink-0 text-bm-secondary" /><div class="min-w-0 flex-1"><span class="block font-mono text-[10px] uppercase tracking-[0.12em] text-bm-secondary">Upstream ID</span><div class="mt-1 flex items-center gap-2"><code class="bm-break-anywhere text-[11px]">{{ route.upstreamModelId }}</code><UiButton variant="quiet" size="sm" class="!min-h-0 !px-0 !text-[10px] !text-bm-accent" :aria-label="`复制上游 ID ${route.upstreamModelId}`" @click="emit('copy', route.upstreamModelId)">复制</UiButton></div></div></div>
        <dl class="mt-4 space-y-3 text-[11px]">
          <div class="grid grid-cols-[72px_1fr] gap-3"><dt class="text-bm-secondary">能力声明</dt><dd class="m-0"><span class="font-mono">CTX {{ tokens(route, 'contextWindow') }} · OUT {{ tokens(route, 'maxOutputTokens') }}</span><p class="mt-1.5 leading-5 text-bm-secondary">工具：{{ summary(route, 'tools') }}<br />视觉：{{ summary(route, 'inputModalities') }}<br />思考：{{ summary(route, 'reasoning') }}</p></dd></div>
          <div class="grid grid-cols-[72px_1fr] items-center gap-3"><dt class="text-bm-secondary">状态</dt><dd class="m-0"><UiSwitch :model-value="route.enabled" :busy="busy[route.id]" :label="`启用路由 ${route.alias}`" @update:model-value="toggle(route, $event)" /><p v-if="provider(route)?.enabled === false" class="mt-1 text-[10px] text-bm-pending">Provider 已禁用，路由自身设置保留。</p></dd></div>
        </dl>
        <p v-if="errors[route.id]" class="mt-3 text-[11px] text-bm-danger" role="alert">{{ errors[route.id] }}</p>
        <footer class="mt-4 flex items-center gap-2 border-t border-bm-line pt-3"><UiButton @click="emit('edit', route)">配置能力</UiButton><UiButton variant="quiet" class="!text-bm-danger" @click="emit('remove', route)">删除</UiButton><span v-if="busy[route.id]" class="ml-auto text-[10px] text-bm-secondary">保存中…</span></footer>
      </article>
    </div>
  </div>
</template>
