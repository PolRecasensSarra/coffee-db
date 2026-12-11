/**
 * A photo of the backup as the catalog takes it: WebP, at most 1,200 px on
 * the longer side and 120 KB. Drawing it on a canvas also drops its EXIF
 * (`publish.yml` re-encodes it again anyway).
 */
import { LIMITS, PHOTO_MAX_SIDE } from '@coffee-db/core-ts';
import type { BackupPhoto } from './parse.ts';

const QUALITIES = [0.85, 0.75, 0.65, 0.5];

export interface Canvas {
  width: number;
  height: number;
  getContext(kind: '2d'): { drawImage(image: never, x: number, y: number, width: number, height: number): void } | null;
  toBlob(done: (blob: Blob | null) => void, type: string, quality: number): void;
}

export interface ImageTools {
  decode(blob: Blob): Promise<{ width: number; height: number; close?(): void }>;
  canvas(): Canvas;
}

export const browserImageTools: ImageTools = {
  decode: (blob) => createImageBitmap(blob),
  canvas: () => document.createElement('canvas') as unknown as Canvas,
};

export function photoBlob(photo: BackupPhoto): Blob {
  const binary = atob(photo.base64);
  return new Blob([Uint8Array.from(binary, (ch) => ch.charCodeAt(0))], { type: photo.type });
}

/** `null` when it cannot be made small enough, or this browser cannot make WebP. */
export async function toWebp(source: Blob, tools: ImageTools = browserImageTools): Promise<Blob | null> {
  const image = await tools.decode(source);
  try {
    const scale = Math.min(1, PHOTO_MAX_SIDE / Math.max(image.width, image.height));
    const canvas = tools.canvas();
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    const context = canvas.getContext('2d');
    if (context === null) return null;
    context.drawImage(image as never, 0, 0, canvas.width, canvas.height);
    for (const quality of QUALITIES) {
      const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/webp', quality));
      if (blob === null || blob.type !== 'image/webp') return null;
      if (blob.size <= LIMITS.photoBytes) return blob;
    }
    return null;
  } finally {
    image.close?.();
  }
}
