import type {
  OperationCancelRequest, OperationCancelResponse, OperationGetRequest, OperationGetResponse,
} from "./generated/contracts.js";

const get = { operationId: "op" } satisfies OperationGetRequest;
get satisfies OperationCancelRequest;
({ ok: true, data: null } satisfies OperationGetResponse);
({ ok: true, data: { id: "op", status: "running", revision: 1, sequence: 1 } } satisfies OperationGetResponse);
({ ok: true, data: { operationId: "op", disposition: "already_terminal" } } satisfies OperationCancelResponse);
const error = { ok: false, error: { code: "REVISION_CONFLICT", message: "Operation 已发生变化，请重新读取后再试。", retryable: true,
  details: { kind: "revision_conflict", currentRevision: 1 } } } satisfies OperationGetResponse;
error satisfies OperationCancelResponse;

// @ts-expect-error Failed reads require an error.
({ ok: false, data: null } satisfies OperationGetResponse);
// @ts-expect-error Cancellation success requires a disposition.
({ ok: true, data: null } satisfies OperationCancelResponse);
// @ts-expect-error A revision conflict must use its matching literal.
({ kind: "validation", currentRevision: 1 } satisfies typeof error.error.details);
// @ts-expect-error Operation requests require an operation ID.
({} satisfies OperationGetRequest);
