/** Reading a backup (block 13): what is built to be sent, and what never is. */
import { LIMITS, isUuidV7, uuidV7Time } from '@coffee-db/core-ts';
import { describe, expect, it } from 'vitest';
import { BackupError, MAX_COFFEES, importId, parseBackup } from '../src/import/parse.ts';
import { photoBlob, toWebp, type ImageTools } from '../src/import/webp.ts';
import { CODE, PIXEL, PRIVATE, backup, backupV5, coffee, coffeeV5 } from './fixtures/backup.ts';

const one = async (change: Record<string, unknown>, origins: Record<string, unknown>[] = []) => {
  const made = coffee(change);
  const { rows } = await parseBackup(backup([made], { coffee_origins: origins.map((o) => ({ coffee_id: made.id, ...o })) }));
  return rows[0]!;
};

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
  it('builds only the allowed fields, and nothing personal', async () => {
    const row = await one(
      {
        name: ' Kenya AA ',
        barcode: CODE,
        form: 'ground',
        is_specialty: 1,
        sca_score: 86.5,
        roast_level: 'light',
        best_for: 'espresso,filter',
        species: 'arabica',
        arabica_percent: 100,
        is_decaf: 1,
        roaster_notes: '["Cherry"," Cocoa ","Cherry",""]',
        source_url: 'https://example.com/kenya',
        process: 'washed',
        producer: 'Coffee producer',
        varieties: 'SL28, SL34 / Batian',
        harvest: '2025',
        altitude_min: 1500,
        altitude_max: 1700,
        photo_base64: PIXEL,
        photo_ext: '.PNG',
      },
      [{ country_code: 'KE', region: 'Nyeri', position: 0 }],
    );
    expect(row.errors).toEqual([]);
    expect(row.mayBeOff).toBe(true);
    expect(row.photo).toEqual({ base64: PIXEL, type: 'image/png' });
    const { id, ...sent } = row.submission!;
    expect(isUuidV7(id)).toBe(true);
    expect(sent).toEqual({
      name: 'Kenya AA',
      roaster: { name: 'Example Roasters' },
      packages: [{ form: 'ground', barcode: CODE }],
      composition: 'singleOrigin',
      origins: [
        { countryCode: 'KE', region: 'Nyeri', producer: 'Coffee producer', altitudeMin: 1500, altitudeMax: 1700, varieties: ['SL28', 'SL34', 'Batian'], harvest: '2025', process: 'washed' },
      ],
      roastLevel: 'light',
      bestFor: ['espresso', 'filter'],
      species: 'arabica',
      arabicaPercent: 100,
      isDecaf: true,
      isSpecialty: true,
      scaScore: 86.5,
      roasterNotes: ['Cherry', 'Cocoa'],
      productUrl: 'https://example.com/kenya',
      limitedEdition: false,
      discontinued: false,
      certifications: [],
      dismissedDuplicates: [],
    });
    for (const secret of PRIVATE) expect(JSON.stringify(row.submission)).not.toContain(secret);
  });

  it('keeps the details of each origin of a blend and drops the coffee ones', async () => {
    const row = await one({ composition: 'blend', process: 'washed', producer: 'Nobody knows which' }, [
      { country_code: 'CO', position: 1 },
      { country_code: 'BR', position: 0, process: 'natural', percent: 60 },
    ]);
    expect(row.submission!.origins).toEqual([
      { countryCode: 'BR', process: 'natural', percent: 60, varieties: [] },
      { countryCode: 'CO', varieties: [] },
    ]);
  });

  it.each([
    'http://example.com/x',
    'https://openfoodfacts.org/product/1',
    'https://es.openfoodfacts.org/product/1',
    'not a url',
  ])('drops the link %s', async (url) => {
    expect((await one({ source_url: url })).submission).not.toHaveProperty('productUrl');
  });

  it('takes an old backup, a coffee without package details and no share of 0', async () => {
    const { rows } = await parseBackup(
      backup([coffee({ form: null, arabica_percent: 0, composition: null, roaster_notes: 'broken' })], { format: 'coffee-beans-log-backup', version: 1, coffee_origins: undefined }),
    );
    expect(rows[0]!.submission).toMatchObject({ packages: [], composition: 'singleOrigin', roasterNotes: [] });
    expect(rows[0]!.submission).not.toHaveProperty('arabicaPercent');
  });

  it.each(['brewari-backup', 'remembrew-backup', 'coffee-beans-log-backup'])('takes a %s file', async (format) => {
    const { rows } = await parseBackup(backup([coffee()], { format }));
    expect(rows).toHaveLength(1);
  });

  it('says why a coffee cannot be uploaded', async () => {
    expect((await one({ roaster: ' ' })).errors).toEqual(['No roaster: the catalog only takes coffees of a roaster.']);
    expect((await one({ roaster: null })).submission).toBeUndefined();
    expect((await one({ name: 'x'.repeat(LIMITS.name + 1) })).errors[0]).toMatch(/^name:/);
    expect((await one({ roast_level: 'charcoal' })).errors[0]).toMatch(/^roastLevel:/);
    expect((await one({ sca_score: 42 })).errors[0]).toMatch(/^scaScore:/);
    expect((await one({}, [{ country_code: 'XX' }])).errors[0]).toMatch(/^origins\.0\.countryCode:/);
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
        coffee({ name: 'Coded', barcode: CODE }),
        coffee({ name: 'Other name', barcode: CODE }),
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
    [backup([], { version: 6 }), 'This backup is from a newer version of Brewari than this screen can read.'],
  ])('refuses %s', async (content, message) => {
    await expect(parseBackup(content)).rejects.toThrow(new BackupError(message));
  });
});

