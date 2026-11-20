import { reactive } from 'vue';

export type ToastTone = 'success' | 'error' | 'info';

export interface ToastItem {
  id: number;
  message: string;
  tone: ToastTone;
}

export const toastState = reactive<{ items: ToastItem[] }>({ items: [] });
let toastSequence = 0;

export function dismissToast(id: number): void {
  const index = toastState.items.findIndex(item => item.id === id);
  if (index >= 0) toastState.items.splice(index, 1);
}

export function notify(message: string, tone: ToastTone = 'success', duration = 4200): number {
  const id = ++toastSequence;
  toastState.items.push({ id, message, tone });
  if (duration > 0) window.setTimeout(() => dismissToast(id), duration);
  return id;
}

export interface ConfirmOptions {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'default' | 'danger';
}

interface ConfirmState extends ConfirmOptions {
  open: boolean;
}

export const confirmState = reactive<ConfirmState>({
  open: false,
  title: '',
  message: '',
  confirmLabel: '确认',
  cancelLabel: '取消',
  tone: 'default',
});

let confirmResolver: ((value: boolean) => void) | null = null;

export function confirm(options: ConfirmOptions): Promise<boolean> {
  confirmResolver?.(false);
  Object.assign(confirmState, {
    open: true,
    title: options.title,
    message: options.message,
    confirmLabel: options.confirmLabel ?? '确认',
    cancelLabel: options.cancelLabel ?? '取消',
    tone: options.tone ?? 'default',
  });
  return new Promise<boolean>(resolve => {
    confirmResolver = resolve;
  });
}

export function resolveConfirm(value: boolean): void {
  confirmState.open = false;
  const resolver = confirmResolver;
  confirmResolver = null;
  resolver?.(value);
}
