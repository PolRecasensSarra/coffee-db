/**
 * Photos sent by users (Principle 3.2): only WebP, recognised by its real
 * header (never by the file name or the declared type), with its size read
 * from the header. The Action re-encodes every photo before publishing, so
 * this only has to keep out what is not a WebP or is too big.
 */
export interface WebpInfo {
  width: number;
  height: number;
  /** `VP8 ` (lossy), `VP8L` (lossless) or `VP8X` (extended). */
  format: 'VP8 ' | 'VP8L' | 'VP8X';
}

export const PHOTO_MAX_SIDE = 1200;

function ascii(bytes: Uint8Array, start: number, length: number): string {
  return String.fromCharCode(...bytes.subarray(start, start + length));
}

function u16(bytes: Uint8Array, at: number): number {
  return (bytes[at] ?? 0) | ((bytes[at + 1] ?? 0) << 8);
}

function u24(bytes: Uint8Array, at: number): number {
  return u16(bytes, at) | ((bytes[at + 2] ?? 0) << 16);
}

function u32(bytes: Uint8Array, at: number): number {
  return (u24(bytes, at) | ((bytes[at + 3] ?? 0) << 24)) >>> 0;
}

/** Width, height and kind of a WebP file, or null when it is not one. */
export function readWebpInfo(bytes: Uint8Array): WebpInfo | null {
  if (bytes.length < 30) return null;
  if (ascii(bytes, 0, 4) !== 'RIFF' || ascii(bytes, 8, 4) !== 'WEBP') return null;
  // The RIFF size must describe exactly this file: nothing hidden after it.
  const riffSize = u32(bytes, 4);
  if (riffSize + 8 !== bytes.length) return null;
  const chunk = ascii(bytes, 12, 4);
  const chunkSize = u32(bytes, 16);
  if (chunkSize + 20 > bytes.length) return null;

  if (chunk === 'VP8 ') {
    // Frame tag (3 bytes), then the start code 9d 01 2a.
    if (bytes[23] !== 0x9d || bytes[24] !== 0x01 || bytes[25] !== 0x2a) return null;
    return { format: 'VP8 ', width: u16(bytes, 26) & 0x3fff, height: u16(bytes, 28) & 0x3fff };
  }
  if (chunk === 'VP8L') {
    if (bytes[20] !== 0x2f) return null;
    const bits = u32(bytes, 21);
    return { format: 'VP8L', width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
  }
  if (chunk === 'VP8X') {
    return { format: 'VP8X', width: u24(bytes, 24) + 1, height: u24(bytes, 27) + 1 };
  }
  return null;
}
