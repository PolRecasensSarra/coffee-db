import { describe, expect, it } from 'vitest';
import { isUuidV7, newUuidV7, uuidV7Time } from '../src/index.ts';
import { vectors } from './vectors.ts';

const { cases } = vectors<{ cases: { id: string; valid: boolean; time?: number }[] }>('uuid-v7.json');

describe('UUID v7 (schema/test-vectors/uuid-v7.json)', () => {
  it.each(cases)('$id', ({ id, valid, time }) => {
    expect(isUuidV7(id)).toBe(valid);
    if (valid) expect(uuidV7Time(id)).toBe(time);
    else expect(() => uuidV7Time(id)).toThrow();
  });
});

describe('newUuidV7', () => {
  it('creates valid ids that carry the given time', () => {
    const id = newUuidV7(1765184007936);
    expect(isUuidV7(id)).toBe(true);
    expect(uuidV7Time(id)).toBe(1765184007936);
    expect(id.startsWith('019afd2a-6f00-7')).toBe(true);
  });

  it('uses the current time by default and never repeats', () => {
    const before = Date.now();
    const ids = Array.from({ length: 100 }, () => newUuidV7());
    expect(new Set(ids).size).toBe(100);
    for (const id of ids) {
      expect(uuidV7Time(id)).toBeGreaterThanOrEqual(before);
      expect(uuidV7Time(id)).toBeLessThanOrEqual(Date.now());
    }
  });
});
