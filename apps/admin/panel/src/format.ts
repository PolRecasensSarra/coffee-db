const DATE: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' };

/** Day and time to the minute. */
export const date = (ms: number) => new Date(ms).toLocaleString(undefined, DATE);

/** Hour and minute. */
export const time = (ms: number) => new Date(ms).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });

/** Anything the database holds, as plain text. */
export const asText = (value: unknown) => (value === null || value === undefined ? '—' : typeof value === 'string' ? value : JSON.stringify(value));
