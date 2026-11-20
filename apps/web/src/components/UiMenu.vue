<script setup lang="ts">
import { ref } from 'vue';

const details = ref<HTMLDetailsElement | null>(null);

function onClick(event: MouseEvent) {
  const target = event.target as HTMLElement | null;
  if (target?.closest('button, a')) details.value!.open = false;
}
</script>

<template>
  <details ref="details" class="bm-menu">
    <summary class="bm-menu-trigger"><slot name="trigger" /></summary>
    <div class="bm-menu-panel" @click="onClick"><slot /></div>
  </details>
</template>
