/** Reading a backup (block 13): what is built to be sent, and what never is. */
import { LIMITS, isUuidV7, uuidV7Time } from '@coffee-db/core-ts';
import { describe, expect, it } from 'vitest';
import { BackupError, MAX_COFFEES, importId, parseBackup } from '../src/import/parse.ts';
import { photoBlob, toWebp, type ImageTools } from '../src/import/webp.ts';
import { CODE, PIXEL, PRIVATE, backup, coffee } from './fixtures/backup.ts';

const one = async (change: Parameters<typeof coffee>[0]) => (await parseBackup(backup([coffee(change)]))).rows[0]!;

describe('importId', () => {
  it('is a fixed UUID v7 for the same coffee', async () => {
    const id = await importId(1_700_000_000_000, '7', 'Kenya AA');
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('remembrew-import:1700000000000:7:Kenya AA'));
    const hash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
    expect(id).toBe(`018bcfe5-6800-7${hash.slice(1, 4)}-${(0x8 | (parseInt(hash[4]!, 16) & 3)).toString(16)}${hash.slice(5, 8)}-${hash.slice(8, 20)}`);
    expect(isUuidV7(id)).toBe(true);
    expect(uuidV7Time(id)).toBe(1_700_000_000_000);
    expect(await importId(1_700_000_000_000, '7', 'Kenya AA')).toBe(id);
    expect(await importId(1_700_000_000_000, '8', 'Kenya AA')).not.toBe(id);
  });
});

describe('parseBackup', () => {
  it('builds every catalog field, and nothing personal', async () => {
    const row = await one({
      name: ' Kenya AA ',
      edition: 'Lot 12',
      limited_edition: 1,
      discontinued: 1,
      is_specialty: 1,
      sca_score: 86.5,
      roast_level: 'light',
      species: 'arabica',
      arabica_percent: 100,
      is_decaf: 1,
      decaf_method: 'swissWater',
      best_for: 'espresso,filter',
      roaster_notes: '["Cherry"," Cocoa ","Cherry",""]',
      description: 'From the roaster.',
      product_url: 'https://example.com/kenya',
      source_url: 'https://example.com/not-this-one',
      importer: 'Example Importer',
      certifications: '["organic"]',
      photo_base64: PIXEL,
      photo_ext: '.PNG',
      origins: [
        { country_code: 'ET', position: 1, process: 'natural', percent: 40 },
        {
          country_code: 'KE',
          region: 'Nyeri',
          producer: 'Coffee producer',
          washing_station: 'Gatomboya',
          process: 'washed',
          process_detail: '72 h',
          altitude_min: 1500,
          altitude_max: 1700,
          varieties: '["SL28","Ruiru 11, Batian"]',
          harvest: '2025',
          percent: 60,
          position: 0,
        },
      ],
      packages: [
        { form: 'ground', weight_g: 1000, barcode: null, position: 1 },
        { form: 'wholeBean', weight_g: 250, barcode: CODE, position: 0 },
      ],
    });
    expect(row.errors).toEqual([]);
    expect(row).toMatchObject({ barcode: CODE, mayBeOff: true, photo: { base64: PIXEL, type: 'image/png' } });
    const { id, ...sent } = row.submission!;
    expect(isUuidV7(id)).toBe(true);
    expect(sent).toEqual({
      name: 'Kenya AA',
      roaster: { name: 'Example Roasters' },
      packages: [{ weightG: 250, form: 'wholeBean', barcode: CODE }, { weightG: 1000, form: 'ground' }],
      description: 'From the roaster.',
      productUrl: 'https://example.com/kenya',
      edition: 'Lot 12',
      limitedEdition: true,
      discontinued: true,
      composition: 'singleOrigin',
      origins: [
        {
          countryCode: 'KE',
          region: 'Nyeri',
          producer: 'Coffee producer',
          washingStation: 'Gatomboya',
          altitudeMin: 1500,
          altitudeMax: 1700,
          varieties: ['SL28', 'Ruiru 11, Batian'],
          harvest: '2025',
          process: 'washed',
          processDetail: '72 h',
          percent: 60,
        },
        { countryCode: 'ET', process: 'natural', varieties: [], percent: 40 },
      ],
      importer: 'Example Importer',
      roastLevel: 'light',
      bestFor: ['espresso', 'filter'],
      species: 'arabica',
      arabicaPercent: 100,
      isDecaf: true,
      decafMethod: 'swissWater',
      isSpecialty: true,
      scaScore: 86.5,
      roasterNotes: ['Cherry', 'Cocoa'],
      certifications: ['organic'],
      dismissedDuplicates: [],
    });
    for (const secret of PRIVATE) expect(JSON.stringify(row.submission)).not.toContain(secret);
  });

  it.each([
    'http://example.com/x',
    'https://openfoodfacts.org/product/1',
    'https://es.openfoodfacts.org/product/1',
    'not a url',
  ])('drops the link %s', async (url) => {
    expect((await one({ product_url: url })).submission).not.toHaveProperty('productUrl');
  });

  it('takes a coffee with almost nothing, and drops what the catalog does not take', async () => {
    const row = await one({
      arabica_percent: 0,
      composition: null,
      roaster_notes: 'broken',
      decaf_method: 'swissWater',
      origins: [{ country_code: null, process: 'washed' }],
      packages: [],
    });
    expect(row).toMatchObject({ errors: [], barcode: '', mayBeOff: false });
    expect(row.submission).toMatchObject({ packages: [], origins: [], composition: 'singleOrigin', isDecaf: false, roasterNotes: [] });
    expect(row.submission).not.toHaveProperty('decafMethod');
    expect(row.submission).not.toHaveProperty('arabicaPercent');
  });

  it('says why a coffee cannot be uploaded', async () => {
    expect((await one({ roaster: ' ' })).errors).toEqual(['No roaster: the catalog only takes coffees of a roaster.']);
    expect((await one({ roaster: null })).submission).toBeUndefined();
    expect((await one({ name: 'x'.repeat(LIMITS.name + 1) })).errors[0]).toMatch(/^name:/);
    expect((await one({ roast_level: 'charcoal' })).errors[0]).toMatch(/^roastLevel:/);
    expect((await one({ sca_score: 42 })).errors[0]).toMatch(/^scaScore:/);
    expect((await one({ origins: [{ country_code: 'XX' }] })).errors[0]).toMatch(/^origins\.0\.countryCode:/);
  });

  it('never takes an SVG as a photo', async () => {
    expect((await one({ photo_base64: PIXEL, photo_ext: '.svg' })).photo).toBeUndefined();
    expect((await one({ photo_base64: PIXEL })).photo?.type).toBe('image/jpeg');
  });

  it('marks later rows that repeat a name or a code, not the first', async () => {
    const { rows } = await parseBackup(
      backup([
        coffee({ name: 'Twin 250g' }),
        coffee({ name: 'twin', roaster: 'example coffee roasters' }),
        coffee({ name: 'Coded', packages: [{ weight_g: 250 }, { weight_g: 1000, barcode: CODE }] }),
        coffee({ name: 'Other name', packages: [{ barcode: CODE }] }),
        coffee({ name: 'Different' }),
      ]),
    );
    expect(rows.map((row) => row.repeats)).toEqual([undefined, 'Twin 250g', undefined, 'Coded', undefined]);
  });

  it(`loads at most ${MAX_COFFEES} coffees`, async () => {
    const parsed = await parseBackup(backup(Array.from({ length: MAX_COFFEES + 1 }, () => coffee())));
    expect(parsed.rows).toHaveLength(MAX_COFFEES);
    expect(parsed.truncated).toBe(true);
  });

  it.each([
    ['{', 'The file is not valid JSON.'],
    ['[]', 'This is not a Brewari backup.'],
    [backup([], { format: 'something-else' }), 'This is not a Brewari backup.'],
    [backup([], { coffees: 1 }), 'This is not a Brewari backup.'],
    [backup([], { format: 'remembrew-backup' }), 'This is not a Brewari backup.'],
    [backup([], { version: 4 }), 'This is not a Brewari backup.'],
    [backup([], { version: undefined }), 'This is not a Brewari backup.'],
    [backup([], { version: 6 }), 'This backup is from a newer version of Brewari than this screen can read.'],
  ])('refuses %s', async (content, message) => {
    await expect(parseBackup(content)).rejects.toThrow(new BackupError(message));
  });
});

