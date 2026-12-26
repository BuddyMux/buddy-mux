<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from "vue";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { cases, defaultOperationId, type ConsoleContext } from "./ipc-console-cases.ts";
import { executeTests, exportTestResults, initialResult, isDeveloperShortcut, type TestCase } from "./ipc-console-model.ts";

const mac = /Mac/u.test(navigator.platform);
const native = isTauri();
const drawer = ref<HTMLDialogElement>();
const operationId = ref(defaultOperationId);
const results = ref(cases.map(initialResult));
const running = ref(false);
const downloadUrl = ref<string>();
const counts = computed(() => ({
  passed: results.value.filter(({ state }) => state === "Passed").length,
  failed: results.value.filter(({ state }) => state === "Failed").length,
  blocked: results.value.filter(({ state }) => state === "Blocked").length,
}));

function toggleDrawer() {
  const panel = drawer.value;
  if (panel?.open) panel.close();
  else panel?.showModal();
}

function onShortcut(event: KeyboardEvent) {
  if (!isDeveloperShortcut(event, mac)) return;
  event.preventDefault();
  toggleDrawer();
}

function revokeReport() {
  if (downloadUrl.value) URL.revokeObjectURL(downloadUrl.value);
  downloadUrl.value = undefined;
}

onMounted(() => window.addEventListener("keydown", onShortcut));
onUnmounted(() => {
  window.removeEventListener("keydown", onShortcut);
  revokeReport();
});

async function run(tests: readonly TestCase<ConsoleContext>[]) {
  if (running.value) return;
  running.value = true;
  revokeReport();
  try {
    await executeTests(tests, { native, operationId: operationId.value, invoke }, (result) => {
      const index = results.value.findIndex(({ id }) => id === result.id);
      results.value[index] = result;
    });
  } finally {
    running.value = false;
  }
}

function clearResults() {
  results.value = cases.map(initialResult);
  revokeReport();
}

function exportResults(event: MouseEvent) {
  revokeReport();
  downloadUrl.value = URL.createObjectURL(new Blob([exportTestResults(results.value)], { type: "application/json" }));
  (event.currentTarget as HTMLAnchorElement).href = downloadUrl.value;
}

function payload(value: unknown): string {
  return value === undefined ? "—" : JSON.stringify(value, null, 2) ?? "—";
}
</script>

<template>
  <button class="developer-launch" data-dev-ipc-launch type="button" aria-haspopup="dialog" @click="toggleDrawer">
    Developer Tools <kbd>{{ mac ? '⌘ ⇧ D' : 'Ctrl ⇧ D' }}</kbd>
  </button>
  <dialog ref="drawer" class="developer-drawer" data-dev-ipc-drawer aria-labelledby="ipc-console-title" @click.self="drawer?.close()">
    <section class="drawer-body">
      <header class="drawer-header">
        <div>
          <p class="eyebrow">DEVELOPMENT DIAGNOSTICS</p>
          <h2 id="ipc-console-title">Developer IPC Console</h2>
          <p>{{ native ? 'Native Tauri WebView connected' : 'Browser preview — native cases are blocked' }}</p>
        </div>
        <button type="button" autofocus @click="drawer?.close()">Close</button>
      </header>
      <section class="toolbar" aria-label="Operation test controls">
        <label>Test Operation ID <input v-model="operationId" :disabled="running" autocomplete="off" spellcheck="false" /></label>
        <p>Run all includes cancellation. Use a disposable Operation. Raw cases send fixed payloads to the existing commands.</p>
        <div class="actions">
          <button data-dev-ipc-run-all type="button" :disabled="running" @click="run(cases)">Run all</button>
          <button data-dev-ipc-clear type="button" :disabled="running" @click="clearResults">Clear results</button>
          <a v-if="!running" data-dev-ipc-export href="#" download="buddymux-ipc-console-results.json" @click="exportResults">Export JSON</a>
        </div>
        <p aria-live="polite">{{ counts.passed }} Passed · {{ counts.failed }} Failed · {{ counts.blocked }} Blocked</p>
      </section>
      <article v-for="(result, index) in results" :key="result.id" class="test" :data-dev-ipc-case="result.id" :data-state="result.state">
        <header class="test-header">
          <div><small>{{ result.layer }}</small><h3>{{ result.name }}</h3></div>
          <strong class="state">{{ result.state }}</strong>
        </header>
        <p>{{ result.purpose }}</p>
        <p><strong>Expected:</strong> {{ result.expected }}</p>
        <p><strong>Actual:</strong> {{ result.actual }}</p>
        <div class="test-header">
          <small>{{ result.invocation ?? 'Not invoked' }} · {{ result.durationMs === null ? '—' : `${result.durationMs} ms` }}</small>
          <button data-dev-ipc-run type="button" :disabled="running" @click="run([cases[index]!])">Run test</button>
        </div>
        <details v-if="result.request !== undefined || result.response !== undefined || result.error !== undefined">
          <summary>Request, response and error fields</summary>
          <pre v-if="result.request !== undefined">Request: {{ payload(result.request) }}</pre>
          <pre v-if="result.response !== undefined">Response: {{ payload(result.response) }}</pre>
          <pre v-if="result.error !== undefined">Error: {{ payload(result.error) }}</pre>
        </details>
      </article>
      <p class="privacy-note">JSON reports omit payloads and raw errors. The console adds no IPC permissions.</p>
    </section>
  </dialog>
