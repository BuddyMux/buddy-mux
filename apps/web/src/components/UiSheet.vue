<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, watch } from 'vue';

const props = withDefaults(defineProps<{
  open: boolean;
  title: string;
  eyebrow?: string;
  width?: string;
  placement?: 'center' | 'right';
  closeOnBackdrop?: boolean;
  showClose?: boolean;
}>(), { width: '640px', placement: 'center', closeOnBackdrop: true, showClose: true });

const emit = defineEmits<{ close: [] }>();
const element = ref<HTMLDialogElement | null>(null);
let previousFocus: HTMLElement | null = null;
let titleSequence = 0;
const titleId = `bm-sheet-title-${++titleSequence}`;

async function sync(open: boolean) {
  await nextTick();
  const dialog = element.value;
  if (!dialog) return;
  if (open && !dialog.open) {
    previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialog.showModal();
    const first = dialog.querySelector<HTMLElement>('[data-autofocus], input:not([type="hidden"]), select, textarea, button:not([data-sheet-close])');
    first?.focus();
  } else if (!open && dialog.open) {
    dialog.close();
  }
}

watch(() => props.open, sync, { immediate: true });

function requestClose() {
  if (props.showClose || props.closeOnBackdrop) emit('close');
}
function onCancel(event: Event) {
  event.preventDefault();
  requestClose();
}
function onClick(event: MouseEvent) {
  if (props.closeOnBackdrop && event.target === element.value) requestClose();
}
function onClose() {
  previousFocus?.focus();
  previousFocus = null;
}
onBeforeUnmount(() => {
  if (element.value?.open) element.value.close();
});
</script>

<template>
  <dialog
    ref="element"
    class="bm-sheet"
    :class="placement === 'right' ? 'bm-sheet--drawer' : 'bm-sheet--dialog'"
    :style="{ '--bm-sheet-width': width }"
    :aria-labelledby="titleId"
    @cancel="onCancel"
    @click="onClick"
    @close="onClose"
  >
    <header class="bm-sheet-header">
      <div class="min-w-0">
        <span v-if="eyebrow" class="bm-section-kicker">{{ eyebrow }}</span>
        <h2 :id="titleId">{{ title }}</h2>
      </div>
      <button v-if="showClose" type="button" class="bm-sheet-close" data-sheet-close aria-label="关闭" @click="requestClose">×</button>
    </header>
    <div class="bm-sheet-body"><slot /></div>
    <footer v-if="$slots.footer" class="bm-sheet-footer"><slot name="footer" /></footer>
  </dialog>
</template>
