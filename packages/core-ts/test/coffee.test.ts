import { describe, expect, it } from 'vitest';
import { coffeeSubmissionSchema } from '../src/index.ts';
import { vectors } from './vectors.ts';

type Json = Record<string, unknown>;
interface Case {
  name: string;
  patch?: Json;
  coffee?: Json;
  path?: string;
}
const { base, valid, invalid } = vectors<{ base: Json; valid: Case[]; invalid: Case[] }>('coffee.json');

/** The base coffee with the patch on top; null removes a key. */
function build(c: Case): Json {
  if (c.coffee) return c.coffee;
  const coffee: Json = { ...base, ...c.patch };
  for (const [key, value] of Object.entries(c.patch ?? {})) if (value === null) delete coffee[key];
  return coffee;
}

describe('coffee submission (schema/test-vectors/coffee.json)', () => {
  it.each(valid)('accepts: $name', (c) => {
    const result = coffeeSubmissionSchema.safeParse(build(c));
    expect(result.error?.issues).toBeUndefined();
  });

  it.each(invalid)('rejects: $name', (c) => {
    const result = coffeeSubmissionSchema.safeParse(build(c));
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.path.join('.'))).toContain(c.path);
  });

  it('fills defaults and trims text', () => {
    const coffee = coffeeSubmissionSchema.parse({
      id: '019afd2a-6f00-7000-8000-000000000003',
      name: '  Burundi  ',
      roaster: { name: ' Nomad Coffee ' },
      composition: 'singleOrigin',
    });
    expect(coffee).toEqual({
      id: '019afd2a-6f00-7000-8000-000000000003',
      name: 'Burundi',
      roaster: { name: 'Nomad Coffee' },
      packages: [],
      limitedEdition: false,
      discontinued: false,
      composition: 'singleOrigin',
      origins: [],
      bestFor: [],
      isDecaf: false,
      isSpecialty: false,
      roasterNotes: [],
      certifications: [],
      dismissedDuplicates: [],
    });
  });
});
