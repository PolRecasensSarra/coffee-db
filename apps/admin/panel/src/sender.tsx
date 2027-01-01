/** Who sent something, as a link to their card; the account may be gone. */
import { shortUid } from './format.ts';
import { href } from './router.ts';

export function Sender({ uid }: { uid: string | null }) {
  if (uid === null) return <>deleted account</>;
  return (
    <a className="font-mono hover:underline" href={href('users', uid)} title={uid}>
      {shortUid(uid)}
    </a>
  );
}
