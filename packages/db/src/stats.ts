/**
 * Keys of the `stats` counters (Principle 1, rule 8). Every change that
 * moves a counter updates it in the same batch(); the panel reads them by
 * key, never counts rows.
 */
export const STAT_KEYS = {
  coffees: (status: 'pending' | 'approved' | 'rejected' | 'merged' | 'deleted') => `coffees.${status}`,
  roastersPending: 'roasters.pending',
  reportsOpen: 'reports.open',
  suggestionsOpen: 'suggestions.open',
  /** Submissions of one UTC day (days since 1970). */
  submissionsOn: (dayKey: number) => `submissions.${dayKey}`,
} as const;

/** Days since 1970 in UTC, the `day_key` of `users`. */
export function utcDayKey(nowMs: number): number {
  return Math.floor(nowMs / 86_400_000);
}
