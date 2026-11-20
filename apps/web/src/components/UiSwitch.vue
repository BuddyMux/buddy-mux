<script setup lang="ts">
withDefaults(defineProps<{
  modelValue: boolean;
  disabled?: boolean;
  busy?: boolean;
  label: string;
  description?: string;
}>(), { disabled: false, busy: false });

const emit = defineEmits<{ 'update:modelValue': [value: boolean] }>();

function change(event: Event) {
  const input = event.target as HTMLInputElement;
  emit('update:modelValue', input.checked);
}
</script>

<template>
  <label class="bm-switch" :class="{ 'is-disabled': disabled || busy, 'is-on': modelValue }">
    <input
      type="checkbox"
      class="bm-switch-input"
      :checked="modelValue"
      :disabled="disabled || busy"
      :aria-label="label"
      @change="change"
    />
    <span class="bm-switch-track" aria-hidden="true"><span class="bm-switch-thumb" /></span>
    <span v-if="description" class="bm-switch-label">{{ description }}</span>
  </label>
</template>
