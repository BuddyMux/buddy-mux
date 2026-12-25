import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { operationErrorCodes, operationErrorMappings } from "./operation-error-contract.mjs";

const common = JSON.parse(
  await readFile(new URL("../contracts/v1/common.schema.json", import.meta.url), "utf8"),
);
const appErrorCodes = common.definitions.AppErrorCode.enum;

const expectedMappings = [
  ["OperationStoreError::NotFound (command path)", "OPERATION_NOT_FOUND", "Operation 不存在或已被删除。", false, null],
  ["OperationStoreError::AlreadyExists", "OPERATION_ALREADY_EXISTS", "Operation ID 已存在，无法重复创建。", false, null],
  ["OperationStoreError::CorruptRecord", "OPERATION_DATA_CORRUPT", "Operation 数据不可读，需要修复本地存储。", false, null],
  ["OperationStoreError::Persistence(String)", "OPERATION_STORE_UNAVAILABLE", "Operation 存储暂时不可用，请稍后重试。", true, null],
  ["OperationServiceError::RevisionConflict { current }", "REVISION_CONFLICT", "Operation 已发生变化，请重新读取后再试。", true, "revision_conflict"],
  ["OperationStoreError::RevisionConflict { current }", "REVISION_CONFLICT", "Operation 已发生变化，请重新读取后再试。", true, "revision_conflict"],
  ["DomainError::InvalidOperationTransition { .. }", "OPERATION_INVALID_TRANSITION", "Operation 当前状态不允许此操作。", false, null],
  ["DomainError::RevisionOverflow", "OPERATION_REVISION_EXHAUSTED", "Operation 修订号无法继续递增，需要修复本地数据。", false, null],
  ["DomainError::EmptyIdentifier / DomainError::ZeroRevision", "OPERATION_DATA_CORRUPT", "Operation 数据不可读，需要修复本地存储。", false, null],
];

assert.deepEqual(
  operationErrorMappings.map(({ internal, code, message, retryable, details }) => [
    internal,
    code,
    message,
    retryable,
    details,
  ]),
  expectedMappings,
  "every reachable Operation error must have its deliberate mapping",
);

for (const mapping of operationErrorMappings) {
  assert.ok(appErrorCodes.includes(mapping.code), `mapping uses unknown code: ${mapping.code}`);
  assert.match(mapping.message, /[。.!?]$/, `mapping ${mapping.code} needs safe user-facing copy`);
  assert.equal(
    mapping.code === "REVISION_CONFLICT",
    mapping.details === "revision_conflict",
    `mapping ${mapping.code} has an invalid details shape`,
  );
}

assert.equal(appErrorCodes.includes("OPERATION_UNKNOWN"), false, "unknown Operation codes are forbidden");
assert.equal(operationErrorCodes.includes("OPERATION_UNKNOWN"), false, "unknown Operation codes are not mapped");
assert.equal(new Set(appErrorCodes).size, appErrorCodes.length, "AppErrorCode must remain a closed set without duplicates");

console.log(`Validated ${operationErrorMappings.length} Operation error mappings and closed unknown-code behavior.`);
