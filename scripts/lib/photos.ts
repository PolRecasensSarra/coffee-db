/**
 * Every photo is decoded and encoded again before anything is published
 * (Principle 3.2): only WebP comes in, and what goes out has no EXIF, no
 * metadata and nothing hidden after the image.
 */
import { readWebpInfo } from '@coffee-db/core-ts';
import sharp from 'sharp';

const MAIN_SIDE = 1200;
const THUMB_SIDE = 300;

function resize(bytes: Uint8Array, side: number): Promise<Buffer> {
  // sharp writes no metadata unless asked; `rotate` applies the orientation before it is lost.
  return sharp(bytes, { failOn: 'error', limitInputPixels: 40_000_000 })
    .rotate()
    .resize({ width: side, height: side, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 80 })
    .toBuffer();
}

export interface Encoded {
  main: Buffer;
  thumb: Buffer;
}

/** Null when it is not a WebP or cannot be decoded. */
export async function encodePhoto(bytes: Uint8Array): Promise<Encoded | null> {
  if (readWebpInfo(bytes) === null) return null;
  try {
    return { main: await resize(bytes, MAIN_SIDE), thumb: await resize(bytes, THUMB_SIDE) };
  } catch {
    return null;
  }
}
