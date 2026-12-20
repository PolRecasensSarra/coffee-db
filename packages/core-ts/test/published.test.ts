import { describe, expect, it } from 'vitest';
import { publishedCoffeeSchema, publishedRoasterSchema, toPublishedCoffee, toPublishedRoaster, type CoffeeRow } from '../src/index.ts';

const row: CoffeeRow = {
  id: '0199bbbb-0000-7000-8000-000000000001',
  name: 'Guji',
  roaster_id: '0199aaaa-0000-7000-8000-000000000001',
  slug: null,
  description: 'Floral',
  product_url: 'https://example.com/guji',
  has_front_photo: 1,
  edition: null,
  limited_edition: 1,
  discontinued: 0,
  composition: 'singleOrigin',
  importer: '',
  roast_level: 'light',
  best_for: '["filter"]',
  species: null,
  arabica_percent: 100,
  is_decaf: 0,
  decaf_method: null,
  is_specialty: 1,
  sca_score: 87.5,
  roaster_notes: '["peach"]',
  certifications: '[]',
  status: 'approved',
  created_by: 'author-uid',
  reviewed_by: 'admin-uid',
  possible_duplicates: '[]',
  dedupe_key: 'x|guji',
  name_key: 'guji',
  updated_at: 5,
  origins: [{ coffee_id: 'x', position: 0, country_code: 'ET', region: 'Guji', producer: null, varieties: '["Heirloom"]', altitude_min: 1900 }],
  packages: [{ coffee_id: 'x', position: 0, weight_g: 250, form: 'wholeBean', barcode: null }],
};
const photo = { front: '/img/a/front.webp', thumb: '/img/a/thumb.webp' };

describe('toPublishedCoffee', () => {
  it('never publishes what the automatic filter found', () => {
    expect(JSON.stringify(toPublishedCoffee({ ...row, offensive_words: '["mierda"]' }, 'guji-1', photo))).not.toContain('mierda');
  });

  it('publishes a verified coffee without anything about its author or review', () => {
    expect(toPublishedCoffee(row, 'guji-1', photo)).toStrictEqual({
      id: row.id,
      slug: 'guji-1',
      name: 'Guji',
      roasterId: row.roaster_id,
      verified: true,
      limitedEdition: true,
      discontinued: false,
      composition: 'singleOrigin',
      roastLevel: 'light',
      bestFor: ['filter'],
      arabicaPercent: 100,
      isDecaf: false,
      isSpecialty: true,
      scaScore: 87.5,
      roasterNotes: ['peach'],
      certifications: [],
      origins: [{ countryCode: 'ET', region: 'Guji', altitudeMin: 1900, varieties: ['Heirloom'] }],
      packages: [{ weightG: 250, form: 'wholeBean' }],
      updatedAt: 5,
      description: 'Floral',
      productUrl: 'https://example.com/guji',
      photo,
    });
    expect(publishedCoffeeSchema.safeParse(toPublishedCoffee(row, 'guji-1', photo)).success).toBe(true);
  });

  it('leaves the description, link and photo out of a pending one', () => {
    const published = toPublishedCoffee({ ...row, status: 'pending' }, 'guji-1', photo);
    expect(published.verified).toBe(false);
    for (const key of ['description', 'productUrl', 'photo']) expect(published).not.toHaveProperty(key);
  });

  it('works without parts or lists', () => {
    const bare = toPublishedCoffee({ ...row, origins: undefined, packages: undefined, best_for: null, roaster_notes: '{}' }, 's');
    expect([bare.origins, bare.packages, bare.bestFor, bare.roasterNotes, bare.photo]).toEqual([[], [], [], [], undefined]);
  });
});

describe('toPublishedRoaster', () => {
  const roaster = { id: 'r', name: 'Roaster', country_code: 'ES', website: 'https://r.example', status: 'approved', name_key: 'roaster' };

  it('keeps the website only when verified', () => {
    expect(toPublishedRoaster(roaster)).toStrictEqual({ id: 'r', name: 'Roaster', countryCode: 'ES', website: 'https://r.example', verified: true });
    expect(toPublishedRoaster({ ...roaster, status: 'pending', country_code: null })).toStrictEqual({ id: 'r', name: 'Roaster', verified: false });
    expect(publishedRoasterSchema.safeParse(toPublishedRoaster(roaster)).success).toBe(true);
  });
});
