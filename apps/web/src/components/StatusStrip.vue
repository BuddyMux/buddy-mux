<script setup lang="ts">
import { computed } from 'vue';
import type { AppState } from '../api';
import { versionState } from '../model';
import UiIcon from './UiIcon.vue';

const props = withDefaults(defineProps<{ state: AppState; applyError: string; syncError: string; orientation?: 'horizontal' | 'vertical' }>(), { orientation: 'horizontal' });
const versions = computed(() => versionState(props.state.versions));
</script>

<template>
  <section class="bm-configuration-flow" :class="orientation === 'vertical' ? 'bg-transparent' : 'border-y border-bm-line bg-bm-surface'" aria-label="配置三态版本">
    <div class="grid grid-cols-1" :class="orientation === 'horizontal' ? 'sm:grid-cols-3' : ''">
      <details class="bm-version-node group border-b border-bm-line" :class="orientation === 'horizontal' ? 'sm:border-b-0 sm:border-r' : ''">
        <summary class="cursor-pointer list-none hover:bg-bm-hover" :class="orientation === 'horizontal' ? 'grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 px-4 py-3 sm:block sm:px-5 sm:py-4' : 'px-5 py-5'">
          <span class="flex items-center justify-between gap-3"><span class="text-ui font-medium">已保存</span><UiIcon name="chevron" :size="13" class="text-bm-secondary transition-transform group-open:rotate-180" /></span>
          <span class="flex items-baseline gap-2" :class="orientation === 'horizontal' ? 'sm:mt-3' : 'mt-3'"><strong class="font-mono text-[18px] font-medium leading-none text-bm-ink">v{{ state.versions.saved }}</strong><span class="text-caption text-bm-secondary">已保存版本</span></span>
          <span class="col-span-2 mt-2 block text-caption leading-5 text-bm-secondary">{{ versions.aligned ? '三个配置版本已对齐' : '最新定义；尚未自动应用或同步' }}</span>
        </summary>
        <div class="border-t border-bm-line px-5 pb-4 pt-3 text-caption leading-6 text-bm-secondary">
          <p>最后确认保存版本：<code>v{{ state.versions.saved }}</code></p>
          <p>保存不会自动应用到网关，也不会自动写入 WorkBuddy。</p>
          <p v-if="state.lastError" class="bm-break-anywhere text-bm-danger">{{ state.lastError }}</p>
        </div>
      </details>

      <details class="bm-version-node group border-b border-bm-line" :class="orientation === 'horizontal' ? 'sm:border-b-0 sm:border-r' : ''">
        <summary class="cursor-pointer list-none hover:bg-bm-hover" :class="orientation === 'horizontal' ? 'grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 px-4 py-3 sm:block sm:px-5 sm:py-4' : 'px-5 py-5'">
          <span class="flex items-center justify-between gap-3"><span class="text-ui font-medium">网关应用</span><UiIcon name="chevron" :size="13" class="text-bm-secondary transition-transform group-open:rotate-180" /></span>
          <span class="flex items-baseline gap-2" :class="orientation === 'horizontal' ? 'sm:mt-3' : 'mt-3'"><strong class="font-mono text-[18px] font-medium leading-none text-bm-ink">{{ state.versions.applied === null ? '—' : `v${state.versions.applied}` }}</strong><span class="text-caption text-bm-secondary">运行快照</span></span>
          <span class="col-span-2 mt-2 block text-caption leading-5" :class="versions.applied === 'same' ? 'text-bm-success' : 'text-bm-pending'">{{ versions.applied === 'same' ? '与已保存版本一致' : versions.applied === 'never' ? '尚无应用回执' : '与已保存版本不同，待应用' }}</span>
        </summary>
        <div class="border-t border-bm-line px-5 pb-4 pt-3 text-caption leading-6 text-bm-secondary">
          <p>最后确认应用版本：<code>{{ state.versions.applied === null ? '无' : `v${state.versions.applied}` }}</code></p>
          <p>网关进程状态与应用版本分开记录。{{ state.gateway.state === 'running' ? `当前运行快照：${state.gateway.version === null ? '待确认' : `v${state.gateway.version}`}。` : '网关当前不在运行中。' }}</p>
          <p v-if="applyError || state.gateway.error" class="bm-break-anywhere text-bm-danger">{{ applyError || state.gateway.error }}</p>
        </div>
      </details>

      <details class="bm-version-node group border-b border-bm-line">
        <summary class="cursor-pointer list-none hover:bg-bm-hover" :class="orientation === 'horizontal' ? 'grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 px-4 py-3 sm:block sm:px-5 sm:py-4' : 'px-5 py-5'">
          <span class="flex items-center justify-between gap-3"><span class="text-ui font-medium">WorkBuddy 文件</span><UiIcon name="chevron" :size="13" class="text-bm-secondary transition-transform group-open:rotate-180" /></span>
          <span class="flex items-baseline gap-2" :class="orientation === 'horizontal' ? 'sm:mt-3' : 'mt-3'"><strong class="font-mono text-[18px] font-medium leading-none text-bm-ink">{{ state.versions.synced === null ? '—' : `v${state.versions.synced}` }}</strong><span class="text-caption text-bm-secondary">文件回执</span></span>
          <span class="col-span-2 mt-2 block text-caption leading-5" :class="versions.synced === 'same' ? 'text-bm-success' : 'text-bm-pending'">{{ versions.synced === 'same' ? '与已保存版本一致；客户端刷新未确认' : versions.synced === 'never' ? '尚无成功同步回执' : '与已保存版本不同，待同步' }}</span>
        </summary>
        <div class="border-t border-bm-line px-5 pb-4 pt-3 text-caption leading-6 text-bm-secondary">
          <p>最后确认同步版本：<code>{{ state.versions.synced === null ? '无' : `v${state.versions.synced}` }}</code></p>
          <p>客户端是否刷新尚未确认。这里只记录配置文件回执，不推断逐路由文件状态。</p>
          <p v-if="state.mode === 'demo'" class="text-bm-pending">演示回执仅对应临时配置，不是你的 WorkBuddy 配置。</p>
          <p v-if="syncError || state.workbuddy.lastError" class="bm-break-anywhere text-bm-danger">{{ syncError || state.workbuddy.lastError }}</p>
        </div>
      </details>
    </div>
  </section>
</template>
