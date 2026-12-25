export const operationErrorMappings = Object.freeze([
  {
    internal: "OperationStoreError::NotFound (command path)",
    code: "OPERATION_NOT_FOUND",
    message: "Operation 不存在或已被删除。",
    retryable: false,
    details: null,
  },
  {
    internal: "OperationStoreError::AlreadyExists",
    code: "OPERATION_ALREADY_EXISTS",
    message: "Operation ID 已存在，无法重复创建。",
    retryable: false,
    details: null,
  },
  {
    internal: "OperationStoreError::CorruptRecord",
    code: "OPERATION_DATA_CORRUPT",
    message: "Operation 数据不可读，需要修复本地存储。",
    retryable: false,
    details: null,
  },
  {
    internal: "OperationStoreError::Persistence(String)",
    code: "OPERATION_STORE_UNAVAILABLE",
    message: "Operation 存储暂时不可用，请稍后重试。",
    retryable: true,
    details: null,
  },
  {
    internal: "OperationServiceError::RevisionConflict { current }",
    code: "REVISION_CONFLICT",
    message: "Operation 已发生变化，请重新读取后再试。",
    retryable: true,
    details: "revision_conflict",
  },
  {
    internal: "OperationStoreError::RevisionConflict { current }",
    code: "REVISION_CONFLICT",
    message: "Operation 已发生变化，请重新读取后再试。",
    retryable: true,
    details: "revision_conflict",
  },
  {
    internal: "DomainError::InvalidOperationTransition { .. }",
    code: "OPERATION_INVALID_TRANSITION",
    message: "Operation 当前状态不允许此操作。",
    retryable: false,
    details: null,
  },
  {
    internal: "DomainError::RevisionOverflow",
    code: "OPERATION_REVISION_EXHAUSTED",
    message: "Operation 修订号无法继续递增，需要修复本地数据。",
    retryable: false,
    details: null,
  },
  {
    internal: "DomainError::EmptyIdentifier / DomainError::ZeroRevision",
    code: "OPERATION_DATA_CORRUPT",
    message: "Operation 数据不可读，需要修复本地存储。",
    retryable: false,
    details: null,
  },
]);

export const operationErrorCodes = Object.freeze([
  ...new Set(operationErrorMappings.map((mapping) => mapping.code)),
]);
