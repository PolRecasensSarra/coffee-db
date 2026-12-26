/** An invented library, as the app exports it, with the awkward cases. Never a real backup. */

/** Valid EAN-13. */
export const CODE = '4006381333931';
/** 1×1 transparent PNG. */
export const PIXEL = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

/** Values that must never leave the browser. */
export const PRIVATE = [
  'PRIVATE-personal-note',
  'PRIVATE-aroma',
  'PRIVATE-flavor',
  'PRIVATE-shop',
  'PRIVATE-purchase-note',
  'PRIVATE-grinder',
  'PRIVATE-recipe',
  'PRIVATE-wish',
  'PRIVATE-uuid',
];

type Row = Record<string, unknown>;

let nextId = 0;
/** `origins` and `packages` are given with the coffee; `backup` puts them in their tables. */
export function coffee(change: Row & { origins?: Row[]; packages?: Row[] } = {}): Row {
  nextId += 1;
  return {
    id: nextId,
    uuid: `PRIVATE-uuid-${nextId}`,
    name: `Invented ${nextId}`,
    roaster: 'Example Roasters',
    is_favorite: 1,
    is_specialty: 0,
    sca_score: null,
    roast_level: null,
    species: null,
    arabica_percent: null,
    composition: 'singleOrigin',
    is_decaf: 0,
    decaf_method: null,
    best_for: '',
    roaster_notes: '[]',
    edition: null,
    limited_edition: 0,
    discontinued: 0,
    description: null,
    product_url: null,
    importer: null,
    certifications: '[]',
    rating: 4.5,
    aroma_tags: '["PRIVATE-aroma"]',
    aroma_notes: 'PRIVATE-aroma',
    flavor_tags: '["PRIVATE-flavor"]',
    flavor_notes: 'PRIVATE-flavor',
    acidity: 3,
    body: 3,
    sweetness: 3,
    bitterness: 3,
    aftertaste: 3,
    personal_notes: 'PRIVATE-personal-note',
    would_buy_again: 1,
    source_url: null,
    catalog_id: null,
    catalog_status: 'personal',
    catalog_snapshot: null,
    catalog_updated_at: null,
    catalog_notice_shown: 0,
    created_at: 1_700_000_000_000 + nextId,
    updated_at: 1_700_000_000_000 + nextId,
    origins: [],
    packages: [{}],
    ...change,
  };
}

const table = (coffees: Row[], name: 'origins' | 'packages', empty: Row): Row[] =>
  coffees.flatMap((coffee) => (coffee[name] as Row[]).map((row, position) => ({ coffee_id: coffee.id, position, ...empty, ...row })));

export function backup(coffees: Row[], change: Row = {}): string {
  return JSON.stringify({
    format: 'brewari-backup',
    version: 5,
    exportedAt: '2026-01-01T00:00:00.000',
    coffees: coffees.map((coffee) => ({ ...coffee, origins: undefined, packages: undefined })),
    coffee_origins: table(coffees, 'origins', { varieties: '[]' }),
    coffee_packages: table(coffees, 'packages', { form: 'wholeBean', weight_g: null, barcode: null }),
    purchases: [{ id: 1, coffee_id: 1, shop: 'PRIVATE-shop', notes: 'PRIVATE-purchase-note', price: 12.5 }],
    equipment: [{ id: 1, name: 'PRIVATE-grinder' }],
    recipes: [{ id: 1, coffee_id: 1, notes: 'PRIVATE-recipe' }],
    wishlist: [{ id: 1, catalog_id: 'PRIVATE-wish' }],
    ...change,
  });
}
