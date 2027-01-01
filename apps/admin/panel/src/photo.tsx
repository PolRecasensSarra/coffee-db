/**
 * A coffee's photo: the pending one, or else the published front photo. Only
 * the admin may see a pending one, so it is fetched with the token and shown
 * from a `blob:` URL (never as HTML or SVG).
 */
import { AdminApiError, type AdminClient, type PhotoSide } from '@coffee-db/data';
import { useEffect, useState } from 'react';
import { publishedPhoto } from './export.ts';
import { usePanel } from './panel.ts';

/**
 * Publishing moves a photo out of the pending ones: then the front one is in
 * the published catalog. After a merge it may be there as the photo `of` the
 * other coffee, until the next publication.
 */
export async function photoOf(client: AdminClient, id: string, side: PhotoSide, of: string | null = null): Promise<Blob> {
  try {
    return await client.getPhoto(id, side);
  } catch (error) {
    if (side !== 'front' || !(error instanceof AdminApiError) || error.status !== 404) throw error;
    const published = (of === null ? null : await publishedPhoto(client, of)) ?? (await publishedPhoto(client, id));
    if (published === null) throw error;
    return published;
  }
}

interface PhotoProps {
  id: string;
  side: PhotoSide;
  present: boolean;
  /** The coffee whose photo this one took in a merge. */
  of?: string | null;
  version?: number;
}

export function Photo({ id, side, present, of = null, version = 0 }: PhotoProps) {
  const { client, handle } = usePanel();
  const [photo, setPhoto] = useState<{ url?: string; failed?: boolean }>({});
  useEffect(() => {
    if (!present) return;
    let url: string | undefined;
    let live = true;
    setPhoto({});
    photoOf(client, id, side, of).then(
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
  }, [client, id, side, present, of, version]);

  const box = 'flex aspect-[4/5] w-full items-center justify-center rounded-lg border border-dashed border-stone-300 bg-stone-50 p-2 text-center text-xs text-stone-500';
  if (!present) return <div className={box}>No {side} photo</div>;
  if (photo.failed === true) return <div className={box}>Photo unavailable</div>;
  if (photo.url === undefined) return <div className={box}>Loading…</div>;
  return <img className="aspect-[4/5] w-full rounded-lg border border-stone-200 bg-stone-50 object-contain" src={photo.url} alt={`${side} of the bag`} onError={() => setPhoto({ failed: true })} />;
}
