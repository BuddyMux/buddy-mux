import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const blueprint = await readFile(
  new URL("../docs/blueprint/v3/05-api-ipc-contracts.md", import.meta.url),
  "utf8",
);
const common = JSON.parse(
  await readFile(new URL("../contracts/v1/common.schema.json", import.meta.url), "utf8"),
);
const appErrorCodes = common.definitions.AppErrorCode.enum;
const table = blueprint.match(/### Operation 错误映射（规范）[\s\S]*?\n\| Internal Rust error[\s\S]*?(?=\n\n`OperationStoreError::NotFound`)/)?.[0];
assert.ok(table, "Blueprint 05 must contain the normative Operation error table");

const rows = table
  .split("\n")
  .filter((line) => line.startsWith("| `"))
  .map((line) => line.split("|").slice(1, -1).map((column) => column.trim()));
assert.ok(rows.length > 0, "normative Operation error table must not be empty");

const codeMappings = new Map();
for (const [internal, rawCode, rawMessage, rawRetryable, rawDetails] of rows) {
  const code = rawCode.replaceAll("`", "");
  const message = rawMessage.replaceAll("`", "");
  const retryable = rawRetryable === "是";
  const details = rawDetails.includes("revision_conflict") ? "revision_conflict" : null;
  assert.match(internal, /^`[^`]+`/u, `internal error needs a Rust variant: ${internal}`);
  assert.match(rawMessage, /^`[^`]+`$/u, `mapping ${code} needs quoted safe user-facing copy`);
  assert.ok(appErrorCodes.includes(code), `mapping uses unknown AppErrorCode: ${code}`);
  assert.match(message, /[。.!?]$/u, `mapping ${code} needs safe user-facing copy`);
  assert.equal(
    /\b(Debug|exception|filesystem path|raw persistence)\b/iu.test(message),
    false,
    `mapping ${code} must not expose internal exception data`,
  );
  assert.equal(
    code === "REVISION_CONFLICT",
    details === "revision_conflict",
    `mapping ${code} has an invalid details shape`,
  );
  const existing = codeMappings.get(code);
  if (existing) {
    assert.equal(existing.message, message, `${code} mappings must use one message`);
    assert.equal(existing.retryable, retryable, `${code} mappings must agree on retryability`);
    assert.equal(existing.details, details, `${code} mappings must agree on details`);
    existing.internals.add(internal);
  } else {
    codeMappings.set(code, { message, retryable, details, internals: new Set([internal]) });
  }
}

for (const code of [
  "OPERATION_NOT_FOUND",
  "OPERATION_ALREADY_EXISTS",
  "OPERATION_DATA_CORRUPT",
  "OPERATION_STORE_UNAVAILABLE",
  "OPERATION_INVALID_TRANSITION",
  "OPERATION_REVISION_EXHAUSTED",
  "OPERATION_ID_INVALID",
]) {
  assert.ok(codeMappings.has(code), `normative table is missing Operation mapping for ${code}`);
}
assert.equal(
  [...codeMappings].filter(([code]) => code === "REVISION_CONFLICT").length,
  1,
  "REVISION_CONFLICT must have one contract code and one consistent detail shape",
);
assert.ok(
  [...codeMappings.get("REVISION_CONFLICT").internals].some(
    (internal) => internal.includes("OperationServiceError::RevisionConflict") && internal.includes("OperationStoreError::RevisionConflict"),
  ),
  "both conflict error sources must be mapped",
);

const operationCodes = appErrorCodes.filter((code) => code.startsWith("OPERATION_"));
const explicitlyUnemittedCodes = new Set(["OPERATION_CANCELLED"]);
assert.ok(
  /`OPERATION_CANCELLED`[\s\S]*?current Operation API represents cancellation as a successful `CancelDisposition`[\s\S]*?does not emit this error code/u.test(blueprint),
  "Blueprint 05 must explain why OPERATION_CANCELLED is not emitted by the current Operation API",
);
assert.deepEqual(
  operationCodes.filter((code) => !codeMappings.has(code) && !explicitlyUnemittedCodes.has(code)),
  [],
  "every other Operation AppErrorCode must have a normative mapping",
);
assert.equal(
  new Set(appErrorCodes).size,
  appErrorCodes.length,
  "AppErrorCode must remain a closed set without duplicates",
);
assert.equal(appErrorCodes.includes("OPERATION_UNKNOWN"), false, "unknown Operation code is forbidden");

console.log(`Validated ${rows.length} normative Operation error rows and explicit OPERATION_CANCELLED exclusion.`);
