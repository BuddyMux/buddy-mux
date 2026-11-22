import { modelOwnershipConflictSchema, type ModelOwnershipConflict } from '@buddymux/contracts';

export class AppError extends Error {
  readonly code: string;
  readonly statusCode: number;
  constructor(code: string, message: string, statusCode = 400, readonly details?: ModelOwnershipConflict) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

export function publicError(error: unknown): { error: { code: string; message: string; details?: ModelOwnershipConflict } } {
  if (!(error instanceof AppError)) return { error: { code: 'INTERNAL_ERROR', message: '操作失败，请重试' } };
  const details = error.code === 'CONFIG_CONFLICT' ? modelOwnershipConflictSchema.safeParse(error.details) : null;
  return { error: { code: error.code, message: error.message, ...(details?.success ? { details: details.data } : {}) } };
}
