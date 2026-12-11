/**
 * A photo not published yet: only the admin may see it, so it is fetched with
 * the token and shown from a `blob:` URL (never as HTML or SVG).
 */
import type { PhotoSide } from '@coffee-db/data';
import { useEffect, useState } from 'react';
import { usePanel } from './panel.ts';

export function Photo({ id, side, present, version = 0 }: { id: string; side: PhotoSide; present: boolean; version?: number }) {
  const { client, handle } = usePanel();
  const [photo, setPhoto] = useState<{ url?: string; failed?: boolean }>({});
  useEffect(() => {
    if (!present) return;
    let url: string | undefined;
    let live = true;
    setPhoto({});
    client.getPhoto(id, side).then(
      (blob) => {
        if (!live) return;
        url = URL.createObjectURL(new Blob([blob], { type: 'image/webp' }));
        setPhoto({ url });
      },
      (error: unknown) => {
        // The review goes on without it.
        handle(error);
        if (live) setPhoto({ failed: true });
      },
    );
    return () => {
      live = false;
      if (url !== undefined) URL.revokeObjectURL(url);
    };
  }, [client, id, side, present, version]);

  const box = 'flex aspect-[4/5] w-full items-center justify-center rounded-lg border border-dashed border-stone-300 bg-stone-50 p-2 text-center text-xs text-stone-500';
  if (!present) return <div className={box}>No {side} photo</div>;
  if (photo.failed === true) return <div className={box}>Photo unavailable</div>;
  if (photo.url === undefined) return <div className={box}>Loading…</div>;
  return <img className="aspect-[4/5] w-full rounded-lg border border-stone-200 bg-stone-50 object-contain" src={photo.url} alt={`${side} of the bag`} onError={() => setPhoto({ failed: true })} />;
}
