import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { exportTestResults, executeTests, initialResult, isDeveloperShortcut } from "./ipc-console-model.ts";
import { cases, defaultOperationId } from "./ipc-console-cases.ts";

const noTransport = async () => assert.fail("Unexpected IPC call");
const context = { native: false, operationId: defaultOperationId, invoke: noTransport };
const key = { key: "D", shiftKey: true, metaKey: false, ctrlKey: false, altKey: false, repeat: false, isComposing: false };

test("the shortcut toggles only with the platform modifier and ignores repeats", () => {
  for (const mac of [true, false]) {
    const shortcut = { ...key, metaKey: mac, ctrlKey: !mac };
    let open = false;
    for (let i = 0; i < 2; i++) {
      if (isDeveloperShortcut(shortcut, mac)) open = !open;
      assert.equal(open, i === 0);
    }
    for (const change of [{ shiftKey: false }, { altKey: true }, { repeat: true }, { isComposing: true }, { key: "x" }, { metaKey: !mac, ctrlKey: mac }]) {
      assert.equal(isDeveloperShortcut({ ...shortcut, ...change }, mac), false);
    }
  }
});

test("tests go from Not Run to Running and a settled state; browser preview never counts native cases as passed", async () => {
  assert.ok(cases.every((entry) => initialResult(entry).state === "Not Run"));
  const updates = [];
  await executeTests(cases, context, (result) => updates.push(result));
  for (let i = 0; i < updates.length; i += 2) {
    const [started, finished] = updates.slice(i, i + 2);
    assert.equal(started.state, "Running");
    assert.equal(started.id, finished.id);
    assert.equal(finished.state, finished.layer === "Isolated TypeScript" ? "Passed" : "Blocked", finished.id);
    assert.ok(finished.durationMs >= 0);
  }
});

test("raw probes use each command directly and require the exact Rust rejection", async () => {
  const entry = cases.find(({ id }) => id === "raw-binary");
  const calls = [];
  const invoke = async (command, args) => {
    calls.push([command, args]);
    throw "Operation 请求格式无效。";
  };
  assert.equal((await entry.execute({ ...context, native: true, invoke })).state, "Passed");
  assert.deepEqual(calls, [["operations.get", new Uint8Array([42])], ["operations.cancel", new Uint8Array([42])]]);
  assert.equal((await entry.execute({ ...context, native: true, invoke: async () => { throw new Error("Transport disconnected"); } })).state, "Failed");
});

test("a valid not-found envelope never counts as successful cancellation or a found Operation", async () => {
  const calls = [];
  const invoke = async (command) => { calls.push(command); return { ok: true, data: null }; };
  for (const id of ["get", "cancel"]) {
    const entry = cases.find((item) => item.id === id);
    assert.equal((await entry.execute({ ...context, native: true, invoke })).state, "Blocked");
  }
  assert.deepEqual(calls, ["operations.get", "operations.get"]);
});

test("report export never includes identifiers, payloads, or raw errors", async () => {
  const rows = [];
  const entry = { ...cases[0], execute: () => ({ state: "Failed", actual: "Fixture failed", invocation: "Rejected", error: "secret", request: { token: "secret" }, response: "secret" }) };
  await executeTests([entry], context, (result) => rows.push(result));
  const report = exportTestResults(rows.slice(-1));
  assert.doesNotMatch(report, /secret|token/u);
  const exported = JSON.parse(report);
  assert.equal(exported.version, 1);
  assert.equal(exported.results[0].state, "Failed");
  assert.equal(exported.results[0].invocation, "Rejected");
});

test("production Vite output excludes the entire developer module graph and entry", () => {
  const desktop = fileURLToPath(new URL("../../../", import.meta.url));
  const child = spawnSync(process.execPath, ["--input-type=module", "-e", `
    import { build } from 'vite';
    import assert from 'node:assert/strict';
    const result = await build({ logLevel: 'silent', build: { write: false, sourcemap: true } });
    const output = [result].flat().flatMap((bundle) => bundle.output);
    assert.ok(output.some((item) => item.type === 'chunk' && item.isEntry));
    for (const item of output) {
      assert.doesNotMatch(item.type === 'chunk' ? item.code : String(item.source), /Developer Tools|Developer IPC Console|data-dev-ipc|buddymux-ipc-console-results/u);
      if (item.type === 'chunk') assert.ok(Object.keys(item.modules).every((file) => !file.includes('/devtools/')));
    }
  `], { cwd: desktop, encoding: "utf8", env: { ...process.env, NODE_ENV: "production" } });
  assert.equal(child.status, 0, child.error?.message ?? child.stderr);
});
