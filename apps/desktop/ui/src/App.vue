<script setup lang="ts">
const projectStage = "Foundation bootstrap";
</script>

<template>
  <main class="shell">
    <section class="intro" aria-labelledby="app-title">
      <div class="eyebrow">BUDDYMUX / V3</div>
      <h1 id="app-title">Local AI Control Plane</h1>
      <p class="description">
        A local-first control plane for AI Sources, Credentials, Models,
        Routing and client integrations.
      </p>
      <div class="stage">
        <span class="stage-indicator" aria-hidden="true"></span>
        <span>{{ projectStage }}</span>
      </div>
      <p class="notice">
        This is the engineering shell. Product features and IPC commands are
        intentionally not exposed until their contracts are implemented.
      </p>
    </section>
    <footer>BuddyMux V3 · 0.1.0</footer>
  </main>
</template>
