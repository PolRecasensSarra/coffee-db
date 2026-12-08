// Writes src/generated/catalog.ts from schema/catalog.json.
// Usage: pnpm --filter @coffee-db/core-ts generate
import { readFileSync, writeFileSync } from 'node:fs';
import { GENERATED_PATH, renderCatalog } from '../src/codegen.ts';

const json = readFileSync(new URL('../../../schema/catalog.json', import.meta.url), 'utf8');
writeFileSync(new URL(`../${GENERATED_PATH}`, import.meta.url), renderCatalog(json));
console.log(`Wrote ${GENERATED_PATH}`);
