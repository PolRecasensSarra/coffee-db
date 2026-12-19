/** Look shared by the panel's screens: tables, file pickers that look like buttons, loading lines. */
import type { ReactNode } from 'react';
import { Icon, type IconName } from './icons.tsx';

/** A white, rounded box around a table that scrolls sideways on narrow screens. */
export const TABLE_BOX = 'overflow-x-auto rounded-xl border border-stone-200 bg-white shadow-xs';

export const TABLE =
  'w-full border-separate border-spacing-0 text-left text-sm [&_tbody_td]:border-b [&_tbody_td]:border-stone-100 [&_tbody_td]:px-4 [&_tbody_td]:py-3 [&_tbody_th]:border-b [&_tbody_th]:border-stone-100 [&_tbody_th]:px-4 [&_tbody_th]:py-2 [&_tbody_tr:hover]:bg-stone-50 [&_tbody_tr:last-child>*]:border-b-0 [&_thead_th]:border-b [&_thead_th]:border-stone-200 [&_thead_th]:bg-stone-50 [&_thead_th]:px-4 [&_thead_th]:py-2.5 [&_thead_th]:text-xs [&_thead_th]:font-semibold [&_thead_th]:whitespace-nowrap [&_thead_th]:text-stone-600';

/**
 * Below sm a table becomes a stacked list: no titles, each row a small grid
 * whose cells each screen places with max-sm:col-start-N / row-start-N.
 * Nothing changes from sm up.
 */
export const STACKED =
  'max-sm:block max-sm:min-w-0 max-sm:[&_thead]:sr-only max-sm:[&_tbody]:block max-sm:[&_tbody_tr]:grid max-sm:[&_tbody_tr]:items-center max-sm:[&_tbody_tr]:gap-x-3 max-sm:[&_tbody_tr]:gap-y-0.5 max-sm:[&_tbody_tr]:border-b max-sm:[&_tbody_tr]:border-stone-100 max-sm:[&_tbody_tr]:px-4 max-sm:[&_tbody_tr]:py-3 max-sm:[&_tbody_tr:last-child]:border-b-0 max-sm:[&_tbody_td]:block max-sm:[&_tbody_td]:border-0 max-sm:[&_tbody_td]:p-0 max-sm:[&_input[type=checkbox]]:size-5';

/** In a stacked row: the small grey second line. */
export const SECOND_LINE = 'max-sm:text-xs max-sm:text-stone-500';

/** A link to a coffee, roaster or user inside a list. */
export const ROW_LINK = 'font-medium text-stone-900 no-underline hover:text-brand-700 hover:underline dark:hover:text-brand-400';

/**
 * A file input dressed as a button. The input stays in the label (only
 * visually hidden), so the label still names it and the keyboard reaches it.
 */
export function FileButton({
  label,
  icon = 'upload',
  accept,
  disabled,
  onPick,
}: {
  label: string;
  icon?: IconName;
  accept: string;
  disabled: boolean;
  onPick: (file: File) => void;
}) {
  return (
    <label
      className={`inline-flex items-center justify-center gap-2 rounded-lg border border-stone-300 bg-white px-3.5 py-2 text-sm font-medium whitespace-nowrap text-stone-900 shadow-xs transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-brand-600 ${
        disabled ? 'cursor-not-allowed opacity-45' : 'cursor-pointer hover:border-stone-400 hover:bg-stone-50'
      }`}
    >
      <Icon name={icon} />
      {label}
      <input
        type="file"
        className="sr-only"
        accept={accept}
        disabled={disabled}
        onChange={(event) => {
          const file = event.target.files?.[0];
          // The same file can be picked again after an error.
          event.target.value = '';
          if (file !== undefined) onPick(file);
        }}
      />
    </label>
  );
}

export function Loading({ children = 'Loading…' }: { children?: ReactNode }) {
  return (
    <p role="status" className="flex items-center gap-2 text-sm text-stone-600">
      <span aria-hidden="true" className="size-3.5 animate-spin rounded-full border-2 border-stone-300 border-t-brand-700" />
      {children}
    </p>
  );
}
