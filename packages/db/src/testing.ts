/**
 * Test data for the budget tests (Principle 1: "con un catálogo de ejemplo
 * de 10.000 cafés"). Only tests import this. Values are generated numbers,
 * so building the SQL text here is safe; app code never does it.
 */

export const SEED_BASE_TIME = 1_765_000_000_000;

/** A UUID v7-shaped id for seed row `n` of a `kind` (0–15). Sorts by n. */
export function seedId(kind: number, n: number): string {
  const hex = n.toString(16).padStart(12, '0');
  return `0190${kind.toString(16).padStart(4, '0')}-0000-7000-8000-${hex}`;
}

/** A valid EAN-13 for `n` (prefix 40–49, never a shop code starting with 2). */
export function seedEan(n: number): string {
  const body = `40${n.toString().padStart(10, '0')}`;
  const sum = Array.from(body, Number).reduce((total, digit, i) => total + digit * (i % 2 === 0 ? 1 : 3), 0);
  return `${body}${(10 - (sum % 10)) % 10}`;
}

export const seedUid = (n: number) => `seed-user-${n}`;
export const seedRoasterId = (n: number) => seedId(1, n);
export const seedCoffeeId = (n: number) => seedId(2, n);

export interface SeedOptions {
  coffees?: number;
  roasters?: number;
  users?: number;
}

export interface SeedResult {
  coffees: number;
  roasters: number;
  users: number;
}

const CHUNK = 200;

async function insertChunks(d1: D1Database, head: string, rows: string[]): Promise<void> {
  const statements: D1PreparedStatement[] = [];
  for (let i = 0; i < rows.length; i += CHUNK) {
    statements.push(d1.prepare(`${head} VALUES ${rows.slice(i, i + CHUNK).join(',')}`));
  }
  for (let i = 0; i < statements.length; i += 50) await d1.batch(statements.slice(i, i + 50));
}

/**
 * Users, roasters and coffees (1 in 10 pending, the rest approved), each
 * coffee with one origin, one package and one barcode. Coffee n belongs to
 * roaster n % roasters and was sent by user n % users.
 */
export async function seedCatalog(d1: D1Database, options: SeedOptions = {}): Promise<SeedResult> {
  const coffees = options.coffees ?? 10_000;
  const roasters = options.roasters ?? 500;
  const users = options.users ?? 100;
  const t = SEED_BASE_TIME;

  await insertChunks(
    d1,
    'INSERT INTO users (uid, created_at, pending_count)',
    Array.from({ length: users }, (_, n) => `('${seedUid(n)}', ${t}, 0)`),
  );
  await insertChunks(
    d1,
    'INSERT INTO roasters (id, name, name_key, status, coffee_count, created_at, updated_at)',
    Array.from({ length: roasters }, (_, n) => `('${seedRoasterId(n)}', 'Roaster ${n}', 'roaster ${n}', 'approved', 0, ${t}, ${t})`),
  );
  const coffeeRows: string[] = [];
  const originRows: string[] = [];
  const packageRows: string[] = [];
  const barcodeRows: string[] = [];
  for (let n = 0; n < coffees; n++) {
    const id = seedCoffeeId(n);
    const roaster = seedRoasterId(n % roasters);
    const status = n % 10 === 0 ? 'pending' : 'approved';
    const at = t + n;
    coffeeRows.push(
      `('${id}', 'Coffee ${n}', '${roaster}', 'singleOrigin', '${status}', '${seedUid(n % users)}', 'import', ${at}, ${at}, 'coffee ${n}', '${roaster}|coffee ${n}')`,
    );
    originRows.push(`('${id}', 0, 'ET')`);
    packageRows.push(`('${id}', 0, 250, 'wholeBean', '${seedEan(n)}')`);
    barcodeRows.push(`('${seedEan(n)}', '${id}')`);
  }
  await insertChunks(
    d1,
    'INSERT INTO coffees (id, name, roaster_id, composition, status, created_by, created_via, created_at, updated_at, name_key, dedupe_key)',
    coffeeRows,
  );
  await insertChunks(d1, 'INSERT INTO coffee_origins (coffee_id, position, country_code)', originRows);
  await insertChunks(d1, 'INSERT INTO coffee_packages (coffee_id, position, weight_g, form, barcode)', packageRows);
  await insertChunks(d1, 'INSERT INTO barcodes (barcode, coffee_id)', barcodeRows);
  return { coffees, roasters, users };
}
