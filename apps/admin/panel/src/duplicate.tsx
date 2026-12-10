/** `409 duplicate`: which coffee already holds it, so the admin can fix that one first. */
import { AdminApiError } from '@coffee-db/data';
import { Notice } from '@coffee-db/ui';
import { href } from './router.ts';

export interface Duplicate {
  id: string;
  name: string;
  barcode: string | undefined;
}

export function duplicateOf(error: unknown): Duplicate | undefined {
  if (!(error instanceof AdminApiError) || error.code !== 'duplicate') return undefined;
  const existing = error.extra.existing as { id: string; name: string } | undefined;
  return existing === undefined ? undefined : { id: existing.id, name: existing.name, barcode: error.extra.barcode as string | undefined };
}

export function DuplicateNotice({ duplicate }: { duplicate: Duplicate }) {
  return (
    <Notice kind="error">
      {duplicate.barcode === undefined ? 'This coffee already exists: ' : `The barcode ${duplicate.barcode} belongs to `}
      <a className="underline" href={href('coffee', duplicate.id)}>
        {duplicate.name}
      </a>
      . Open it, remove the code there or merge them, and try again.
    </Notice>
  );
}
