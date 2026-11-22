<script setup lang="ts">
import { computed } from 'vue';
import type { AppState } from '../api';
import { configurationStatus } from '../model';
import UiIcon from './UiIcon.vue';

const props = withDefaults(defineProps<{ state: AppState; applyError?: string; syncError?: string; orientation?: 'horizontal' | 'vertical' }>(), { applyError: '', syncError: '', orientation: 'horizontal' });
const status = computed(() => configurationStatus({
  ...props.state,
  gateway: { ...props.state.gateway, configurationError: props.applyError || props.state.gateway.configurationError },
  workbuddy: { ...props.state.workbuddy, lastError: props.syncError || props.state.workbuddy.lastError },
}));
const sections = computed(() => [
  { name: '本机网关', ...status.value.gateway },
  ...(props.state.targets === undefined ? [{ name: 'WorkBuddy', ...status.value.workbuddy }] : props.state.targets.length ? props.state.targets.map(target => ({
    name: target.name, label: target.lastError ? '更新未完成' : target.needsUpdate ? '需要预览更新' : '期望配置无变化',
    detail: target.lastError || (target.receipt ? `上次写入 ${target.receipt.writtenAt}；外部文件未重新检查，客户端刷新未验证。` : target.legacySyncedVersion !== null ? '保留原 WorkBuddy 历史同步记录；需要重新检查目标文件。' : '接入尚未写入工具配置文件。'),
    tone: target.lastError ? 'danger' as const : target.needsUpdate ? 'pending' as const : 'success' as const,
  })) : [{ name: '工具接入', label: '尚无目标', detail: '在工具接入中添加 WorkBuddy 或 CodeBuddy。', tone: 'neutral' as const }]),
]);
const toneClass = { success: 'text-bm-success', pending: 'text-bm-pending', danger: 'text-bm-danger', neutral: 'text-bm-secondary' };
</script>

<template>
  <section class="bm-configuration-flow" :class="orientation === 'vertical' ? 'bg-transparent' : 'border-y border-bm-line bg-bm-surface'" aria-label="配置状态">
    <div class="grid grid-cols-1" :class="orientation === 'horizontal' ? 'sm:grid-cols-2' : ''">
      <div v-for="item in sections" :key="item.name" class="bm-configuration-status min-w-0" :class="orientation === 'horizontal' ? 'px-4 py-4 first:border-b first:border-bm-line sm:px-5 sm:first:border-b-0 sm:first:border-r' : 'px-5 py-5 first:border-b first:border-bm-line'">
        <h3 class="text-ui font-medium text-bm-ink">{{ item.name }}</h3>
        <p class="mt-3 flex items-start gap-2 text-ui font-medium" :class="toneClass[item.tone]">
          <UiIcon :name="item.tone === 'success' ? 'check' : item.tone === 'danger' ? 'x' : item.tone === 'pending' ? 'refresh' : 'stop'" :size="15" class="mt-0.5" />
          <span>{{ item.label }}</span>
        </p>
        <p class="bm-break-anywhere mt-2 text-caption leading-5 text-bm-secondary">{{ item.detail }}</p>
      </div>
    </div>
  </section>
</template>
