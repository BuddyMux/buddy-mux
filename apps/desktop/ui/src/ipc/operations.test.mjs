import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";
import { createOperationsAdapter } from "./operations.ts";

function createMockInvoke(handler) {
  const calls = [];
  const invokeCommand = (command, args) => {
    calls.push({ command, args });
    return handler(command, args);
  };
  return { calls, invokeCommand };
}

test("get forwards exact command and operationId while retaining an existing response", async () => {
  const expected = {
    ok: true,
    data: { id: "op-1", status: "running", revision: 2, sequence: 1 },
  };
  const { calls, invokeCommand } = createMockInvoke(async () => expected);
  const adapter = createOperationsAdapter(invokeCommand);

  assert.deepEqual(await adapter.getOperation("op-1"), expected);
  assert.deepEqual(calls, [{ command: "operations.get", args: { operationId: "op-1" } }]);
});

test("get keeps an unknown Operation as successful null data", async () => {
  const expected = { ok: true, data: null };
  const { invokeCommand } = createMockInvoke(async () => expected);
  const adapter = createOperationsAdapter(invokeCommand);

  assert.deepEqual(await adapter.getOperation("missing"), expected);
});

for (const disposition of [
  "cancelled_immediately",
  "cancellation_requested",
  "already_cancelling",
  "already_terminal",
]) {
  test(`cancel preserves ${disposition} without interpreting it`, async () => {
    const expected = { ok: true, data: { operationId: "op-1", disposition } };
    const { calls, invokeCommand } = createMockInvoke(async () => expected);
    const adapter = createOperationsAdapter(invokeCommand);

    assert.deepEqual(await adapter.cancelOperation("op-1"), expected);
    assert.deepEqual(calls, [{ command: "operations.cancel", args: { operationId: "op-1" } }]);
  });
}

test("business AppError envelope is preserved intact", async () => {
  const expected = {
    ok: false,
    error: {
      code: "REVISION_CONFLICT",
      message: "Operation 已发生变化，请重新读取后再试。",
      retryable: true,
      subject: { type: "Operation", id: "op-1" },
      details: { kind: "revision_conflict", currentRevision: 7 },
    },
  };
  const { invokeCommand } = createMockInvoke(async () => expected);
  const adapter = createOperationsAdapter(invokeCommand);

  assert.deepEqual(await adapter.cancelOperation("op-1"), expected);
});

test("invoke rejection remains a rejected promise and is not converted to AppError", async () => {
  const rejection = new Error("IPC transport unavailable");
  const { invokeCommand } = createMockInvoke(async () => Promise.reject(rejection));
  const adapter = createOperationsAdapter(invokeCommand);

  await assert.rejects(adapter.getOperation("op-1"), (error) => error === rejection);
});

test("TypeScript operation DTO definitions match the versioned JSON contracts", async () => {
  const directory = new URL("../../../../../contracts/v1/", import.meta.url);
  const common = JSON.parse(await readFile(new URL("common.schema.json", directory), "utf8"));
  const operationsContract = JSON.parse(
    await readFile(new URL("operations.schema.json", directory), "utf8"),
  );
  const queries = JSON.parse(await readFile(new URL("queries.schema.json", directory), "utf8"));
  const source = await readFile(new URL("types.ts", import.meta.url), "utf8");
  const transpiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText;

  assert.match(source, /export type OperationStatus\s*=/u);
  assert.match(source, /export type CancelDisposition\s*=/u);
  assert.match(source, /export type AppErrorCode\s*=/u);
  assert.match(source, /details\?: AppErrorDetails/u);
  assert.match(source, /revision: number/u);
  assert.match(source, /sequence: number/u);
  assert.equal(transpiled.length > 0, true);
  assert.deepEqual(
    [...source.matchAll(/\| "([A-Z_]+)"/gu)].map((match) => match[1]),
    common.definitions.AppErrorCode.enum,
  );
  assert.deepEqual(
    [...source.matchAll(/^  \| "([a-z_]+)";?$/gmu)].slice(0, 7).map((match) => match[1]),
    common.definitions.OperationStatus.enum,
  );
  assert.deepEqual(
    [...source.matchAll(/^  \| "([a-z_]+)";?$/gmu)].slice(7, 11).map((match) => match[1]),
    common.definitions.CancelDisposition.enum,
  );
  assert.equal(
    operationsContract.definitions.OperationGetResponse.oneOf.length,
    3,
  );
  assert.equal(
    queries.definitions.OperationView.properties.revision.$ref,
    "common.schema.json#/definitions/Revision",
  );
});

const vectors = JSON.parse(await readFile(
  new URL("../../../../../contracts/toolchain/vectors/runtime.json", import.meta.url), "utf8",
));
for (const [method, command, responseType] of [
  ["getOperation", "operations.get", "OperationGetResponse"],
  ["cancelOperation", "operations.cancel", "OperationCancelResponse"],
]) {
  test(`${command} rejects malformed requests before invoking the transport`, async () => {
    const { calls, invokeCommand } = createMockInvoke(() => assert.fail("unexpected invoke"));
    const adapter = createOperationsAdapter(invokeCommand);
    for (const id of ["", null, 123, undefined]) {
      await assert.rejects(adapter[method](id), { name: "TypeError", message: `Invalid ${command} request` });
    }
    assert.deepEqual(calls, []);
  });

  for (const { name, value, valid, target } of vectors) {
    if (target !== "operations.schema.json#/definitions/" + responseType) continue;
    test(`${command} validates contract vector: ${name}`, async () => {
      const adapter = createOperationsAdapter(async () => value);
      if (valid) assert.equal(await adapter[method]("op-1"), value);
      else await assert.rejects(adapter[method]("op-1"), { message: `Invalid ${command} response` });
    });
  }
  test(`${command} rejects unsafe currentRevision inside AppError`, async () => {
    const adapter = createOperationsAdapter(async () => ({
      ok: false, error: { code: "REVISION_CONFLICT", message: "", retryable: true,
        details: { kind: "revision_conflict", currentRevision: Number.MAX_SAFE_INTEGER + 1 } },
    }));
    await assert.rejects(adapter[method]("op-1"), { message: `Invalid ${command} response` });
  });
}

test("get accepts the safe integer limit and rejects the next revision or sequence", async () => {
  const max = Number.MAX_SAFE_INTEGER;
  for (const [revision, sequence] of [[max, max], [max + 1, max], [max, max + 1]]) {
    const response = { ok: true, data: { id: "op", status: "running", revision, sequence } };
    const result = createOperationsAdapter(async () => response).getOperation("op");
    if (revision === max && sequence === max) assert.equal(await result, response);
    else await assert.rejects(result, { message: "Invalid operations.get response" });
  }
});
