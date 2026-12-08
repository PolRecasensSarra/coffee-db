/**
 * Turns schema/catalog.json into TypeScript with literal types (plan 4.1), so
 * Zod and the types of the API, webs and scripts come from the same file the
 * app generates its Dart from. Keys starting with `$` are comments.
 */

export const GENERATED_PATH = 'src/generated/catalog.ts';

function withoutComments(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutComments);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([key]) => !key.startsWith('$'))
        .map(([key, inner]) => [key, withoutComments(inner)]),
    );
  }
  return value;
}

export function renderCatalog(json: string): string {
  const data = withoutComments(JSON.parse(json));
  return [
    '// Generated from schema/catalog.json by `pnpm --filter @coffee-db/core-ts generate`.',
    '// Do not edit: change catalog.json and generate again.',
    `export const catalog = ${JSON.stringify(data, null, 2)} as const;`,
    '',
  ].join('\n');
}
