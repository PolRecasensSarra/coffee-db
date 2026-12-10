/** Replaces one photo of an approved coffee with a WebP, checked before sending it. */
import { LIMITS } from '@coffee-db/core-ts';
import type { PhotoSide } from '@coffee-db/data';

export function photoProblem(file: File): string | undefined {
  if (file.type !== 'image/webp') return 'The photo must be a WebP file.';
  if (file.size > LIMITS.photoBytes) return `The photo is too large: at most ${Math.floor(LIMITS.photoBytes / 1024)} KB.`;
  return undefined;
}

export function PhotoUpload({ side, disabled, onPick }: { side: PhotoSide; disabled: boolean; onPick: (file: File) => void }) {
  return (
    <label className="flex flex-col gap-1 text-xs text-stone-600">
      Replace {side} photo
      <input
        type="file"
        accept="image/webp"
        disabled={disabled}
        onChange={(event) => {
          const file = event.target.files?.[0];
          // The same file can be picked again after an error.
          event.target.value = '';
          if (file !== undefined) onPick(file);
        }}
      />
    </label>
  );
}
