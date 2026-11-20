<script setup lang="ts">
import UiButton from './UiButton.vue';
import UiIcon from './UiIcon.vue';

withDefaults(defineProps<{ value: string; label?: string; disabled?: boolean }>(), { label: '复制', disabled: false });
const emit = defineEmits<{ copy: [value: string] }>();
</script>

<template>
  <UiButton variant="quiet" size="xs" icon :disabled="disabled" :aria-label="`${label} ${value}`" :title="`${label} ${value}`" @click="emit('copy', value)">
    <UiIcon name="copy" :size="14" />
  </UiButton>
</template>
