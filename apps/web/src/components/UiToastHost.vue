<script setup lang="ts">
import { ToastClose, ToastPortal, ToastProvider, ToastRoot, ToastTitle, ToastViewport } from 'reka-ui';
import { dismissToast, toastState } from '../feedback';
</script>

<template>
  <ToastProvider label="BuddyMux 操作反馈" :duration="4200" :limit="3">
    <ToastRoot
      v-for="item in toastState.items"
      :key="item.id"
      class="bm-toast"
      :class="`bm-toast--${item.tone}`"
      default-open
      @update:open="value => { if (!value) dismissToast(item.id) }"
    >
      <ToastTitle class="flex min-w-0 flex-1 items-start gap-2.5 text-left">
        <span class="bm-toast-mark" aria-hidden="true">{{ item.tone === 'error' ? '!' : item.tone === 'success' ? '✓' : 'i' }}</span>
        <span class="min-w-0 flex-1">{{ item.message }}</span>
      </ToastTitle>
      <ToastClose class="bm-toast-close" aria-label="关闭提示">×</ToastClose>
    </ToastRoot>
    <ToastPortal>
      <ToastViewport class="bm-toast-host" />
    </ToastPortal>
  </ToastProvider>
</template>