describe('toWebp', () => {
  function tools(width: number, height: number, sizes: number[], type = 'image/webp') {
    const drawn: number[][] = [];
    const qualities: number[] = [];
    const fake: ImageTools = {
      decode: async () => ({ width, height }),
      canvas: () => ({
        width: 0,
        height: 0,
        getContext: () => ({ drawImage: (_image: never, ...box: number[]) => void drawn.push(box) }),
        toBlob: (done, _type, quality) => {
          qualities.push(quality);
          done(new Blob([new Uint8Array(sizes.shift() ?? 10)], { type }));
        },
      }),
    };
    return { fake, drawn, qualities };
  }
  const source = photoBlob({ base64: PIXEL, type: 'image/png' });

  it('scales the longer side to 1200 px and lowers the quality until it fits', async () => {
    const { fake, drawn, qualities } = tools(4000, 3000, [LIMITS.photoBytes + 1, LIMITS.photoBytes]);
    expect((await toWebp(source, fake))?.size).toBe(LIMITS.photoBytes);
    expect(drawn).toEqual([[0, 0, 1200, 900]]);
    expect(qualities).toEqual([0.85, 0.75]);
  });

  it('keeps a small photo at its size', async () => {
    const { fake, drawn } = tools(300, 200, [10]);
    await toWebp(source, fake);
    expect(drawn).toEqual([[0, 0, 300, 200]]);
  });

  it('gives up when it never fits, or the browser makes no WebP', async () => {
    expect(await toWebp(source, tools(10, 10, Array(4).fill(LIMITS.photoBytes + 1)).fake)).toBeNull();
    expect(await toWebp(source, tools(10, 10, [10], 'image/png').fake)).toBeNull();
    const noContext = tools(10, 10, []).fake;
    expect(await toWebp(source, { ...noContext, canvas: () => ({ ...noContext.canvas(), getContext: () => null }) })).toBeNull();
  });

  it('reads the bytes of the backup', async () => {
    expect(source.type).toBe('image/png');
    expect(new Uint8Array(await source.arrayBuffer()).subarray(1, 4)).toEqual(new Uint8Array([80, 78, 71]));
  });
});
