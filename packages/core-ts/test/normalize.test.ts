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
  type Similar,
  type SimilarCandidate,
} from '../src/index.ts';
import { vectors } from './vectors.ts';

interface Vectors {
  text: { in: string; out: string }[];
  roaster: { in: string; out: string }[];
  coffee: { name: string; roaster: string; out: string }[];
  similarity: { a: string; b: string; similar: boolean }[];
  components: { in: { countryCode: string; process?: string | null }[]; out: string }[];
  findSimilar: {
    nameKey: string;
    components: string;
    candidates: SimilarCandidate[];
    dismissed: string[];
    max: number;
    out: Similar[];
  }[];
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
  it.each(v.components)('components $out', ({ in: origins, out }) => expect(componentsKey(origins)).toBe(out));
  it.each(v.findSimilar)('findSimilar "$nameKey" (max $max)', (c) =>
    expect(findSimilar(c.nameKey, c.components, c.candidates, new Set(c.dismissed), c.max)).toEqual(c.out),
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
});
