import Ajv from "ajv";
import addFormats from "ajv-formats";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const schema = JSON.parse(readFileSync(new URL("./contract.schema.json", import.meta.url), "utf8"));
const ajv = new Ajv({ allErrors: true, strict: true, validateFormats: true });
addFormats(ajv);
const validate = ajv.compile(schema);

const validOperationEvent = {
  eventId: "evt-001",
  occurredAt: "2026-12-24T00:00:00.000Z",
  subject: null,
  payload: {
    kind: "operation.updated",
    operationId: "op-001",
    status: "running",
    message: null,
    details: {
      attempt: 2,
      phase: "discovery",
      nested: { safe: true }
    }
  },
  metadata: { origin: "desktop", correlation: "corr-001" }
};

const validObjectSubjectEvent = structuredClone(validOperationEvent);
validObjectSubjectEvent.subject = { type: "route", id: "route-001" };

const validRequestEvent = {
  eventId: "evt-002",
  occurredAt: "2026-12-24T00:00:01.000Z",
  payload: {
    kind: "gateway.request_completed",
    traceId: "trace-001",
    durationMs: 125,
    usage: { inputTokens: 100, outputTokens: 25, totalTokens: 125 }
  }
};

assert.equal(validate(validOperationEvent), true, JSON.stringify(validate.errors));
assert.equal(validate(validObjectSubjectEvent), true, JSON.stringify(validate.errors));
assert.equal(validate(validRequestEvent), true, JSON.stringify(validate.errors));

const invalidKind = structuredClone(validOperationEvent);
invalidKind.payload.kind = "operation.unknown";
assert.equal(validate(invalidKind), false, "unknown discriminator must be rejected");

const invalidStatus = structuredClone(validOperationEvent);
invalidStatus.payload.status = "paused";
assert.equal(validate(invalidStatus), false, "unknown enum member must be rejected");

const invalidEnvelope = structuredClone(validOperationEvent);
invalidEnvelope.unexpected = true;
assert.equal(validate(invalidEnvelope), false, "envelope rejects undeclared fields");

const invalidTokenCount = structuredClone(validRequestEvent);
invalidTokenCount.payload.usage.inputTokens = -1;
assert.equal(validate(invalidTokenCount), false, "numeric lower bounds must be validated");

const invalidBoundedPercentage = structuredClone(validOperationEvent);
invalidBoundedPercentage.payload.percentage = 7;
assert.equal(validate(invalidBoundedPercentage), false, "numeric upper bounds must be validated");

const invalidDateTime = structuredClone(validOperationEvent);
invalidDateTime.occurredAt = "not-a-date";
assert.equal(validate(invalidDateTime), false, "date-time format must be validated");

console.log("ADR-009 JSON Schema validation cases passed.");
