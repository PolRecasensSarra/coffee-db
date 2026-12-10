export const date = (ms: number) => new Date(ms).toLocaleString();

/** Anything the database holds, as plain text. */
export const asText = (value: unknown) => (value === null || value === undefined ? '—' : typeof value === 'string' ? value : JSON.stringify(value));
