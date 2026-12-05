<script setup lang="ts">
import UiButton from './UiButton.vue';
import UiSheet from './UiSheet.vue';
import { confirmState, resolveConfirm } from '../feedback';
</script>

<template>
  <UiSheet
    :open="confirmState.open"
    :title="confirmState.title"
    width="480px"
    layer="confirm"
    :close-on-backdrop="false"
    @close="resolveConfirm(false)"
  >
    <p class="bm-confirm-message">{{ confirmState.message }}</p>
    <template #footer>
      <UiButton @click="resolveConfirm(false)">{{ confirmState.cancelLabel }}</UiButton>
      <UiButton :variant="confirmState.tone === 'danger' ? 'danger' : 'primary'" @click="resolveConfirm(true)">{{ confirmState.confirmLabel }}</UiButton>
    </template>
  </UiSheet>
</template>
