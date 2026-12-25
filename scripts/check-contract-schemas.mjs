import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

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
  if (!schema.definitions || typeof schema.definitions !== "object") {
    throw new Error(`${entry.name} must expose named definitions`);
  }
}

const common = JSON.parse(await readFile(join(root.pathname, "common.schema.json"), "utf8"));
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

console.log(`Validated ${files.length} versioned contract schema file(s).`);
