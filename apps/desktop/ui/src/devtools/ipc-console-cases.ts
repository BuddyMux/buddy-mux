import { createOperationsAdapter } from "../ipc/operations.ts";
import { validGetResponse, validCancelResponse } from "../ipc/operation-validators.mjs";
import { hasSafeJsonIntegers } from "../../../../../contracts/toolchain/validators/safe-integers.ts";
import { describeError, type Observation, type TestCase } from "./ipc-console-model.ts";

const fixtureId = "ipc-console-fixture";
const missingId = "ipc-console-missing";
const invalidRequest = "Operation 请求格式无效。";
const invalidId = { code: "OPERATION_ID_INVALID", message: "Operation ID 无效。", retryable: false };

export type OperationCommand = "operations.get" | "operations.cancel";
export type RawPayload = Record<string, unknown> | Uint8Array;
export const defaultOperationId = fixtureId;

export interface ConsoleContext {
  native: boolean;
  operationId: string;
  invoke: (command: OperationCommand, args: RawPayload) => Promise<unknown>;
}

function check(passed: boolean, actual: string, evidence: Omit<Observation, "state" | "actual"> = {}): Observation {
  return { state: passed ? "Passed" : "Failed", actual, ...evidence };
}

function blocked(actual: string): Observation {
  return { state: "Blocked", actual, invocation: "Not invoked" };
}

function adapter(context: ConsoleContext, resolved: (value: unknown) => void = () => {}) {
  return createOperationsAdapter(async <T>(command: string, args: Record<string, unknown>) => {
    if (command !== "operations.get" && command !== "operations.cancel") throw new Error("Unsupported diagnostic command");
    const value = await context.invoke(command, args);
    resolved(value);
    return value as T;
  });
}

function native(test: TestCase<ConsoleContext>): TestCase<ConsoleContext> {
  return {
    ...test,
    async execute(context) {
      if (!context.native) return blocked("Open BuddyMux in a Tauri WebView to run this case.");
      let invocation: Observation["invocation"] = "Not invoked";
      let request: unknown;
      let response: unknown;
      try {
        return await test.execute({ ...context, async invoke(command, args) {
          request = { command, args };
          try {
            response = await context.invoke(command, args);
            invocation = "Resolved";
            return response;
          } catch (error) {
            invocation = "Rejected";
            throw error;
          }
        } });
      } catch (error) {
        return check(false, "Native invocation or adapter validation failed; see local details.",
          { invocation, request, response, error: describeError(error) });
      }
    },
  };
}

function rawCase(id: string, name: string, args: RawPayload): TestCase<ConsoleContext> {
  const request = args instanceof Uint8Array ? { binaryBytes: [...args] } : args;
  return native({
    id, name, layer: "Native raw IPC",
    purpose: "Send the malformed payload to both existing Tauri commands without the TypeScript adapter.",
    expected: "Both commands reject with the Rust invalid-request message.",
    async execute({ invoke }) {
      const outcomes = await Promise.all((["operations.get", "operations.cancel"] as const).map(async (command) => {
        try {
          return { command, status: "Resolved", value: await invoke(command, args), matched: false } as const;
        } catch (error) {
          return { command, status: "Rejected", value: describeError(error), matched: error === invalidRequest } as const;
        }
      }));
      const passed = outcomes.every(({ matched }) => matched);
      const invocation = outcomes[0]?.status === outcomes[1]?.status ? outcomes[0]?.status : "Mixed";
      return check(passed, passed ? "Both commands returned the exact Rust ingress rejection." : "At least one command did not return the expected ingress rejection.",
        { invocation, request, response: outcomes });
    },
  });
}

