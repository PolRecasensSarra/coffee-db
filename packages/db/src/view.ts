const BOOLEAN_COLUMNS = new Set([
  'is_new',
  'has_front_photo',
  'has_back_photo',
  'limited_edition',
  'discontinued',
  'is_decaf',
  'is_specialty',
  'banned',
  'notify_by_email',
]);
const JSON_COLUMNS = new Set(['best_for', 'roaster_notes', 'certifications', 'possible_duplicates', 'varieties', 'before', 'after', 'changes', 'base', 'offensive_words']);

/** A D1 row as the panel reads it: camelCase, real booleans and lists. */
export function view(row: Record<string, unknown>, omit: readonly string[] = []): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    if (omit.includes(key)) continue;
    const name = key.replace(/_([a-z])/g, (_m, ch: string) => ch.toUpperCase());
    if (BOOLEAN_COLUMNS.has(key) && typeof value === 'number') out[name] = value === 1;
    else if (JSON_COLUMNS.has(key) && typeof value === 'string') out[name] = JSON.parse(value) as unknown;
    else out[name] = value;
  }
  return out;
}
