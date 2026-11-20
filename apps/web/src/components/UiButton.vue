<script setup lang="ts">
import { computed } from 'vue';

const props = withDefaults(defineProps<{
  variant?: 'soft' | 'primary' | 'quiet' | 'link' | 'danger' | 'danger-quiet';
  size?: 'md' | 'sm' | 'xs';
  icon?: boolean;
  type?: 'button' | 'submit';
  disabled?: boolean;
  loading?: boolean;
  full?: boolean;
  ariaLabel?: string;
  title?: string;
}>(), { variant: 'soft', size: 'md', type: 'button' });

const emit = defineEmits<{ click: [event: MouseEvent] }>();

const classes = computed(() => [
  'bm-button',
  `bm-button--${props.variant}`,
  `bm-button--${props.size}`,
  props.icon ? 'bm-button--icon' : '',
  props.full ? 'bm-button--full' : '',
  props.loading ? 'is-loading' : '',
]);

function onClick(event: MouseEvent) {
  if (props.disabled || props.loading) {
    event.preventDefault();
    return;
  }
  emit('click', event);
}
</script>

<template>
  <button
    :type="type"
    :class="classes"
    :disabled="disabled || loading"
    :aria-busy="loading || undefined"
    :aria-label="ariaLabel"
    :title="title"
    @click="onClick"
  >
    <span v-if="loading" class="bm-button-spinner" aria-hidden="true" />
    <slot />
  </button>
</template>
