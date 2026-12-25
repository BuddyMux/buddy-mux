import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { operationErrorCodes, operationErrorMappings } from "./operation-error-contract.mjs";

const root = new URL("../contracts/v1/", import.meta.url);
const entries = await readdir(root, { withFileTypes: true });
const files = entries.filter((entry) => entry.isFile() && entry.name.endsWith(".schema.json"));

if (files.length === 0) {
  throw new Error("No versioned JSON Schema files found under contracts/v1/");
}

for (const entry of files) {
  const path = join(root.pathname, entry.name);
  const source = await readFile(path, "utf8");
  let schema;

  try {
    schema = JSON.parse(source);
  } catch (error) {
    throw new Error(`Invalid JSON in ${entry.name}: ${error.message}`);
  }

  if (schema.$schema !== "http://json-schema.org/draft-07/schema#") {
    throw new Error(`${entry.name} must declare JSON Schema Draft-07`);
  }
  if (typeof schema.$id !== "string" || !schema.$id.includes("/contracts/v1/")) {
    throw new Error(`${entry.name} must have a versioned /contracts/v1/ $id`);
  }
  if (!schema.definitions && !Array.isArray(schema.oneOf)) {
    throw new Error(`${entry.name} must expose named definitions or a closed oneOf union`);
  }
}

const schemaDocuments = new Map();
for (const entry of files) {
  schemaDocuments.set(entry.name, JSON.parse(await readFile(join(root.pathname, entry.name), "utf8")));
}

const common = schemaDocuments.get("common.schema.json");
const definitions = common.definitions ?? {};
for (const required of [
  "OperationStatus",
  "AppErrorCode",
  "AppError",
  "OperationRef",
  "CancelDisposition",
  "SafeJsonValue",
  "EventEnvelopeBase"
]) {
  if (!definitions[required]) {
    throw new Error(`common.schema.json is missing required definition: ${required}`);
  }
}

const event = definitions.EventEnvelopeBase;
const requiredEventFields = [
  "contractVersion", "eventId", "occurredAt", "subject",
  "sequence", "eventType", "payload"
];
for (const field of requiredEventFields) {
  if (!event.required?.includes(field)) {
    throw new Error(`EventEnvelopeBase must require ${field}`);
  }
}

const statuses = definitions.OperationStatus.enum ?? [];
for (const status of ["queued", "running", "cancelling", "succeeded", "failed", "cancelled", "needs_reconciliation"]) {
  if (!statuses.includes(status)) {
    throw new Error(`OperationStatus is missing ${status}`);
  }
}

const appErrorCodes = definitions.AppErrorCode.enum ?? [];
const requiredOperationCodes = [
  "OPERATION_NOT_FOUND",
  "OPERATION_ALREADY_EXISTS",
  "OPERATION_DATA_CORRUPT",
  "OPERATION_STORE_UNAVAILABLE",
  "OPERATION_INVALID_TRANSITION",
  "OPERATION_REVISION_EXHAUSTED",
];
for (const code of requiredOperationCodes) {
  if (!appErrorCodes.includes(code)) {
    throw new Error(`AppErrorCode is missing Operation code ${code}`);
  }
}
for (const code of operationErrorCodes) {
  if (!appErrorCodes.includes(code)) {
    throw new Error(`Operation error mapping uses unknown AppErrorCode ${code}`);
  }
}
const unknownOperationCodes = appErrorCodes.filter(
  (code) => code.startsWith("OPERATION_") && !operationErrorCodes.includes(code) && code !== "OPERATION_CANCELLED",
);
if (unknownOperationCodes.length > 0) {
  throw new Error(`Operation AppErrorCode has no mapping: ${unknownOperationCodes.join(", ")}`);
}
for (const mapping of operationErrorMappings) {
  if (!mapping.message || /Debug|path|raw|exception/i.test(mapping.message)) {
    throw new Error(`Operation mapping ${mapping.code} must have a safe user-facing message`);
  }
  if (mapping.details !== null && mapping.details !== "revision_conflict") {
    throw new Error(`Operation mapping ${mapping.code} uses an unallowlisted detail shape`);
  }
}
const revisionMappings = operationErrorMappings.filter((mapping) => mapping.code === "REVISION_CONFLICT");
if (revisionMappings.length !== 2 || revisionMappings.some((mapping) => mapping.details !== "revision_conflict")) {
  throw new Error("REVISION_CONFLICT must map both service and repository conflicts with revision details");
}
if (operationErrorMappings.some((mapping) => mapping.code !== "REVISION_CONFLICT" && mapping.details !== null)) {
  throw new Error("Operation errors other than REVISION_CONFLICT must omit details");
}

