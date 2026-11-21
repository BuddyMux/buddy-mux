import { computed, readonly, ref } from 'vue';

export type AppearancePreference = 'light' | 'dark' | 'system';
const storageKey = 'buddymux.appearance'; // Keep the pre-paint bootstrap in index.html in sync.
const preference = ref<AppearancePreference>('system');
const systemDark = ref(false);
const saveError = ref('');
let initialized = false;
let disposeListeners: (() => void) | undefined;

export const appearancePreference = readonly(preference);
export const resolvedAppearance = computed(() => preference.value === 'system'
  ? (systemDark.value ? 'dark' : 'light') : preference.value);
export const appearanceSaveError = readonly(saveError);

function normalizePreference(value: string | null): AppearancePreference {
  return value === 'light' || value === 'dark' ? value : 'system';
}

function applyAppearance() {
  const root = document.documentElement;
  root.dataset.bmTheme = resolvedAppearance.value;
  const canvas = getComputedStyle(root).getPropertyValue('--bm-canvas').trim();
  if (canvas) document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')?.setAttribute('content', canvas);
}

export function setAppearancePreference(value: string) {
  if (value !== 'light' && value !== 'dark' && value !== 'system') return;
  preference.value = value;
  applyAppearance();
  try {
    window.localStorage.setItem(storageKey, value);
    saveError.value = '';
  } catch {
    saveError.value = '当前外观已切换，但浏览器未允许保存偏好；刷新后可能恢复跟随系统。';
  }
}

export function initializeAppearance() {
  if (initialized) return;
  initialized = true;
  try { preference.value = normalizePreference(window.localStorage.getItem(storageKey)); }
  catch { preference.value = 'system'; }

  let media: MediaQueryList | undefined;
  try { media = window.matchMedia('(prefers-color-scheme: dark)'); }
  catch { /* Unavailable system preference falls back to light. */ }
  systemDark.value = media?.matches ?? false;
  applyAppearance();

  const onSystemChange = (event: MediaQueryListEvent) => {
    systemDark.value = event.matches;
    if (preference.value === 'system') applyAppearance();
  };
  const onStorageChange = (event: StorageEvent) => {
    if (event.key !== storageKey && event.key !== null) return;
    try { if (event.storageArea !== window.localStorage) return; }
    catch { return; }
    preference.value = normalizePreference(event.newValue);
    saveError.value = '';
    applyAppearance();
  };
  media?.addEventListener('change', onSystemChange);
  window.addEventListener('storage', onStorageChange);
  disposeListeners = () => {
    media?.removeEventListener('change', onSystemChange);
    window.removeEventListener('storage', onStorageChange);
    initialized = false;
  };
}

if (import.meta.hot) import.meta.hot.dispose(() => disposeListeners?.());
