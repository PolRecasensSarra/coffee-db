/** Replaces one photo of an approved coffee with a WebP, checked before sending it. */
import { LIMITS } from '@coffee-db/core-ts';
import type { PhotoSide } from '@coffee-db/data';
import { FileButton } from './ui.tsx';

export function photoProblem(file: File): string | undefined {
  if (file.type !== 'image/webp') return 'The photo must be a WebP file.';
  if (file.size > LIMITS.photoBytes) return `The photo is too large: at most ${Math.floor(LIMITS.photoBytes / 1024)} KB.`;
  return undefined;
}

export function PhotoUpload({ side, disabled, onPick }: { side: PhotoSide; disabled: boolean; onPick: (file: File) => void }) {
  return <FileButton label={`Replace ${side} photo`} accept="image/webp" disabled={disabled} onPick={onPick} />;
}
