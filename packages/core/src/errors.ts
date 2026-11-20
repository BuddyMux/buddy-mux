export class AppError extends Error {
  readonly code: string;
  readonly statusCode: number;
  constructor(code: string, message: string, statusCode = 400) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

export function publicError(error: unknown): { error: { code: string; message: string } } {
  return error instanceof AppError
    ? { error: { code: error.code, message: error.message } }
    : { error: { code: 'INTERNAL_ERROR', message: '操作失败，请重试' } };
}
