import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GENERATED_PATH, renderCatalog } from '../src/codegen.ts';
import {
  COUNTRY_CODES,
  FLAVOR_DESCRIPTORS,
  LIMITS,
  SCHEMA_VERSION,
  STATES,
  catalog,
  enumLabel,
  enumValues,
  type EnumName,
} from '../src/index.ts';

const json = readFileSync(new URL('../../../schema/catalog.json', import.meta.url), 'utf8');

const unique = (list: readonly string[]) => new Set(list).size === list.length;

describe('generated code', () => {
  it('is up to date with schema/catalog.json (run `pnpm --filter @coffee-db/core-ts generate`)', () => {
    // Git may check the file out with CRLF on Windows; only the content counts.
    const current = readFileSync(new URL(`../${GENERATED_PATH}`, import.meta.url), 'utf8');
    expect(current.replaceAll('\r\n', '\n')).toBe(renderCatalog(json.replaceAll('\r\n', '\n')));
  });

  it('leaves out $comment keys at every level', () => {
    const rendered = renderCatalog('{"$comment":"x","a":[{"$c":1,"b":2}],"c":{"$d":true,"e":null}}');
    expect(rendered).not.toContain('$');
    expect(rendered).toContain('"b": 2');
    expect(rendered).toContain('"e": null');
  });
});

describe('catalog.json', () => {
  it('has a positive integer schema version', () => {
    expect(Number.isInteger(SCHEMA_VERSION) && SCHEMA_VERSION >= 1).toBe(true);
  });

  it('has unique camelCase values and non-empty labels in every enum', () => {
    for (const name of Object.keys(catalog.enums) as EnumName[]) {
      const values = enumValues(name);
      expect(values.length, name).toBeGreaterThan(0);
      expect(unique(values), name).toBe(true);
      for (const value of values) {
        expect(value, name).toMatch(/^[a-z][A-Za-z0-9]*$/);
        expect(enumLabel(name, value)?.length, `${name}.${value}`).toBeGreaterThan(0);
      }
    }
  });

  it('gives no label to an unknown value', () => {
    expect(enumLabel('form', 'wholeBean')).toBe('Whole bean');
    expect(enumLabel('form', 'capsule')).toBeUndefined();
  });

  it('keeps "other" for the lists where the app falls back to it', () => {
    for (const name of ['process', 'species', 'decafMethod'] as const) {
      expect(enumValues(name)).toContain('other');
    }
  });

  it('has unique ISO country codes on a known continent', () => {
    expect(unique(COUNTRY_CODES)).toBe(true);
    const continents = enumValues('continent') as readonly string[];
    for (const country of catalog.countries) {
      expect(country.code).toMatch(/^[A-Z]{2}$/);
      expect(country.name.length).toBeGreaterThan(0);
      expect(continents).toContain(country.continent);
    }
  });

  it('has unique varieties', () => {
    expect(unique(catalog.varieties.map((v) => v.toLowerCase()))).toBe(true);
    for (const variety of catalog.varieties) expect(variety.length).toBeLessThanOrEqual(LIMITS.listItem);
  });

  it('has a flavor wheel with colors and descriptors that fit a roaster note', () => {
    const all = catalog.flavorWheel.flatMap((c) => c.descriptors.map((d) => d.toLowerCase()));
    expect(unique(all)).toBe(true);
    expect(FLAVOR_DESCRIPTORS.size).toBe(all.length);
    expect(FLAVOR_DESCRIPTORS.has('red fruits')).toBe(true);
    expect(unique(catalog.flavorWheel.map((c) => c.value))).toBe(true);
    for (const category of catalog.flavorWheel) {
      expect(category.color).toMatch(/^#[0-9A-F]{6}$/);
      for (const d of category.descriptors) expect(d.length).toBeLessThanOrEqual(LIMITS.listItem);
    }
  });

  it('has unique fixed states and positive limits', () => {
    for (const [name, list] of Object.entries(STATES)) expect(unique(list), name).toBe(true);
    for (const [name, limit] of Object.entries(LIMITS)) expect(Number.isInteger(limit) && limit > 0, name).toBe(true);
  });
});
