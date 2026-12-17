/** What can be done with the coffees ticked in Catalog, all at once (block A5). */
import { Button, ConfirmDialog, Notice } from '@coffee-db/ui';
import { useEffect, useState } from 'react';
import { DuplicateNotice, duplicateOf, type Duplicate } from './duplicate.tsx';
import { useAction } from './action.ts';
import { usePanel } from './panel.ts';
import { RoasterPicker, type PickedRoaster } from './roaster-picker.tsx';

export const BATCH_MAX = 50;

type Asking = 'mark' | 'unmark' | 'move' | 'delete';

const SMALL = 'px-2.5 py-1 text-xs';

const coffees = (n: number) => (n === 1 ? '1 coffee' : `${n} coffees`);

export function BatchBar({ ids, onClear, onDone, onFailed }: { ids: string[]; onClear: () => void; onDone: () => void; onFailed: () => void }) {
  const { client, toast, changed } = usePanel();
  const [asking, setAsking] = useState<Asking>();
  const [roaster, setRoaster] = useState<PickedRoaster>();
  const [duplicate, setDuplicate] = useState<Duplicate>();
  const { busy, message, run } = useAction();
  const count = ids.length;
  const tooMany = count > BATCH_MAX;
  // What failed was about another selection.
  const selection = ids.join();
  const [failedFor, setFailedFor] = useState(selection);
  useEffect(() => setDuplicate(undefined), [selection]);

  const ask = (what: Asking) => {
    setRoaster(undefined);
    setAsking(what);
  };
  const act = (action: () => Promise<unknown>, done: string) => {
    setAsking(undefined);
    setDuplicate(undefined);
    setFailedFor(selection);
    run(async () => {
      try {
        await action();
      } catch (error) {
        const found = duplicateOf(error);
        // The list may be what is old: ask for it again.
        onFailed();
        if (found === undefined) throw error;
        setDuplicate(found);
        return;
      }
      toast(done);
      changed();
      onDone();
    });
  };
  const mark = (discontinued: boolean) =>
    act(
      () => client.batchEditCoffees(ids, { discontinued }),
      `${coffees(count)} marked as ${discontinued ? '' : 'not '}discontinued.`,
    );
  const close = () => setAsking(undefined);

  return (
    <>
      {duplicate === undefined ? null : <DuplicateNotice duplicate={duplicate} />}
      {message === undefined || failedFor !== selection ? null : <Notice kind="error">{message}</Notice>}
      {count === 0 ? null : (
        <div className="sticky top-0 z-10 flex flex-wrap items-center gap-2 rounded-xl bg-stone-900 px-4 py-2 text-sm text-white shadow-lg dark:bg-stone-100 dark:text-stone-900">
          <span className="mr-2 font-semibold" aria-live="polite">
            {count} selected
          </span>
          <Button className={SMALL} disabled={busy || tooMany} onClick={() => ask('mark')}>
            Mark discontinued
          </Button>
          <Button className={SMALL} disabled={busy || tooMany} onClick={() => ask('unmark')}>
            Not discontinued
          </Button>
          <Button className={SMALL} disabled={busy || tooMany} onClick={() => ask('move')}>
            Change roaster
          </Button>
          <Button variant="dangerOutline" className={SMALL} disabled={busy || tooMany} onClick={() => ask('delete')}>
            Delete
          </Button>
          {tooMany ? <span>At most {BATCH_MAX} at a time.</span> : null}
          <button type="button" className="ml-auto cursor-pointer text-xs font-medium hover:underline" onClick={onClear}>
            ✕ Clear selection
          </button>
        </div>
      )}
      <ConfirmDialog open={asking === 'mark'} title={`Mark ${coffees(count)} as discontinued?`} confirmLabel="Mark" onConfirm={() => mark(true)} onClose={close} />
      <ConfirmDialog open={asking === 'unmark'} title={`Mark ${coffees(count)} as not discontinued?`} confirmLabel="Mark" onConfirm={() => mark(false)} onClose={close} />
      <ConfirmDialog
        open={asking === 'move'}
        title={`Move ${coffees(count)} to another roaster?`}
        confirmLabel="Move"
        disabled={roaster === undefined}
        onConfirm={() => {
          if (roaster !== undefined) act(() => client.batchEditCoffees(ids, { roaster: roaster.id }), `${coffees(count)} moved to ${roaster.name}.`);
        }}
        onClose={close}
      >
        {/* Room for the suggestions, which hang below the field. */}
        <div className="min-h-64">
          <RoasterPicker label="Roaster" value={roaster} onChange={setRoaster} />
        </div>
      </ConfirmDialog>
      <ConfirmDialog
        open={asking === 'delete'}
        title={`Delete ${coffees(count)}?`}
        danger
        confirmLabel="Delete"
        onConfirm={() => act(() => client.deleteCoffees(ids), `${coffees(count)} deleted.`)}
        onClose={close}
      >
        <p className="text-sm text-stone-700">They leave the catalog. You can restore each one from its page.</p>
      </ConfirmDialog>
    </>
  );
}
