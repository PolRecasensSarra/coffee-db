/**
 * The published files. The same content always gives the same bytes (sorted
 * keys, gzip without a date), so a run that is repeated changes nothing.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { gzipSync } from 'node:zlib';

export function stableJson(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) =>
    item !== null && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : 1)))
      : item,
  );
}

export const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

export function writeFile(path: string, content: Uint8Array | string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

export interface Written {
  bytes: number;
  sha256: string;
}

export const jsonGz = (value: unknown): Uint8Array => gzipSync(Buffer.from(stableJson(value)), { level: 9 });

export function writeJsonGz(path: string, value: unknown): Written {
  const bytes = jsonGz(value);
  writeFile(path, bytes);
  return { bytes: bytes.length, sha256: sha256(bytes) };
}

export function readJson<T>(path: string): T | null {
  return existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as T) : null;
}

/** Every file under a folder, as paths relative to it, with `/`. */
export function listFiles(folder: string): string[] {
  if (!existsSync(folder)) return [];
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(folder, join(entry.parentPath, entry.name)).replaceAll('\\', '/'))
    .sort();
}

/** Deletes the files of a folder that are not wanted any more, and the folders left empty. */
export function prune(folder: string, keep: ReadonlySet<string>): void {
  for (const file of listFiles(folder)) {
    if (keep.has(file)) continue;
    rmSync(join(folder, file));
    for (let parent = dirname(join(folder, file)); parent !== join(folder) && readdirSync(parent).length === 0; parent = dirname(parent)) {
      rmSync(parent, { recursive: true });
    }
  }
}
