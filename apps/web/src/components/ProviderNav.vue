<script setup lang="ts">
import { computed, ref } from 'vue';
import type { ModelRoute, PublicProvider } from '@buddymux/contracts';
import UiButton from './UiButton.vue';
import UiIcon from './UiIcon.vue';

const props = defineProps<{ providers: PublicProvider[]; routes: ModelRoute[]; selected: string }>();
const emit = defineEmits<{ select: [id: string]; create: [] }>();
const query = ref('');
const filtered = computed(() => props.providers
  .filter(provider => `${provider.code} ${provider.name}`.toLocaleLowerCase().includes(query.value.toLocaleLowerCase()))
  .sort((a, b) => a.code.localeCompare(b.code)));
function count(id: string) { return props.routes.filter(route => route.providerId === id).length; }
</script>

<template>
  <nav class="bm-provider-navigation flex h-full min-h-0 flex-col bg-bm-canvas text-bm-ink" aria-label="Provider 导航">
    <div class="flex items-center justify-between px-5 pb-3 pt-6">
      <h2 class="font-mono text-[9px] font-bold uppercase tracking-[0.16em] text-bm-secondary">Provider index</h2>
      <span class="min-w-6 border border-bm-line px-1.5 py-0.5 text-center font-mono text-[10px] text-bm-secondary">{{ providers.length }}</span>
    </div>
    <label class="bm-visually-hidden" for="provider-search">搜索 Provider</label>
    <div class="mx-4 mb-4 flex h-9 items-center gap-2 border border-bm-line-strong bg-bm-raised px-2.5 text-bm-secondary">
      <UiIcon name="search" :size="14" />
      <input id="provider-search" v-model="query" type="search" class="w-full bg-transparent text-[11px] text-bm-ink outline-none placeholder:text-bm-secondary" placeholder="搜索名称或 code" />
    </div>
    <div class="min-h-0 flex-1 overflow-y-auto px-3 pb-4">
      <button class="bm-all-routes mb-2 flex min-h-[58px] w-full items-center gap-3 border-l-[3px] px-3 py-2 text-left transition-colors" :class="!selected ? 'border-bm-accent bg-bm-accent-soft text-bm-ink' : 'border-transparent hover:bg-[#dfe5e9]'" :aria-current="!selected ? 'page' : undefined" :data-selected="String(!selected)" @click="emit('select', '')">
        <span class="h-2 w-2 border" :class="!selected ? 'border-bm-accent bg-bm-accent' : 'border-bm-secondary'" />
        <span class="flex-1 text-[13px] font-semibold">所有路由</span>
        <span class="font-mono text-[11px] text-bm-secondary">{{ routes.length }}</span>
      </button>
      <p class="px-3 pb-2 pt-4 font-mono text-[9px] uppercase tracking-[0.14em] text-bm-secondary">Upstream connections</p>
      <div class="space-y-1">
        <button v-for="provider in filtered" :key="provider.id" class="bm-provider-item flex min-h-[64px] w-full items-center gap-3 border-l-[3px] px-3 py-2 text-left transition-colors" :class="selected === provider.id ? 'border-bm-accent bg-bm-accent-soft' : 'border-transparent hover:bg-[#dfe5e9]'" :aria-current="selected === provider.id ? 'page' : undefined" :data-selected="String(selected === provider.id)" :title="`${provider.code} · ${provider.name}`" @click="emit('select', provider.id)">
          <span class="flex h-7 w-7 shrink-0 items-center justify-center border border-bm-line-strong bg-bm-raised font-mono text-[10px] font-bold text-bm-ink">{{ provider.code.slice(0, 2) }}</span>
          <span class="min-w-0 flex-1"><strong class="block truncate text-[13px] font-semibold text-bm-ink">{{ provider.name }}</strong><code class="mt-0.5 block truncate text-[11px] text-bm-secondary">{{ provider.code }}</code><span v-if="!provider.enabled" class="mt-1 block text-[9px] font-semibold text-bm-pending">Provider 已禁用</span></span>
          <span class="font-mono text-[11px] text-bm-secondary">{{ count(provider.id) }}</span>
        </button>
      </div>
      <div v-if="query && !filtered.length" class="px-3 py-8 text-center text-[12px] text-bm-secondary">
        <p>没有匹配的 Provider</p>
        <UiButton variant="quiet" size="sm" class="mt-2" @click="query = ''">清空搜索</UiButton>
      </div>
    </div>
    <div class="border-t border-bm-line p-4">
      <UiButton class="w-full justify-start border-dashed" @click="emit('create')"><UiIcon name="plus" :size="14" />添加 Provider</UiButton>
      <div class="mt-3 flex justify-between font-mono text-[8px] uppercase tracking-[0.12em] text-bm-secondary"><span>Loopback only</span><span>127.0.0.1</span></div>
    </div>
  </nav>
</template>