</template>

<style scoped>
.developer-launch { position: fixed; z-index: 5; bottom: 24px; right: 28px; }
.developer-launch kbd { margin-inline-start: 8px; color: #a8bbd1; }
.developer-drawer {
  position: fixed; inset: 0; margin: 0; padding: 0; width: 100%; height: 100%; max-width: none;
  max-height: none; border: 0; background: transparent; color: #e7edf5;
}
.developer-drawer::backdrop { background: #060a11a6; }
.drawer-body {
  margin-left: auto; width: min(660px, 100%); height: 100%; overflow: auto; padding: 24px;
  background: #151d29; border-left: 1px solid #344255; box-shadow: -20px 0 72px #0006;
}
.drawer-header, .test-header, .actions { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.drawer-header { align-items: start; }
.eyebrow, small { color: #a8bbd1; }
h2 { margin: 4px 0; font-size: 26px; }
h3 { margin: 4px 0; font-size: 16px; }
p { margin: 8px 0; color: #bdc9d8; line-height: 1.45; font-size: 13px; }
.toolbar, .test { margin-top: 14px; padding: 14px; background: #101721; border: 1px solid #344255; border-radius: 10px; }
.actions { justify-content: start; flex-wrap: wrap; }
label { display: grid; gap: 6px; font-size: 13px; }
input, button, a { border: 1px solid #465972; border-radius: 6px; background: #1d2a3b; color: inherit; padding: 7px 10px; }
button, a { cursor: pointer; font-size: 13px; text-decoration: none; }
button:disabled { opacity: 0.55; cursor: default; }
button:focus-visible, a:focus-visible, input:focus-visible { outline: 2px solid #91c5ff; outline-offset: 2px; }
.state { border-radius: 20px; padding: 4px 8px; white-space: nowrap; background: #26364c; font-size: 12px; }
[data-state="Passed"] .state { color: #a4e2bf; background: #1b3b30; }
[data-state="Failed"] .state { color: #ffc2ca; background: #482a38; }
[data-state="Blocked"] .state { color: #ffdb99; background: #44351f; }
summary { margin-top: 10px; color: #a8c9ef; cursor: pointer; font-size: 13px; }
pre { white-space: pre-wrap; overflow-wrap: anywhere; background: #0e141d; border-radius: 6px; padding: 10px; }
.privacy-note { margin-top: 20px; }
</style>
