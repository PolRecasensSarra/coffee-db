const DATE: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' };

/** Day and time to the minute. */
export const date = (ms: number) => new Date(ms).toLocaleString(undefined, DATE);

/** Hour and minute. */
export const time = (ms: number) => new Date(ms).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });

/** How long ago, short: "now", "12 min", "5 h", "Yesterday", then "Dec 9". */
export function ago(ms: number, now: number): string {
  const minutes = Math.floor((now - ms) / 60_000);
  if (minutes < 1) return 'now';
  if (minutes < 60) return `${minutes} min`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} h`;
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  if (new Date(ms).toDateString() === yesterday.toDateString()) return 'Yesterday';
  return new Date(ms).toLocaleDateString('en', { month: 'short', day: 'numeric' });
}

/** A uid cut short, as the lists show it. */
export const shortUid = (uid: string) => (uid.length > 12 ? `${uid.slice(0, 12)}…` : uid);

/** Anything the database holds, as plain text. */
export const asText = (value: unknown) => (value === null || value === undefined ? '—' : typeof value === 'string' ? value : JSON.stringify(value));
