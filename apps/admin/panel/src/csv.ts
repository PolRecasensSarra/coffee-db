/** The Catalog list as a CSV file, with its filters and order (block A5). */
import type { AdminClient, CoffeeFilters, CoffeeListItem } from '@coffee-db/data';

export const CSV_MAX_ROWS = 5000;

/** Local day, as the screen shows it: YYYY-MM-DD. */
export function day(ms: number): string {
  const d = new Date(ms);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

/** Names come from users: a spreadsheet must not run one that looks like a formula. */
function cell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

const yesNo = (value: boolean) => (value ? 'yes' : 'no');

/** With a BOM, so Excel reads the accents. */
export function csvOf(items: readonly CoffeeListItem[]): string {
  const rows = [
    ['id', 'name', 'roaster', 'state', 'discontinued', 'added', 'has_photo'],
    ...items.map((c) => [c.id, c.name, c.roasterName ?? '', c.status, yesNo(c.discontinued), day(c.createdAt), yesNo(c.hasFrontPhoto)]),
  ];
  return `\uFEFF${rows.map((row) => row.map(cell).join(',')).join('\r\n')}\r\n`;
}

/** Every page of the search, one after another, up to the maximum. */
export async function exportList(
  client: AdminClient,
  filters: CoffeeFilters,
  onProgress: (done: number, total: number) => void,
): Promise<{ file: Blob; count: number; cut: boolean }> {
  const items: CoffeeListItem[] = [];
  let cursor: string | null = null;
  let total = 0;
  do {
    const page: Awaited<ReturnType<AdminClient['searchCoffees']>> = await client.searchCoffees({
      ...filters,
      limit: 50,
      ...(cursor === null ? {} : { cursor }),
    });
    total = page.total ?? total;
    items.push(...page.items);
    cursor = page.more ? page.cursor : null;
    onProgress(Math.min(items.length, CSV_MAX_ROWS), Math.min(Math.max(total, items.length), CSV_MAX_ROWS));
  } while (cursor !== null && items.length < CSV_MAX_ROWS);
  const kept = items.slice(0, CSV_MAX_ROWS);
  return { file: new Blob([csvOf(kept)], { type: 'text/csv;charset=utf-8' }), count: kept.length, cut: cursor !== null || items.length > CSV_MAX_ROWS };
}
