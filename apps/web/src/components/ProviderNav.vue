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
    <div class="flex items-center justify-between px-5 pb-4 pt-6">
      <h2 class="text-ui font-medium">上游服务</h2>
      <span class="font-mono text-caption text-bm-secondary">{{ providers.length }}</span>
    </div>
    <label class="bm-search-field mx-4 mb-5">
      <span class="bm-visually-hidden">搜索 Provider</span>
      <UiIcon name="search" :size="15" />
      <input v-model="query" type="search" placeholder="搜索名称或 code" />
    </label>
    <div class="min-h-0 flex-1 overflow-y-auto px-3 pb-4">
      <button type="button" class="bm-all-routes mb-2 flex min-h-11 w-full items-center gap-3 rounded-control px-3 py-2 text-left transition-colors" :class="!selected ? 'bg-bm-accent-soft text-bm-accent' : 'hover:bg-bm-hover'" :aria-current="!selected ? 'page' : undefined" :data-selected="String(!selected)" @click="emit('select', '')">
        <UiIcon name="layers" :size="16" />
        <span class="flex-1 text-ui font-medium">所有路由</span>
        <span class="font-mono text-caption">{{ routes.length }}</span>
      </button>
      <p class="px-3 pb-2 pt-5 text-caption text-bm-secondary">Provider</p>
      <div class="space-y-1">
        <button v-for="provider in filtered" :key="provider.id" type="button" class="bm-provider-item flex min-h-16 w-full items-center gap-3 rounded-control px-3 py-3 text-left transition-colors" :class="selected === provider.id ? 'bg-bm-accent-soft text-bm-accent' : 'hover:bg-bm-hover'" :aria-current="selected === provider.id ? 'page' : undefined" :data-selected="String(selected === provider.id)" :title="`${provider.code} · ${provider.name}`" @click="emit('select', provider.id)">
          <span class="flex h-8 w-8 shrink-0 items-center justify-center rounded-control bg-bm-tag font-mono text-caption text-bm-tag-text">{{ provider.code.slice(0, 2) }}</span>
          <span class="min-w-0 flex-1"><strong class="block truncate text-ui font-medium">{{ provider.name }}</strong><code class="mt-0.5 block truncate text-caption text-bm-secondary">{{ provider.code }}</code><span v-if="!provider.enabled" class="mt-1 block text-caption text-bm-pending">已禁用</span></span>
          <span class="font-mono text-caption text-bm-secondary">{{ count(provider.id) }}</span>
        </button>
      </div>
      <div v-if="query && !filtered.length" class="px-3 py-8 text-center text-caption text-bm-secondary">
        <p>没有匹配的 Provider</p>
        <UiButton variant="quiet" size="sm" class="mt-2" @click="query = ''">清空搜索</UiButton>
      </div>
    </div>
    <div class="border-t border-bm-line p-4">
      <UiButton full class="justify-start" @click="emit('create')"><UiIcon name="plus" :size="15" />添加 Provider</UiButton>
      <div class="mt-4 flex justify-between text-caption text-bm-secondary"><span>仅本机访问</span><span class="font-mono">127.0.0.1</span></div>
    </div>
  </nav>
</template>
