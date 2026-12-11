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
];

let nextId = 0;
export function coffee(change: Record<string, unknown> = {}): Record<string, unknown> {
  nextId += 1;
  return {
    id: nextId,
    name: `Invented ${nextId}`,
    roaster: 'Example Roasters',
    barcode: null,
    form: 'wholeBean',
    is_favorite: 1,
    is_specialty: 0,
    sca_score: null,
    roast_level: null,
    process: null,
    altitude_min: null,
    altitude_max: null,
    varieties: null,
    species: null,
    arabica_percent: null,
    composition: 'singleOrigin',
    is_decaf: 0,
    producer: null,
    harvest: null,
    best_for: '',
    roaster_notes: '[]',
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
    created_at: 1_700_000_000_000 + nextId,
    updated_at: 1_700_000_000_000 + nextId,
    ...change,
  };
}

export function backup(coffees: Record<string, unknown>[], change: Record<string, unknown> = {}): string {
  return JSON.stringify({
    format: 'remembrew-backup',
    version: 4,
    exportedAt: '2026-01-01T00:00:00.000',
    coffees,
    coffee_origins: [],
    purchases: [{ id: 1, coffee_id: 1, shop: 'PRIVATE-shop', notes: 'PRIVATE-purchase-note', price: 12.5 }],
    equipment: [{ id: 1, name: 'PRIVATE-grinder' }],
    recipes: [{ id: 1, coffee_id: 1, notes: 'PRIVATE-recipe' }],
    wishlist: [{ id: 1, catalog_id: 'PRIVATE-wish' }],
    ...change,
  });
}