describe('parseBackup, version 5', () => {
  const oneV5 = async (change: Record<string, unknown>, tables: { origins?: Record<string, unknown>[]; packages?: Record<string, unknown>[] } = {}) => {
    const made = coffeeV5(change);
    const own = (rows: Record<string, unknown>[] = []) => rows.map((row) => ({ coffee_id: made.id, ...row }));
    const { rows } = await parseBackup(backupV5([made], { coffee_origins: own(tables.origins), coffee_packages: own(tables.packages) }));
    return rows[0]!;
  };

  it('builds every catalog field, and nothing personal', async () => {
    const row = await oneV5(
      {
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
        roaster_notes: '["Cherry","Cocoa"]',
        description: 'From the roaster.',
        product_url: 'https://example.com/kenya',
        source_url: 'https://example.com/not-this-one',
        importer: 'Example Importer',
        certifications: '["organic"]',
        photo_base64: PIXEL,
        photo_ext: '.png',
      },
      {
        origins: [
          { country_code: 'ET', position: 1, process: 'natural', varieties: '[]', percent: 40 },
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
      },
    );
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

  it('takes a coffee with almost nothing, and drops what the catalog does not take', async () => {
    const row = await oneV5({ arabica_percent: 0, decaf_method: 'swissWater' }, { origins: [{ country_code: null, process: 'washed', varieties: '[]' }] });
    expect(row).toMatchObject({ errors: [], barcode: '', mayBeOff: false });
    expect(row.submission).toMatchObject({ packages: [], origins: [], isDecaf: false });
    expect(row.submission).not.toHaveProperty('decafMethod');
    expect(row.submission).not.toHaveProperty('arabicaPercent');
  });

  it('gives a coffee the same id as an older backup, so nothing is imported twice', async () => {
    const same = { id: 7, name: 'Kenya AA', created_at: 1_700_000_000_000 };
    const old = await parseBackup(backup([coffee(same)]));
    const now = await parseBackup(backupV5([coffeeV5(same)]));
    expect(now.rows[0]!.submission!.id).toBe(old.rows[0]!.submission!.id);
  });

  it('marks a repeated code of any of the packages', async () => {
    const [first, second] = [coffeeV5(), coffeeV5()];
    const { rows } = await parseBackup(
      backupV5([first, second], {
        coffee_packages: [
          { coffee_id: first.id, form: 'wholeBean', weight_g: 250, barcode: null, position: 0 },
          { coffee_id: first.id, form: 'wholeBean', weight_g: 1000, barcode: CODE, position: 1 },
          { coffee_id: second.id, form: 'ground', weight_g: 250, barcode: CODE, position: 0 },
        ],
      }),
    );
    expect(rows.map((row) => row.repeats)).toEqual([undefined, first.name]);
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
