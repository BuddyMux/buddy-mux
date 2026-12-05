<script setup lang="ts">
import { DialogClose, DialogContent, DialogDescription, DialogOverlay, DialogPortal, DialogRoot, DialogTitle } from 'reka-ui';
import UiIcon from './UiIcon.vue';

withDefaults(defineProps<{
  open: boolean;
  title: string;
  width?: string;
  placement?: 'center' | 'right';
  closeOnBackdrop?: boolean;
  showClose?: boolean;
  layer?: 'default' | 'confirm';
}>(), { width: '640px', placement: 'center', closeOnBackdrop: true, showClose: true, layer: 'default' });

const emit = defineEmits<{ close: [] }>();

function onOpenChange(value: boolean) {
  if (!value) emit('close');
}
</script>

<template>
  <DialogRoot :open="open" @update:open="onOpenChange">
    <DialogPortal>
      <DialogOverlay class="bm-sheet-overlay" :class="layer === 'confirm' ? 'bm-sheet-overlay--confirm' : undefined" />
      <DialogContent
        class="bm-sheet"
        :class="[placement === 'right' ? 'bm-sheet--drawer' : 'bm-sheet--dialog', layer === 'confirm' ? 'bm-sheet--confirm' : undefined]"
        :style="{ '--bm-sheet-width': width }"
        @interact-outside="event => { if (!closeOnBackdrop) event.preventDefault() }"
        @escape-key-down="event => { if (!showClose) event.preventDefault() }"
      >
        <header class="bm-sheet-header">
          <div class="min-w-0">
            <DialogTitle class="block text-[17px] font-semibold leading-snug">{{ title }}</DialogTitle>
            <DialogDescription class="bm-visually-hidden">BuddyMux 配置浮层，可从此区域完成当前配置或取消。</DialogDescription>
          </div>
          <DialogClose v-if="showClose" as-child>
            <button type="button" class="bm-sheet-close" aria-label="关闭"><UiIcon name="x" :size="18" /></button>
          </DialogClose>
        </header>
        <div class="bm-sheet-body"><slot /></div>
        <footer v-if="$slots.footer" class="bm-sheet-footer"><slot name="footer" /></footer>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>
