/** What can be done with the coffees ticked in Catalog, all at once (block A5). */
import { Button, ConfirmDialog, Notice } from '@coffee-db/ui';
import { useEffect, useState } from 'react';
import { useAction } from './action.ts';
import { DuplicateNotice, duplicateOf, type Duplicate } from './duplicate.tsx';
import { Icon, type IconName } from './icons.tsx';
import { usePanel } from './panel.ts';
import { RoasterPicker, type PickedRoaster } from './roaster-picker.tsx';

export const BATCH_MAX = 50;

export interface Ticked {
  id: string;
  discontinued: boolean;
}

type Asking = 'discontinue' | 'reactivate' | 'move' | 'delete' | 'restore';

const ACTION = 'h-8 gap-1.5 px-2.5 py-0 text-stone-700 hover:text-stone-900';
const DELETE = 'h-8 gap-1.5 px-2.5 py-0 text-red-700 hover:bg-red-50 hover:text-red-800 dark:text-red-400 dark:hover:text-red-300';

const coffees = (n: number) => (n === 1 ? '1 coffee' : `${n} coffees`);

/** The state the bar and its error messages share: they sit in different places of the screen. */
export function useBatch({ ticked, onDone, onFailed }: { ticked: Ticked[]; onDone: () => void; onFailed: () => void }) {
  const { toast, changed } = usePanel();
  const [asking, setAsking] = useState<Asking>();
  const [running, setRunning] = useState<Asking>();
  const [duplicate, setDuplicate] = useState<Duplicate>();
  const { busy, message, run } = useAction();
  const ids = ticked.map((coffee) => coffee.id);
  // What failed was about another selection.
  const selection = ids.join();
  const [failedFor, setFailedFor] = useState(selection);
  useEffect(() => setDuplicate(undefined), [selection]);

  /** `action` may answer what to say when it is done, instead of `done`. */
  const act = (what: Asking, action: () => Promise<unknown>, done: string) => {
    setAsking(undefined);
    setRunning(what);
    setDuplicate(undefined);
    setFailedFor(selection);
    run(async () => {
      let said: unknown;
      try {
        said = await action();
      } catch (error) {
        const found = duplicateOf(error);
        // The list may be what is old: ask for it again.
        onFailed();
        if (found === undefined) throw error;
        setDuplicate(found);
        return;
      }
      toast(typeof said === 'string' ? said : done);
      changed();
      onDone();
    });
  };
  return {
    ticked,
    ids,
    asking,
    setAsking,
    running: busy ? running : undefined,
    busy,
    act,
    duplicate,
    error: failedFor === selection ? message : undefined,
  };
}

export type Batch = ReturnType<typeof useBatch>;

export function BatchNotices({ batch }: { batch: Batch }) {
  return (
    <>
      {batch.duplicate === undefined ? null : <DuplicateNotice duplicate={batch.duplicate} />}
      {batch.error === undefined ? null : <Notice kind="error">{batch.error}</Notice>}
    </>
  );
}

const Separator = () => <span aria-hidden="true" className="mx-1 h-5 w-px bg-stone-200" />;

interface BatchBarProps {
  batch: Batch;
  /** Rejected or deleted: they can only come back. */
  gone: boolean;
  onClear: () => void;
}

