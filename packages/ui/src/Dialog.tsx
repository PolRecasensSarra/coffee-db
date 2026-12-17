/** Modals on the native `<dialog>`: focus, Escape and the backdrop come from the browser. */
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Button, TextField } from './basics.tsx';

export function Dialog({ open, title, size = 'lg', onClose, children }: { open: boolean; title: string; size?: 'sm' | 'lg'; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const dialog = ref.current;
    if (!open || dialog === null) return;
    dialog.showModal();
    return () => dialog.close();
  }, [open]);
  if (!open) return null;
  return (
    <dialog
      ref={ref}
      aria-labelledby={id}
      className={`m-auto w-[calc(100%-2rem)] ${size === 'sm' ? 'max-w-md' : 'max-w-2xl'} rounded-2xl border border-stone-200 bg-white p-6 text-stone-900 shadow-2xl backdrop:bg-black/50 dark:backdrop:bg-black/70 backdrop:backdrop-blur-[2px]`}
      // Escape: the parent decides, so state and screen never disagree.
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <h2 id={id} className="mb-4 text-lg font-semibold tracking-tight">
        {title}
      </h2>
      {children}
    </dialog>
  );
}

export interface ConfirmDialogProps {
  open: boolean;
  title: string;
  confirmLabel: string;
  /** The other button; "Cancel" by default. */
  cancelLabel?: string;
  danger?: boolean;
  /** The user must type this word before confirming. */
  typeToConfirm?: string;
  /** Something in the dialog is still missing. */
  disabled?: boolean;
  onConfirm: () => void;
  onClose: () => void;
  children?: ReactNode;
}

export function ConfirmDialog(props: ConfirmDialogProps) {
  return (
    <Dialog open={props.open} title={props.title} onClose={props.onClose}>
      <ConfirmBody {...props} />
    </Dialog>
  );
}

/** Mounted only while open, so the typed word starts empty every time. */
function ConfirmBody({ confirmLabel, cancelLabel = 'Cancel', danger = false, typeToConfirm, disabled = false, onConfirm, onClose, children }: ConfirmDialogProps) {
  const [typed, setTyped] = useState('');
  const ready = !disabled && (typeToConfirm === undefined || typed === typeToConfirm);
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (ready) onConfirm();
      }}
    >
      {children}
      {typeToConfirm === undefined ? null : (
        <TextField label={`Type ${typeToConfirm} to confirm`} value={typed} autoComplete="off" onChange={(event) => setTyped(event.target.value)} />
      )}
      <div className="mt-2 flex justify-end gap-2 border-t border-stone-100 pt-4">
        <Button onClick={onClose}>{cancelLabel}</Button>
        <Button type="submit" variant={danger ? 'danger' : 'primary'} disabled={!ready}>
          {confirmLabel}
        </Button>
      </div>
    </form>
  );
}
