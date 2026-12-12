/**
 * The whole published catalog as one file that the Import screen reads
 * (block 13), e.g. to copy it from dev to prod. It holds what is published:
 * approved coffees with their front photo, not back photos nor pending ones.
 */
import { coffeesFileSchema, roastersFileSchema, versionFileSchema, type CoffeeSubmissionInput, type PublishedCoffee } from '@coffee-db/core-ts';
import type { AdminClient } from '@coffee-db/data';

export const CATALOG_FORMAT = 'remembrew-catalog';

export interface ExportedCoffee {
  coffee: CoffeeSubmissionInput;
  /** WebP, as published. */
  photo_base64?: string;
}

async function bytesOf(blob: Blob): Promise<Uint8Array> {
  const reader = new FileReader();
  return new Promise((resolve, reject) => {
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(new Error('The file could not be read.'));
    reader.readAsArrayBuffer(blob);
  });
}

/** The data files are gzip; a browser that already unzipped one is fine too. */
export async function json(blob: Blob): Promise<unknown> {
  let bytes = await bytesOf(blob);
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
    const stream = new Response(bytes as BodyInit).body!.pipeThrough(new DecompressionStream('gzip'));
    bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  }
  return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
}

function base64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

function submissionOf(published: PublishedCoffee, roaster: string): CoffeeSubmissionInput {
  // What the publisher adds is not part of what a coffee is.
  const left = new Set(['slug', 'roasterId', 'verified', 'updatedAt', 'photo']);
  const fields = Object.fromEntries(Object.entries(published).filter(([key]) => !left.has(key)));
  return { ...fields, roaster: { name: roaster } } as unknown as CoffeeSubmissionInput;
}

export async function exportCatalog(client: AdminClient, onProgress: (done: number, total: number) => void): Promise<{ file: Blob; count: number }> {
  const file = async (path: string) => json(await client.publishedFile(path));
  const version = versionFileSchema.parse(await file('data/version.json'));
  const roasters = new Map(roastersFileSchema.parse(await file(`data/${version.roasters.file}`)).roasters.map((r) => [r.id, r.name]));
  const published = coffeesFileSchema.parse(await file(`data/${version.full.file}`)).coffees.filter((coffee) => coffee.verified);
  const coffees: ExportedCoffee[] = [];
  // One photo at a time; a failure stops the export, so no file is ever partial.
  for (const coffee of published) {
    const entry: ExportedCoffee = { coffee: submissionOf(coffee, roasters.get(coffee.roasterId) ?? '') };
    if (coffee.photo !== undefined) entry.photo_base64 = base64(await bytesOf(await client.publishedFile(coffee.photo.front.slice(1))));
    coffees.push(entry);
    onProgress(coffees.length, published.length);
  }
  const content = JSON.stringify({ format: CATALOG_FORMAT, version: 1, publishedAt: version.publishedAt, coffees });
  return { file: new Blob([content], { type: 'application/json' }), count: coffees.length };
}

/** Where each published coffee's front photo is, read once a minute at most. */
const photoPaths = new WeakMap<AdminClient, { at: number; paths: Promise<ReadonlyMap<string, string>> }>();
const PATHS_FOR_MS = 60_000;

function publishedPaths(client: AdminClient): Promise<ReadonlyMap<string, string>> {
  const cached = photoPaths.get(client);
  if (cached !== undefined && Date.now() - cached.at < PATHS_FOR_MS) return cached.paths;
  const paths = (async () => {
    const file = async (path: string) => json(await client.publishedFile(path));
    const version = versionFileSchema.parse(await file('data/version.json'));
    const coffees = coffeesFileSchema.parse(await file(`data/${version.full.file}`)).coffees;
    return new Map(coffees.flatMap((coffee) => (coffee.photo === undefined ? [] : [[coffee.id, coffee.photo.front.slice(1)] as const])));
  })();
  // A failure is not kept: the next photo asks again.
  paths.catch(() => photoPaths.delete(client));
  photoPaths.set(client, { at: Date.now(), paths });
  return paths;
}

/**
 * A coffee's published front photo, or null if it has none. Publishing moves a
 * photo out of the pending ones, so the panel looks for it here after that.
 */
export async function publishedPhoto(client: AdminClient, id: string): Promise<Blob | null> {
  const path = (await publishedPaths(client)).get(id);
  return path === undefined ? null : client.publishedFile(path);
}

/** Saves a file made in the browser. */
export function download(file: Blob, name: string): void {
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}
