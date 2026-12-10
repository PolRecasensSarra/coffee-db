import { describe, expect, it } from 'vitest';
import {
  SIMILAR_NAME_THRESHOLD,
  coffeeNameKey,
  findSimilar,
  componentsKey,
  dedupeKey,
  normalizeText,
  roasterNameKey,
  trigramSimilarity,
} from '../src/index.ts';
import { vectors } from './vectors.ts';

interface Vectors {
  text: { in: string; out: string }[];
  roaster: { in: string; out: string }[];
  coffee: { name: string; roaster: string; out: string }[];
  similarity: { a: string; b: string; similar: boolean }[];
}
const v = vectors<Vectors>('normalization.json');

describe('normalization (schema/test-vectors/normalization.json)', () => {
  it.each(v.text)('text "$in" → "$out"', ({ in: input, out }) => expect(normalizeText(input)).toBe(out));
  it.each(v.roaster)('roaster "$in" → "$out"', ({ in: input, out }) => expect(roasterNameKey(input)).toBe(out));
  it.each(v.coffee)('coffee "$name" of "$roaster" → "$out"', ({ name, roaster, out }) =>
    expect(coffeeNameKey(name, roaster)).toBe(out),
  );
  it.each(v.similarity)('"$a" ~ "$b": $similar', ({ a, b, similar }) =>
    expect(trigramSimilarity(a, b) >= SIMILAR_NAME_THRESHOLD).toBe(similar),
  );
});

describe('keys', () => {
  it('dedupe key is roaster id | name key', () => {
    expect(dedupeKey('r1', 'burundi')).toBe('r1|burundi');
  });

  it('a name of only punctuation stays empty (the API answers 400)', () => {
    expect(coffeeNameKey('!!!', 'Nomad')).toBe('');
    expect(roasterNameKey('...')).toBe('');
  });

  it('similarity is symmetric and 1 for equal texts', () => {
    expect(trigramSimilarity('a b', 'a b')).toBe(1);
    expect(trigramSimilarity('kenya', 'kenia')).toBe(trigramSimilarity('kenia', 'kenya'));
    expect(trigramSimilarity('', '')).toBe(1);
    expect(trigramSimilarity('', 'x')).toBe(0);
  });

  it('components compare as a set of country + process pairs, order ignored', () => {
    const a = componentsKey([{ countryCode: 'ET', process: 'washed' }, { countryCode: 'BR', process: 'natural' }]);
    const b = componentsKey([{ countryCode: 'BR', process: 'natural' }, { countryCode: 'ET', process: 'washed' }]);
    expect(a).toBe(b);
    expect(componentsKey([{ countryCode: 'ET' }])).toBe('ET:');
    expect(componentsKey([])).toBe('');
  });
});

describe('findSimilar (block 6.2)', () => {
  const candidates = [
    { id: 'a', name_key: 'guji natural lot 7', components: 'ET:natural' },
    { id: 'b', name_key: 'something else', components: 'CO:washed,BR:natural' },
    { id: 'c', name_key: 'another name', components: 'ET:natural' },
  ];

  it('finds by name first, then by the same components, marking the dismissed ones', () => {
    expect(findSimilar('guji natural lot 8', 'BR:natural,CO:washed', candidates, new Set(['b']), 10)).toEqual([
      { id: 'a', reason: 'name', dismissed: false },
      { id: 'b', reason: 'components', dismissed: true },
    ]);
  });

  it('no components means no match by components', () => {
    expect(findSimilar('zzz', '', [{ id: 'x', name_key: 'qqq', components: null }], new Set(), 10)).toEqual([]);
  });

  it('stops at the maximum', () => {
    expect(findSimilar('guji natural lot 8', 'ET:natural', candidates, new Set(), 1)).toHaveLength(1);
  });
});
