import { readFileSync } from 'node:fs';

/** Reads one file of schema/test-vectors (shared with the app). */
export function vectors<T>(name: string): T {
  return JSON.parse(readFileSync(new URL(`../../../schema/test-vectors/${name}`, import.meta.url), 'utf8')) as T;
}
