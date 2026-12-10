import { describe, expect, it } from 'vitest';
import { readWebpInfo } from '../src/index.ts';

/** A real 1×1 lossless WebP. */
const REAL = Uint8Array.from(atob('UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA=='), (c) => c.charCodeAt(0));

function riff(chunk: string, payload: number[]): Uint8Array {
  const body = [...'WEBP'].map((c) => c.charCodeAt(0));
  const size = payload.length;
  const chunkHead = [...chunk].map((c) => c.charCodeAt(0)).concat([size & 255, (size >> 8) & 255, 0, 0]);
  const all = body.concat(chunkHead, payload);
  const riffSize = all.length;
  return Uint8Array.from([...'RIFF'].map((c) => c.charCodeAt(0)).concat([riffSize & 255, (riffSize >> 8) & 255, 0, 0], all));
}

describe('readWebpInfo', () => {
  it('reads a real lossless WebP', () => {
    expect(readWebpInfo(REAL)).toEqual({ format: 'VP8L', width: 1, height: 1 });
  });

  it('reads lossy (VP8) sizes', () => {
    const payload = [0, 0, 0, 0x9d, 0x01, 0x2a, 800 & 255, 800 >> 8, 600 & 255, 600 >> 8, 0, 0];
    expect(readWebpInfo(riff('VP8 ', payload))).toEqual({ format: 'VP8 ', width: 800, height: 600 });
  });

  it('reads extended (VP8X) sizes', () => {
    const w = 1199;
    const h = 1599;
    const payload = [0, 0, 0, 0, w & 255, (w >> 8) & 255, 0, h & 255, (h >> 8) & 255, 0];
    expect(readWebpInfo(riff('VP8X', payload))).toEqual({ format: 'VP8X', width: 1200, height: 1600 });
  });

  it.each([
    ['a PNG', Uint8Array.from([0x89, 0x50, 0x4e, 0x47, ...new Array(40).fill(0)])],
    ['an SVG', new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')],
    ['a WebP with extra bytes after it', Uint8Array.from([...REAL, 0x3c, 0x3f])],
    ['a truncated WebP', REAL.subarray(0, 28)],
    ['an unknown chunk', riff('ABCD', new Array(12).fill(0))],
    ['a VP8 without start code', riff('VP8 ', new Array(12).fill(0))],
    ['a VP8L without signature', riff('VP8L', new Array(12).fill(0))],
    ['empty', new Uint8Array()],
  ])('rejects %s', (_name, bytes) => {
    expect(readWebpInfo(bytes)).toBeNull();
  });
});
