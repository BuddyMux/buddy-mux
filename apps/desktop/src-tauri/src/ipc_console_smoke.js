void (async () => {
  const report = { ok: false, platform: "macOS WKWebView", checks: [], results: [] };
  const assert = (condition, name) => {
    if (!condition) throw new Error(name);
    report.checks.push(name);
  };
  const select = (selector) => document.querySelector(selector);
  const waitFor = async (predicate) => {
    const deadline = performance.now() + 10_000;
    while (!predicate()) {
      if (performance.now() >= deadline) throw new Error("Timed out waiting for native console controls");
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  };
  try {
    assert(/AppleWebKit/u.test(navigator.userAgent) && typeof window.__TAURI_INTERNALS__?.invoke === "function", "Native WebKit and Tauri bridge present");
    const launch = select("[data-dev-ipc-launch]");
    const drawer = select("[data-dev-ipc-drawer]");
    const shortcut = () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "D", metaKey: true, shiftKey: true, cancelable: true }));
    launch.click();
    assert(drawer.open, "Developer Tools button opens drawer");
    shortcut();
    assert(!drawer.open, "macOS shortcut closes drawer");
    shortcut();
    assert(drawer.open, "macOS shortcut opens drawer");
    const get = select('[data-dev-ipc-case="get"]');
    get.querySelector("[data-dev-ipc-run]").click();
    await waitFor(() => !["Running", "Not Run"].includes(get.dataset.state));
    assert(get.dataset.state === "Passed" && get.textContent.includes('"status": "queued"'), "Individual get returns seeded queued Operation");
    const clear = select("[data-dev-ipc-clear]");
    await waitFor(() => !clear.disabled);
    clear.click();
    await waitFor(() => get.dataset.state === "Not Run");
    assert(get.dataset.state === "Not Run", "Clear resets a completed case");
    const runAll = select("[data-dev-ipc-run-all]");
    runAll.click();
    await waitFor(() => get.dataset.state === "Passed" && !runAll.disabled);
    const download = select("[data-dev-ipc-export]");
    download.addEventListener("click", (event) => event.preventDefault(), { once: true });
    download.click();
    const exported = await (await fetch(download.href)).json();
    report.results = exported.results.map(({ id, layer, state, invocation, actual }) => ({ id, layer, state, invocation, actual }));
    const rows = Object.fromEntries(report.results.map((row) => [row.id, row]));
    assert(rows.cancel?.state === "Passed" && select('[data-dev-ipc-case="cancel"]').textContent.includes('"status": "cancelled"'), "Real cancellation and native read-back pass");
    assert(rows["raw-missing"]?.state === "Passed" && rows["raw-missing"].invocation === "Rejected", "Malformed request reached Rust over Tauri transport");
    assert(rows["error-mapping"]?.state === "Passed", "Native AppError matches adapter output");
    assert(!JSON.stringify(exported).includes("ipc-console-fixture") && exported.results.every((row) => !("request" in row || "response" in row || "error" in row)), "Export excludes payloads and raw errors");
    assert(report.results.length === 15 && report.results.every(({ id, state }) => state === (id.startsWith("native-") ? "Blocked" : "Passed")), "All runnable cases pass; unsupported cases remain blocked");
    report.ok = true;
  } catch (error) {
    report.error = String(error);
  } finally {
    document.documentElement.setAttribute("data-native-ipc-smoke", JSON.stringify(report));
  }
})();
