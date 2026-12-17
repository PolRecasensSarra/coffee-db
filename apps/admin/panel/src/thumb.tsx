/**
 * The small front photo in front of each coffee of the Catalog list. A
 * published coffee's photo comes from the published thumbnail; one not
 * published yet, from the admin API. Each one is fetched once per session and
 * only when its row is on screen.
 */
import type { AdminClient } from '@coffee-db/data';
import { versionFileSchema, coffeesFileSchema } from '@coffee-db/core-ts';
import { useEffect, useRef, useState } from 'react';
import { json as readJson } from './export.ts';
import { Icon } from './icons.tsx';

/** Coffee id → path of its published thumbnail, read once from the published catalog. */
export function publishedThumbs(client: AdminClient): Promise<Map<string, string>> {
  // The data files are gzip.
  const json = async (path: string) => readJson(await client.publishedFile(path));
  return (async () => {
    const version = versionFileSchema.parse(await json('data/version.json'));
    const { coffees } = coffeesFileSchema.parse(await json(`data/${version.full.file}`));
    return new Map(coffees.flatMap((coffee) => (coffee.photo === undefined ? [] : [[coffee.id, coffee.photo.thumb.replace(/^\//, '')] as const])));
  })().catch(() => new Map<string, string>());
}

/** `id:updatedAt` → blob URL, kept while the panel is open (a few KB each). */
const loaded = new Map<string, Promise<string | null>>();

function load(client: AdminClient, thumbs: Promise<Map<string, string>>, id: string, version: number): Promise<string | null> {
  const key = `${id}:${String(version)}`;
  let url = loaded.get(key);
  if (url === undefined) {
    url = (async () => {
      const path = (await thumbs).get(id);
      const bytes = path === undefined ? await client.getPhoto(id, 'front') : await client.publishedFile(path);
      return URL.createObjectURL(new Blob([bytes], { type: 'image/webp' }));
    })().catch(() => null);
    loaded.set(key, url);
  }
  return url;
}

const BOX = 'flex shrink-0 items-center justify-center overflow-hidden rounded-md border';

export function Thumb({ client, thumbs, id, version, present, square = false, small = false }: { client: AdminClient; thumbs: Promise<Map<string, string>>; id: string; version: number; present: boolean; square?: boolean; small?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const [url, setUrl] = useState<string | null>();
  useEffect(() => {
    if (!present) return;
    let live = true;
    const start = () => void load(client, thumbs, id, version).then((found) => live && setUrl(found));
    const element = box.current;
    if (typeof IntersectionObserver === 'undefined' || element === null) {
      start();
      return () => {
        live = false;
      };
    }
    const watcher = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        watcher.disconnect();
        start();
      }
    });
    watcher.observe(element);
    return () => {
      live = false;
      watcher.disconnect();
    };
  }, [client, thumbs, id, version, present]);

  const size = `${BOX} ${small ? 'size-8' : square ? 'size-10' : 'h-10 w-8'}`;
  // Catalog's table: an empty dashed box says there is no photo.
  if ((square || small) && !present) return <div ref={box} className={`${size} border-dashed border-stone-300 dark:border-stone-600`} />;
  if (present && typeof url === 'string')
    return (
      <div ref={box} className={`${size} border-stone-200 bg-stone-50`}>
        <img className="size-full object-cover" src={url} alt="" />
      </div>
    );
  return (
    <div ref={box} className={`${size} ${present && url === undefined ? 'border-stone-200 bg-stone-100' : 'border-dashed border-stone-300 bg-stone-50 text-stone-400'}`}>
      {present && url === undefined ? null : <Icon name="cup" className="size-4" />}
    </div>
  );
}
