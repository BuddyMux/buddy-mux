<script setup lang="ts">
import { DialogClose, DialogContent, DialogDescription, DialogOverlay, DialogPortal, DialogRoot, DialogTitle } from 'reka-ui';

withDefaults(defineProps<{
  open: boolean;
  title: string;
  eyebrow?: string;
  width?: string;
  placement?: 'center' | 'right';
  closeOnBackdrop?: boolean;
  showClose?: boolean;
}>(), { width: '640px', placement: 'center', closeOnBackdrop: true, showClose: true });

const emit = defineEmits<{ close: [] }>();

function onOpenChange(value: boolean) {
  if (!value) emit('close');
}
</script>

<template>
  <DialogRoot :open="open" @update:open="onOpenChange">
    <DialogPortal>
      <DialogOverlay class="bm-sheet-overlay" />
      <DialogContent
        class="bm-sheet"
        :class="placement === 'right' ? 'bm-sheet--drawer' : 'bm-sheet--dialog'"
        :style="{ '--bm-sheet-width': width }"
        @interact-outside="event => { if (!closeOnBackdrop) event.preventDefault() }"
        @escape-key-down="event => { if (!showClose) event.preventDefault() }"
      >
        <header class="bm-sheet-header">
          <div class="min-w-0">
            <span v-if="eyebrow" class="bm-section-kicker">{{ eyebrow }}</span>
            <DialogTitle class="mt-1 block text-[17px] font-semibold leading-tight tracking-[-0.02em]">{{ title }}</DialogTitle>
            <DialogDescription class="bm-visually-hidden">BuddyMux 配置浮层，可从此区域完成当前配置或取消。</DialogDescription>
          </div>
          <DialogClose v-if="showClose" as-child>
            <button type="button" class="bm-sheet-close" aria-label="关闭">×</button>
          </DialogClose>
        </header>
        <div class="bm-sheet-body"><slot /></div>
        <footer v-if="$slots.footer" class="bm-sheet-footer"><slot name="footer" /></footer>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>
