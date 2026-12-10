/**
 * Errors with a fixed shape (block 5.2): `{ "error": { "code", "message" } }`.
 * The app and the web decide what to show by `code`, never by the text. No
 * traces, SQL or other people's data, ever.
 */
export const ERROR_CODES = [
  'duplicate',
  'rateLimited',
  'lockdown',
  'unauthorized',
  'forbidden',
  'invalid',
  'notFound',
  'conflict',
  'tooLarge',
  'internal',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export type ErrorStatus = 400 | 401 | 403 | 404 | 405 | 409 | 413 | 415 | 429 | 500 | 503;

export class ApiError extends Error {
  override readonly name = 'ApiError';
  constructor(
    readonly status: ErrorStatus,
    readonly code: ErrorCode,
    message: string,
    /** Extra fields a client needs (e.g. the existing coffee on `duplicate`). Never personal data. */
    readonly extra?: Record<string, unknown>,
  ) {
    super(message);
  }
}

export function errorBody(code: ErrorCode, message: string, extra?: Record<string, unknown>) {
  return { error: { code, message, ...(extra ?? {}) } };
}

export const unauthorized = () => new ApiError(401, 'unauthorized', 'Sign in again.');
export const forbidden = (message = 'You cannot do this.') => new ApiError(403, 'forbidden', message);
export const invalid = (message = 'The request is not valid.') => new ApiError(400, 'invalid', message);
export const notFound = (message = 'Not found.') => new ApiError(404, 'notFound', message);
