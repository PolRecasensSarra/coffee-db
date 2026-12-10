/** The admin API answers `{ "error": "<code>", …extra }`; the panel decides by the code, never by text. */
export class AdminApiError extends Error {
  constructor(
    /** HTTP status, or 0 when there was no answer. */
    readonly status: number,
    readonly code: string,
    readonly extra: Readonly<Record<string, unknown>> = {},
  ) {
    super(code);
    this.name = 'AdminApiError';
  }

  static async from(response: Response): Promise<AdminApiError> {
    try {
      const body: unknown = await response.json();
      if (typeof body === 'object' && body !== null && 'error' in body && typeof body.error === 'string') {
        const { error, ...extra } = body as { error: string };
        return new AdminApiError(response.status, error, extra);
      }
    } catch {
      // Not JSON: fall through to the status.
    }
    return new AdminApiError(response.status, `http_${response.status}`);
  }
}