export function BatchBar({ batch, gone, onClear }: BatchBarProps) {
  const { client } = usePanel();
  const [roaster, setRoaster] = useState<PickedRoaster>();
  const { ticked, ids, asking, setAsking, running, busy, act } = batch;
  const count = ids.length;
  const tooMany = count > BATCH_MAX;

  useEffect(() => {
    if (count === 0 || asking !== undefined) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector('dialog[open]') !== null) return;
      const field = event.target;
      // A ticked box keeps the focus, and Escape is expected to work from it.
      if (field instanceof HTMLTextAreaElement || field instanceof HTMLSelectElement) return;
      if (field instanceof HTMLInputElement && field.type !== 'checkbox') return;
      onClear();
    };
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [count, asking, onClear]);

  const button = (what: Asking, label: string, icon: IconName, className = ACTION) => (
    <Button
      variant="ghost"
      className={className}
      aria-label={label}
      title={tooMany ? `At most ${BATCH_MAX} at a time` : label}
      disabled={busy || tooMany}
      onClick={() => {
        setRoaster(undefined);
        setAsking(what);
      }}
    >
      {running === what ? (
        <span aria-hidden="true" className="size-4 animate-spin rounded-full border-2 border-stone-300 border-t-brand-700" />
      ) : (
        <Icon name={icon} />
      )}
      <span className="hidden sm:inline">{label}</span>
    </Button>
  );
  const mark = (what: 'discontinue' | 'reactivate') => {
    const discontinued = what === 'discontinue';
    act(what, () => client.batchEditCoffees(ids, { discontinued }), `${coffees(count)} ${discontinued ? 'discontinued' : 'reactivated'}.`);
  };
  const restore = async () => {
    const { barcodesTaken = [] } = await client.restoreCoffees(ids);
    return barcodesTaken.length === 0 ? undefined : `${coffees(count)} restored. Some barcodes now belong to another coffee.`;
  };
  const close = () => setAsking(undefined);

  return (
    <>
      {count === 0 ? null : (
        <div
          role="toolbar"
          aria-label="Selected coffees"
          className="sticky bottom-4 z-20 mx-auto flex w-fit max-w-full items-center gap-1 rounded-xl border border-stone-300 bg-white p-1.5 text-sm shadow-lg"
        >
          <div className="flex items-center gap-1 pl-2.5 font-medium whitespace-nowrap text-stone-900 tabular-nums">
            <span aria-live="polite" className={tooMany ? 'text-red-700 dark:text-red-400' : undefined}>
              {count} selected {tooMany ? <span className="font-normal">· max {BATCH_MAX}</span> : null}
            </span>
            <Button variant="ghost" className="size-7 p-0 text-stone-500 hover:text-stone-900" aria-label="Clear selection" title="Clear selection (Esc)" onClick={onClear}>
              <Icon name="x" />
            </Button>
          </div>
          <Separator />
          {gone ? (
            button('restore', 'Restore', 'restore')
          ) : (
            <>
              {ticked.some((coffee) => !coffee.discontinued) ? button('discontinue', 'Discontinue', 'archive') : null}
              {ticked.some((coffee) => coffee.discontinued) ? button('reactivate', 'Reactivate', 'restore') : null}
              {button('move', 'Change roaster', 'store')}
              <Separator />
              {button('delete', 'Delete', 'trash', DELETE)}
            </>
          )}
        </div>
      )}
      <ConfirmDialog open={asking === 'restore'} title={`Restore ${coffees(count)}?`} confirmLabel="Restore" onConfirm={() => act('restore', restore, `${coffees(count)} restored.`)} onClose={close}>
        <p className="text-sm text-stone-700">They go back to the catalog as approved.</p>
      </ConfirmDialog>
      <ConfirmDialog open={asking === 'discontinue'} title={`Discontinue ${coffees(count)}?`} confirmLabel="Discontinue" onConfirm={() => mark('discontinue')} onClose={close} />
      <ConfirmDialog open={asking === 'reactivate'} title={`Reactivate ${coffees(count)}?`} confirmLabel="Reactivate" onConfirm={() => mark('reactivate')} onClose={close} />
      <ConfirmDialog
        open={asking === 'move'}
        title={`Move ${coffees(count)} to another roaster?`}
        confirmLabel="Move"
        disabled={roaster === undefined}
        onConfirm={() => {
          if (roaster !== undefined) act('move', () => client.batchEditCoffees(ids, { roaster: roaster.id }), `${coffees(count)} moved to ${roaster.name}.`);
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
        onConfirm={() => act('delete', () => client.deleteCoffees(ids), `${coffees(count)} deleted.`)}
        onClose={close}
      >
        <p className="text-sm text-stone-700">They leave the catalog. You can restore them from the deleted ones.</p>
      </ConfirmDialog>
    </>
  );
}
