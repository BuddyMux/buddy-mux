<script setup lang="ts">
import { SwitchRoot, SwitchThumb } from 'reka-ui';

withDefaults(defineProps<{
  modelValue: boolean;
  disabled?: boolean;
  busy?: boolean;
  label: string;
  description?: string;
}>(), { disabled: false, busy: false });

const emit = defineEmits<{ 'update:modelValue': [value: boolean] }>();
</script>

<template>
  <div class="bm-switch" :class="{ 'is-disabled': disabled || busy, 'is-on': modelValue }">
    <SwitchRoot
      class="bm-switch-root"
      :model-value="modelValue"
      :disabled="disabled || busy"
      :aria-label="label"
      @update:model-value="emit('update:modelValue', !!$event)"
    >
      <SwitchThumb class="bm-switch-thumb" />
    </SwitchRoot>
    <span v-if="description" class="bm-switch-label">{{ description }}</span>
  </div>
</template>
