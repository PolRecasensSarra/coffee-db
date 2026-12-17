/** Rejecting a coffee (block A13): one click on a reason rejects it; the note goes to its author too. */
import { REJECT_NOTE_MAX, REJECT_REASONS, type RejectReason } from '@coffee-db/core-ts';
import { Button, Dialog, TextArea } from '@coffee-db/ui';
import { useRef, useState } from 'react';

export type Rejection = { reason: RejectReason; note?: string };

export function RejectDialog({ open, onReject, onClose }: { open: boolean; onReject: (why: Rejection) => void; onClose: () => void }) {
  return (
    <Dialog open={open} size="sm" title="Reject this coffee?" onClose={onClose}>
      <RejectBody onReject={onReject} onClose={onClose} />
    </Dialog>
  );
}

/** Mounted only while open, so the note starts empty every time. */
function RejectBody({ onReject, onClose }: { onReject: (why: Rejection) => void; onClose: () => void }) {
  const [note, setNote] = useState('');
  const [missing, setMissing] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);

  const reject = (reason: RejectReason) => {
    const text = note.trim();
    if (reason === 'other' && text === '') {
      setMissing(true);
      field.current?.focus();
      return;
    }
    onReject(text === '' ? { reason } : { reason, note: text });
  };

  return (
    <div className="flex flex-col gap-4">
      <p className="-mt-2 text-sm text-stone-600">Its author gets an email with the reason.</p>
      <div className="flex flex-col gap-1">
        <TextArea
          ref={field}
          label="Note for the author (optional)"
          maxLength={REJECT_NOTE_MAX}
          value={note}
          error={missing && note.trim() === '' ? 'Write a note for “Other”.' : undefined}
          onChange={(event) => setNote(event.target.value)}
        />
        <p aria-hidden="true" className="text-right text-xs text-stone-500">
          {note.length} / {REJECT_NOTE_MAX}
        </p>
      </div>
      <div className="flex flex-col gap-2">
        {REJECT_REASONS.filter((reason) => reason.code !== 'other').map((reason) => (
          <Button key={reason.code} variant="dangerOutline" className="w-full" onClick={() => reject(reason.code)}>
            {reason.label}
          </Button>
        ))}
        <Button className="w-full" onClick={() => reject('other')}>
          Other…
        </Button>
      </div>
      <div className="flex justify-end">
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
