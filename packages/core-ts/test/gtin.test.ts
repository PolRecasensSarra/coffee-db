import { describe, expect, it } from 'vitest';
import { isCatalogBarcode, isValidGtin } from '../src/index.ts';
import { vectors } from './vectors.ts';

const { cases } = vectors<{ cases: { code: string; valid: boolean; catalog: boolean; note: string }[] }>('gtin.json');

describe('GTIN (schema/test-vectors/gtin.json)', () => {
  it.each(cases)('$code ($note)', ({ code, valid, catalog }) => {
    expect(isValidGtin(code)).toBe(valid);
    expect(isCatalogBarcode(code)).toBe(catalog);
  });
});
