<script setup lang="ts">
defineProps<{
  modelValue: string;
  label: string;
  options: readonly { value: string; label: string }[];
}>();
const emit = defineEmits<{ 'update:modelValue': [value: string] }>();
</script>

<template>
  <div class="bm-segmented" role="group" :aria-label="label">
    <button v-for="option in options" :key="option.value" type="button" class="bm-segmented-item" :aria-pressed="modelValue === option.value" @click="emit('update:modelValue', option.value)">
      {{ option.label }}
    </button>
  </div>
</template>
