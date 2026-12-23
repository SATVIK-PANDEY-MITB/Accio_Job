/** Every rule violation in the backend is an AppError, so REST, MCP and Genie report the same codes. */
export const ERROR_STATUS = {
  VALIDATION_ERROR: 400, UNAUTHORIZED: 401, FORBIDDEN: 403, NOT_FOUND: 404, CONFLICT: 409, RATE_LIMITED: 429,
  RESTAURANT_CLOSED: 409, OUT_OF_DELIVERY_AREA: 409, CART_RESTAURANT_CONFLICT: 409, CART_EMPTY: 409, QUANTITY_LIMIT: 400,
  DIET_VIOLATION: 422, ALLERGEN_VIOLATION: 422, BUDGET_EXCEEDED: 422,
  CONFIRMATION_REQUIRED: 400, CONFIRMATION_INVALID: 409, CONFIRMATION_EXPIRED: 409, CONFIRMATION_USED: 409, CONFIRMATION_STALE: 409,
  SECOND_CONFIRMATION_REQUIRED: 409, ORDER_NOT_CANCELLABLE: 409, INTERNAL_ERROR: 500,
} as const;
export type ErrorCode = keyof typeof ERROR_STATUS;

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly details: Record<string, unknown>;
  constructor(code: ErrorCode, message: string, details: Record<string, unknown> = {}) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.details = details;
  }
  get status(): number { return ERROR_STATUS[this.code]; }
}

export function toAppError(err: unknown): AppError {
  if (err instanceof AppError) return err;
  console.error('unexpected error:', describe(err));
  return new AppError('INTERNAL_ERROR', 'Something went wrong on our side. Please try again.');
}

/** Database errors quote the query and its parameters, which can hold user text, so only the cause is logged. */
function describe(err: unknown): string {
  if (!(err instanceof Error)) return 'non-error thrown';
  if (err.cause instanceof Error) return `${err.name}: ${err.cause.message}`;
  return err.stack ?? err.message;
}
