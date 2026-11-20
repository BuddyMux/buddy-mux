<script setup lang="ts">
import { dismissToast, toastState } from '../feedback';
</script>

<template>
  <div class="bm-toast-host" aria-live="polite" aria-atomic="false">
    <div v-for="item in toastState.items" :key="item.id" class="bm-toast" :class="`bm-toast--${item.tone}`" :role="item.tone === 'error' ? 'alert' : 'status'">
      <span class="bm-toast-mark" aria-hidden="true">{{ item.tone === 'error' ? '!' : item.tone === 'success' ? '✓' : 'i' }}</span>
      <span class="min-w-0 flex-1">{{ item.message }}</span>
      <button type="button" aria-label="关闭提示" @click="dismissToast(item.id)">×</button>
    </div>
  </div>
</template>
