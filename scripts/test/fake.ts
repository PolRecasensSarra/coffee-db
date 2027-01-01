/** A tiny D1 behind the shapes of /v1/internal/*, for the publisher's tests. */
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import type { PublishedCoffee, VersionFile } from '@coffee-db/core-ts';
import sharp from 'sharp';
import type { Api, ApiState, PendingPhoto } from '../lib/api.ts';

export const id = (n: number) => `0199bbbb-0000-7000-8000-${String(n).padStart(12, '0')}`;
export const ROASTER = '0199aaaa-0000-7000-8000-000000000001';

type Row = Record<string, unknown> & { id: string; updated_at: number };

export function coffee(n: number, change: Record<string, unknown> = {}): Row {
  return {
    id: id(n),
    name: `Coffee ${n}`,
    roaster_id: ROASTER,
    slug: null,
    description: 'Nice',
    product_url: 'https://example.com/c',
    has_front_photo: 0,
    has_back_photo: 0,
    composition: 'singleOrigin',
    status: 'approved',
    merged_into: null,
    dedupe_key: `${ROASTER}|coffee ${n}`,
    created_by: 'author',
    updated_at: 1000 + n,
    origins: [],
    packages: [],
    barcodes: [],
    ...change,
  };
}

/** What the publisher posts, as far as the tests look at it. */
export interface Body {
  version: number;
  cursor: { coffees: string; roasters: string };
  until: number;
  startedAt: number;
  slugs: Array<{ id: string; slug: string }>;
  photos: Array<{ id: string; side: string }>;
}

export class FakeApi implements Api {
  coffees = new Map<string, Row>();
  roasters = new Map<string, Row>();
  photos: PendingPhoto[] = [];
  popular: string[] = [];
  posts: Array<{ path: string; body: Body }> = [];
  state: ApiState = {
    catalogVersion: 0,
    publishCursor: { coffees: '', roasters: '' },
    lastChangeAt: null,
    lastPublishAt: null,
    deletedRoasters: [],
    deletedCoffees: [],
    backups: [],
    schemaVersion: 6,
  };

  constructor() {
    this.roasters.set(ROASTER, { id: ROASTER, name: 'Nómada Coffee', status: 'approved', updated_at: 500 });
  }

  put(...rows: Row[]) {
    for (const row of rows) this.coffees.set(row.id, row);
  }

  async get<T>(path: string): Promise<T> {
    const url = new URL(path, 'https://api.test');
    if (url.pathname.endsWith('/state')) return structuredClone(this.state) as T;
    if (url.pathname.endsWith('/popular')) return { ids: [...this.popular] } as T;
    if (url.pathname.endsWith('/photos')) {
      const ids = (url.searchParams.get('ids') ?? '').split(',');
      return { items: this.photos.filter((p) => ids.includes(p.id)) } as T;
    }
    const table = url.searchParams.get('kind') === 'coffees' ? this.coffees : this.roasters;
    const [after = -1, last = ''] = (url.searchParams.get('cursor') || '-1_').split('_');
    const until = Number(url.searchParams.get('until'));
    const limit = Number(url.searchParams.get('limit'));
    const rows = [...table.values()]
      .filter((r) => r.updated_at < until && (r.updated_at > Number(after) || (r.updated_at === Number(after) && r.id > String(last))))
      .sort((a, b) => a.updated_at - b.updated_at || a.id.localeCompare(b.id))
      .slice(0, limit);
    const end = rows.at(-1);
    return structuredClone({
      items: rows,
      cursor: end === undefined ? (url.searchParams.get('cursor') ?? '') : `${end.updated_at}_${end.id}`,
      more: rows.length === limit,
    }) as T;
  }

  /** `publish/complete` as the real route: cursor, version, slugs, photos. */
  async post<T>(path: string, sent: unknown): Promise<T> {
    const body = sent as Body;
    this.posts.push({ path, body });
    if (path.endsWith('/publish/complete')) {
      this.state.catalogVersion = body.version;
      this.state.publishCursor = body.cursor;
      this.state.lastPublishAt = body.until;
      for (const { id: key, slug } of body.slugs) {
        const row = this.coffees.get(key);
        if (row !== undefined) row.slug = slug;
      }
      this.photos = this.photos.filter((p) => !body.photos.some((done) => done.id === p.id && done.side === p.side));
    }
    return {} as T;
  }
}

export const folder = () => mkdtempSync(join(tmpdir(), 'publish-'));

/** The coffees of a published file, loosely typed: the tests check them with the schemas. */
export function readGz(assets: string, file: string) {
  return JSON.parse(gunzipSync(readFileSync(join(assets, 'data', file))).toString()) as { coffees: PublishedCoffee[] } & Record<string, unknown>;
}

export const readVersion = (assets: string) => JSON.parse(readFileSync(join(assets, 'data', 'version.json'), 'utf8')) as VersionFile;

/** A real WebP with EXIF, as base64. */
export async function webp(width = 1600, height = 800): Promise<string> {
  const bytes = await sharp({ create: { width, height, channels: 3, background: '#a52' } })
    .withExif({ IFD0: { Copyright: 'someone' } })
    .webp()
    .toBuffer();
  return bytes.toString('base64');
}