console.log(`Validated ${files.length} versioned contract schema file(s).`);

const queries = schemaDocuments.get("queries.schema.json");
for (const required of [
  "SourceSummary", "CredentialSummary", "ProviderModelView", "CredentialAccessView",
  "ClientRouteAssignmentView", "CapabilityEvidenceView", "UnifiedModelView",
  "RoutePolicyView", "RouteCandidateView", "DiffPreview", "SyncReceipt",
  "RestorePreview", "FirstUseAuthorizationRef", "OperationView"
]) {
  if (!queries.definitions?.[required]) {
    throw new Error(`queries.schema.json is missing DTO: ${required}`);
  }
}

const events = schemaDocuments.get("events.schema.json");
if (!Array.isArray(events.oneOf) || events.oneOf.length !== 12) {
  throw new Error("events.schema.json must define all 12 named event variants");
}
const eventTypes = events.oneOf.map((variant) => variant.properties?.eventType?.const);
if (eventTypes.some((value) => typeof value !== "string") || new Set(eventTypes).size !== 12) {
  throw new Error("Event variants must have unique literal eventType discriminators");
}
for (const variant of events.oneOf) {
  for (const field of requiredEventFields) {
    if (!variant.required?.includes(field)) {
      throw new Error(`Event variant ${variant.properties?.eventType?.const ?? "unknown"} must require ${field}`);
    }
  }
}

function resolvePointer(document, pointer) {
  if (pointer === "" || pointer === "#") return document;
  const path = pointer.startsWith("#/") ? pointer.slice(2).split("/") : [];
  if (path.length === 0 && pointer !== "#") return undefined;
  return path.reduce((value, segment) => {
    const key = segment.replaceAll("~1", "/").replaceAll("~0", "~");
    return value && Object.hasOwn(value, key) ? value[key] : undefined;
  }, document);
}

function inspectRefs(value, owner) {
  if (!value || typeof value !== "object") return;
  if (typeof value.$ref === "string") {
    const [file, pointer = "#"] = value.$ref.split("#");
    const targetFile = file || owner;
    const target = schemaDocuments.get(targetFile);
    if (!target || resolvePointer(target, pointer === "" ? "#" : `#${pointer}`) === undefined) {
      throw new Error(`Unresolved schema reference ${value.$ref} in ${owner}`);
    }
  }
  for (const child of Object.values(value)) inspectRefs(child, owner);
}

for (const [file, document] of schemaDocuments) inspectRefs(document, file);

const operations = schemaDocuments.get("operations.schema.json");
for (const required of ["OperationGetRequest", "OperationGetResponse", "OperationCancelRequest", "OperationCancelResponse"]) {
  if (!operations.definitions?.[required]) {
    throw new Error(`operations.schema.json is missing command DTO: ${required}`);
  }
}

for (const name of ["OperationGetResponse", "OperationCancelResponse"]) {
  const variants = operations.definitions[name].oneOf;
  if (!Array.isArray(variants) || variants.length < 2) {
    throw new Error(`${name} must define a closed oneOf response union`);
  }
  const seen = new Set();
  for (const variant of variants) {
    const ok = variant.properties?.ok?.const;
    const field = ok ? "data" : "error";
    if (
      typeof ok !== "boolean" ||
      variant.additionalProperties !== false ||
      !variant.required?.includes("ok") ||
      !variant.required?.includes(field)
    ) {
      throw new Error(`${name} variants must be closed objects requiring ok and ${field}`);
    }
    const discriminator = `${ok}:${ok ? (variant.properties.data.type ?? variant.properties.data.$ref ?? "untyped") : "error"}`;
    if (seen.has(discriminator)) {
      throw new Error(`${name} has overlapping response variants`);
    }
    seen.add(discriminator);
  }
}
