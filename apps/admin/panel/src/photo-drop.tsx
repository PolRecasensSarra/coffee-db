/** A box to choose or drop one photo of a coffee that does not exist yet, showing what was chosen. */
import { useEffect, useState } from 'react';
import { Icon } from './icons.tsx';
import { PHOTO_TYPES } from './upload.tsx';

export function PhotoDrop({ label, file, disabled, onPick }: { label: string; file: File | undefined; disabled: boolean; onPick: (file: File | undefined) => void }) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (file === undefined) return;
    const made = URL.createObjectURL(file);
    setUrl(made);
    return () => {
      URL.revokeObjectURL(made);
      setUrl(undefined);
    };
  }, [file]);

  return (
    <div className="relative min-w-0">
      <label
        className="relative flex aspect-[4/5] cursor-pointer flex-col items-center justify-center gap-2 overflow-hidden rounded-xl border-2 border-dashed border-stone-300 bg-stone-50 text-stone-500 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-brand-600"
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => {
          event.preventDefault();
          const dropped = event.dataTransfer.files[0];
          if (dropped !== undefined && !disabled) onPick(dropped);
        }}
      >
        <input
          type="file"
          className="sr-only"
          accept={PHOTO_TYPES.join(',')}
          disabled={disabled}
          aria-label={`${label} photo`}
          onChange={(event) => {
            const picked = event.target.files?.[0];
            // So that the same file can be chosen again after removing it.
            event.target.value = '';
            if (picked !== undefined) onPick(picked);
          }}
        />
        {url === undefined ? (
          <>
            <Icon name="image" className="size-6" />
            <span className="text-sm font-medium text-stone-700">{label}</span>
          </>
        ) : (
          <img src={url} alt="" className="size-full rounded-lg object-cover" />
        )}
      </label>
      {file === undefined ? null : (
        <button
          type="button"
          aria-label={`Remove ${label.toLowerCase()} photo`}
          disabled={disabled}
          onClick={() => onPick(undefined)}
          className="absolute top-1.5 right-1.5 cursor-pointer rounded-full border border-stone-300 bg-white p-1 text-stone-700 shadow-xs hover:bg-stone-50"
        >
          <Icon name="x" className="size-3.5" />
        </button>
      )}
    </div>
  );
}
