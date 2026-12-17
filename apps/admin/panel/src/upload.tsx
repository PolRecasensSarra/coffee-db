/** Replaces one photo of an approved coffee: any common format, turned into the WebP the catalog takes. */
import { LIMITS } from '@coffee-db/core-ts';
import type { PhotoSide } from '@coffee-db/data';
import { toWebp } from './import/webp.ts';
import { FileButton } from './ui.tsx';

export const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_PICKED_BYTES = 15 * 1024 * 1024;

export function photoProblem(file: File): string | undefined {
  if (!PHOTO_TYPES.includes(file.type)) return 'Pick a JPG, PNG or WebP photo.';
  if (file.size > MAX_PICKED_BYTES) return 'The photo is too large (15 MB at most).';
  return undefined;
}

/** What to send: a small enough WebP as it is, anything else converted. `null` when it cannot be done. */
export async function photoToSend(file: File): Promise<Blob | null> {
  if (file.type === 'image/webp' && file.size <= LIMITS.photoBytes) return file;
  // A file the browser cannot read counts as one it cannot convert.
  return toWebp(file).catch(() => null);
}

export function PhotoUpload({ side, disabled, onPick }: { side: PhotoSide; disabled: boolean; onPick: (file: File) => void }) {
  return <FileButton label={`Replace ${side} photo`} accept={PHOTO_TYPES.join(',')} disabled={disabled} onPick={onPick} />;
}