export const cases: readonly TestCase<ConsoleContext>[] = [
  native({
    id: "get", name: "Get Operation", layer: "Native adapter",
    purpose: "Read a known Operation through the production adapter and Runtime.",
    expected: "A non-null, valid Operation with the requested ID; the fixture has the expected state and counters.",
    async execute(context) {
      const request = { operationId: context.operationId };
      const response = await adapter(context).getOperation(context.operationId);
      const evidence = { request, response, invocation: "Resolved" } as const;
      if (response.ok && response.data === null) return { ...blocked("Operation not found; start the isolated fixture or supply an existing test ID."), ...evidence };
      const data = response.ok ? response.data : null;
      const passed = data !== null && data.id === context.operationId && (context.operationId !== fixtureId
        || (data.status === "queued" && data.revision === 1 && data.sequence === 0)
        || (data.status === "cancelled" && data.revision === 2 && data.sequence === 1));
      return check(passed, passed ? "Read and verified the expected Operation." : "Operation did not match the expected data.", { ...evidence, ...(!response.ok ? { error: response.error } : {}) });
    },
  }),
  native({
    id: "cancel", name: "Cancel Operation and read it back", layer: "Native adapter",
    purpose: "Mutates the entered test Operation. Use an isolated fixture or disposable Operation only.",
    expected: "A queued/running Operation transitions to cancelled/cancelling, with revision and sequence incremented by one.",
    async execute(context) {
      const request = { operationId: context.operationId };
      const operations = adapter(context);
      const before = await operations.getOperation(context.operationId);
      const evidence = { request, response: { before }, invocation: "Resolved" } as const;
      if (!before.ok) return check(false, "Pre-cancel read returned an AppError.", { ...evidence, error: before.error });
      const initial = before.data;
      if (initial === null || (initial.status !== "queued" && initial.status !== "running")) {
        return { ...blocked("A queued or running Operation is required; restart the isolated fixture to repeat cancellation."), ...evidence };
      }
      const cancel = await operations.cancelOperation(context.operationId);
      const after = await operations.getOperation(context.operationId);
      const expectedDisposition = initial.status === "queued" ? "cancelled_immediately" : "cancellation_requested";
      const expectedStatus = initial.status === "queued" ? "cancelled" : "cancelling";
      const data = after.ok ? after.data : null;
      const passed = cancel.ok && cancel.data.operationId === context.operationId && cancel.data.disposition === expectedDisposition
        && data?.id === context.operationId && data.status === expectedStatus
        && data.revision === initial.revision + 1 && data.sequence === initial.sequence + 1;
      return check(passed, passed ? "Cancellation, state, revision and sequence verified by read-back." : "Cancellation or the read-back did not match the expected transition.",
        { ...evidence, response: { before, cancel, after }, error: !cancel.ok ? cancel.error : !after.ok ? after.error : undefined });
    },
  }),
  rawCase("raw-missing", "Missing required field", {}),
  rawCase("raw-type", "Wrong field type", { operationId: 42 }),
  rawCase("raw-unknown", "Unknown field", { operationId: fixtureId, unexpected: true }),
  rawCase("raw-nested", "Invalid nested structure", { operationId: { id: fixtureId } }),
  rawCase("raw-binary", "Non-JSON binary body", new Uint8Array([42])),
  native({
    id: "raw-invalid-id", name: "Invalid Operation ID", layer: "Native raw IPC",
    purpose: "Send empty and whitespace-only IDs to both Rust handlers, bypassing the frontend adapter.",
    expected: "Both IDs return OPERATION_ID_INVALID with the exact message, retryable=false and no subject/details.",
    async execute({ invoke }) {
      const requests = [ { operationId: "" }, { operationId: " " } ];
      const results = [];
      for (const command of ["operations.get", "operations.cancel"] as const) {
        const validator = command === "operations.get" ? validGetResponse : validCancelResponse;
        for (const request of requests) {
          const response = await invoke(command, request);
          const matched = validator(response) && !response.ok && response.error.code === invalidId.code
            && response.error.message === invalidId.message && response.error.retryable === invalidId.retryable
            && response.error.subject === undefined && response.error.details === undefined;
          results.push({ command, request, response, matched });
        }
      }
      const passed = results.every(({ matched }) => matched);
      return check(passed, passed ? "All four AppError responses matched." : "At least one AppError did not match.", { invocation: "Resolved", request: requests, response: results });
    },
  }),
  native({
    id: "error-mapping", name: "Not-found error mapping", layer: "Native adapter",
    purpose: "Compare the original native response with the adapter result for a reserved absent test ID.",
    expected: "Get returns null; cancel preserves OPERATION_NOT_FOUND, exact message, retryable=false, Operation subject and omitted details.",
    async execute(context) {
      let original: unknown;
      const operations = adapter(context, (value) => { original = value; });
      const request = { operationId: missingId };
      const get = await operations.getOperation(missingId);
      if (!get.ok || get.data !== null) return { ...blocked("Reserved missing ID is not confirmed absent; cancel was not invoked."), request, response: get, invocation: "Resolved" };
      const mapped = await operations.cancelOperation(missingId);
      const error = !mapped.ok ? mapped.error : undefined;
      const passed = original === mapped && error?.code === "OPERATION_NOT_FOUND"
        && error.message === "Operation 不存在或已被删除。" && error.retryable === false
        && error.subject?.type === "Operation" && error.subject.id === missingId && error.details === undefined;
      return check(passed, passed ? "Native AppError fields and adapter pass-through verified." : "Unexpected AppError fields or adapter result.",
        { invocation: "Resolved", request, response: { original, mapped }, error });
    },
  }),
  {
    id: "adapter-ingress", name: "Frontend request rejection", layer: "Isolated TypeScript",
    purpose: "Call the production adapter with an empty ID and verify it never calls its transport.",
    expected: "The adapter rejects; no Tauri invocation.",
    async execute() {
      let calls = 0;
      const operations = createOperationsAdapter(async () => { calls++; throw new Error("Unexpected transport call"); });
      try { await operations.getOperation(""); }
      catch (error) {
        const passed = calls === 0 && error instanceof TypeError && error.message === "Invalid operations.get request";
        return check(passed, passed ? "The adapter rejected before transport." : "Unexpected frontend validation outcome.",
          { invocation: "Not invoked", request: { operationId: "" }, error: describeError(error) });
      }
      return check(false, "Invalid request was accepted.");
    },
  },
  {
    id: "adapter-response", name: "Frontend response rejection", layer: "Isolated TypeScript",
    purpose: "Inject a malformed response using the adapter's existing transport dependency; this is not native IPC.",
    expected: "The production adapter rejects the malformed response.",
    async execute() {
      const response = { ok: true, data: { id: fixtureId, status: "unknown", revision: 1, sequence: 0 } };
      const operations = createOperationsAdapter(async <T>() => response as T);
      try { await operations.getOperation(fixtureId); }
      catch (error) {
        const passed = error instanceof TypeError && error.message === "Invalid operations.get response";
        return check(passed, passed ? "Production adapter rejected the isolated response." : "Unexpected adapter exception.",
          { invocation: "Not invoked", response, error: describeError(error) });
      }
      return check(false, "Malformed response was accepted.", { response });
    },
  },
  {
    id: "safe-boundary", name: "Safe integers and integer fields", layer: "Isolated TypeScript",
    purpose: "Run the shared JSON guard and the real response schema separately; fractional JSON numbers are valid outside integer fields.",
    expected: "Both safe endpoints pass the guard, unsafe integers fail (including nested), and the Operation revision rejects negative and fractional values.",
    execute() {
      const max = Number.MAX_SAFE_INTEGER;
      const inputs = [
        ["Positive safe endpoint", max, true, true],
        ["Above positive endpoint", max + 1, false, false],
        ["Negative safe endpoint", -max, true, false],
        ["Below negative endpoint", -max - 1, false, false],
        ["Fractional number", 1.5, true, false],
        ["Nested safe dynamic JSON", { details: { values: [-max, max, 1.5] } }, true, null],
        ["Nested unsafe dynamic JSON", { details: { values: [max + 1] } }, false, null],
      ] as const;
      const response = inputs.map(([name, value, expectedGuard, expectedRevision]) => ({
        name, value, expectedGuard, actualGuard: hasSafeJsonIntegers(value), expectedRevision,
        actualRevision: expectedRevision === null ? null : validGetResponse({ ok: true, data: { id: fixtureId, status: "queued", revision: value, sequence: 0 } }),
      }));
      const passed = response.every((row) => row.expectedGuard === row.actualGuard && row.expectedRevision === row.actualRevision);
      return check(passed, passed ? "All seven TypeScript integer probes matched." : "An integer probe did not match.", { invocation: "Not invoked", response });
    },
  },
  native({
    id: "native-invalid-response", name: "Invalid Rust response over native IPC", layer: "Native adapter",
    purpose: "Distinguish Rust egress rejection from the isolated TypeScript test.",
    expected: "Rust rejects the malformed output without delivering it as a success result.",
    execute: () => blocked("No supported production command generates a deliberately invalid response; see Rust dispatcher tests. No injection command is registered."),
  }),
  native({
    id: "native-integer-request", name: "Native IPC integer input boundaries", layer: "Native raw IPC",
    purpose: "Compare Rust / TypeScript on an applicable numeric request field.",
    expected: "Both boundaries enforce the same numeric contract.",
    execute: () => blocked("Both request schemas contain only a string Operation ID. Wrong-type rejection cannot establish numeric parity."),
  }),
  native({
    id: "native-conflict", name: "Native revision-conflict details", layer: "Native adapter",
    purpose: "Verify a retryable AppError with populated details.",
    expected: "REVISION_CONFLICT carries the current revision.",
    execute: () => blocked("Neither command accepts an expected revision; a deterministic real conflict is not available through these controls."),
  }),
];
