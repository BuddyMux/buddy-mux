import type { ContractEnvelope } from "./generated/contract";

const operationEvent: ContractEnvelope = {
  eventId: "evt-001",
  occurredAt: "2026-12-24T00:00:00.000Z",
  subject: null,
  payload: {
    kind: "operation.updated",
    operationId: "op-001",
    status: "running",
    message: null,
    details: { attempt: 2, phase: "discovery" }
  },
  metadata: { origin: "desktop" }
};

const objectSubjectEvent: ContractEnvelope = {
  eventId: "evt-object-subject",
  occurredAt: "2026-12-24T00:00:00.000Z",
  subject: { type: "route", id: "route-001" },
  payload: {
    kind: "operation.updated",
    operationId: "op-001",
    status: "running"
  }
};

const requestEvent: ContractEnvelope = {
  eventId: "evt-002",
  occurredAt: "2026-12-24T00:00:01.000Z",
  payload: {
    kind: "gateway.request_completed",
    traceId: "trace-001",
    durationMs: 125,
    usage: { inputTokens: 100, outputTokens: 25 }
  }
};

const badStatus: ContractEnvelope = {
  eventId: "evt-003",
  occurredAt: "2026-12-24T00:00:02.000Z",
  payload: {
    kind: "operation.updated",
    operationId: "op-003",
    // @ts-expect-error unsupported status must not be assignable
    status: "paused"
  }
};

// @ts-expect-error the event envelope requires an event ID
const missingEventId: ContractEnvelope = {
  occurredAt: "2026-12-24T00:00:03.000Z",
  payload: {
    kind: "gateway.request_completed",
    traceId: "trace-004",
    durationMs: 0
  }
};

void [operationEvent, objectSubjectEvent, requestEvent, badStatus, missingEventId];
