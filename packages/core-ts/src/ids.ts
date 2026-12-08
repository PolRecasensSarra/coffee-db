/**
 * UUID v7 (RFC 9562), the ids of the catalog (plan Part 0-B). Lower case only,
 * so one id has one spelling everywhere.
 */
export const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function isUuidV7(id: string): boolean {
  return UUID_V7.test(id);
}

/** Milliseconds since 1970 (UTC) stored in the first 48 bits of a UUID v7. */
export function uuidV7Time(id: string): number {
  if (!isUuidV7(id)) throw new Error('Not a UUID v7');
  return parseInt(id.slice(0, 8) + id.slice(9, 13), 16);
}

/** A new UUID v7 for `now` (milliseconds), with random bits from Web Crypto. */
export function newUuidV7(now: number = Date.now()): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const time = now.toString(16).padStart(12, '0').slice(-12);
  for (let i = 0; i < 6; i++) bytes[i] = parseInt(time.slice(i * 2, i * 2 + 2), 16);
  bytes[6] = 0x70 | (bytes[6]! & 0x0f);
  bytes[8] = 0x80 | (bytes[8]! & 0x3f);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
