/** This coffee next to a similar one, with the differences marked, and the merge dialog. */
import type { CoffeeDetail, MergeRequest } from '@coffee-db/data';
import { Button, Dialog, Notice, toValues } from '@coffee-db/ui';
import { useState } from 'react';
import { Photo } from '../photo.tsx';
import { FIELDS, FIELD_KEYS, defaultsOf, mergeRequest, show, type Choice } from '../merge.ts';

export function CompareTable({ source, target }: { source: CoffeeDetail; target: CoffeeDetail }) {
  const mine = toValues(defaultsOf(source));
  const theirs = toValues(defaultsOf(target));
  return (
    <table className="w-full table-fixed border-separate border-spacing-0 text-left text-xs [&_td]:border-b [&_td]:border-stone-100 [&_td]:px-2 [&_td]:py-1.5 [&_th]:border-b [&_th]:border-stone-100 [&_th]:px-2 [&_th]:py-1.5">
      <thead>
        <tr className="text-stone-500">
          <th className="w-28">Field</th>
          <th>This one</th>
          <th>Other</th>
        </tr>
      </thead>
      <tbody>
        {FIELD_KEYS.map((key) => {
          const differs = show(mine, key) !== show(theirs, key);
          return (
            <tr key={key} data-differs={differs} className={`align-top ${differs ? 'bg-amber-50 text-amber-950 dark:text-amber-400' : ''}`}>
              <th scope="row" className="font-medium">
                {FIELDS[key]}
              </th>
              <td className="break-words">{show(mine, key)}</td>
              <td className="break-words">{show(theirs, key)}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export function MergeDialog(props: {
  open: boolean;
  source: CoffeeDetail;
  target: CoffeeDetail;
  onMerge: (request: MergeRequest) => void;
  onClose: () => void;
}) {
  return (
    <Dialog open={props.open} title={`Merge into “${props.target.coffee.name}”`} onClose={props.onClose}>
      <MergeBody {...props} />
    </Dialog>
  );
}

function MergeBody({ source, target, onMerge, onClose }: Parameters<typeof MergeDialog>[0]) {
  const [choices, setChoices] = useState<Partial<Record<(typeof FIELD_KEYS)[number], Choice>>>({});
  const [frontPhoto, setFrontPhoto] = useState<'into' | 'from'>('into');
  const [invalid, setInvalid] = useState<string[]>([]);
  const mine = toValues(defaultsOf(source));
  const theirs = toValues(defaultsOf(target));
  const differing = FIELD_KEYS.filter((key) => show(mine, key) !== show(theirs, key));

  const merge = () => {
    const request = mergeRequest(source, target, choices);
    if ('invalid' in request) setInvalid(request.invalid);
    else onMerge(frontPhoto === 'from' ? { ...request, frontPhoto } : request);
  };

  return (
    <div className="flex flex-col gap-4 text-sm">
      <p className="text-stone-600">The coffee under review disappears into the other one. Choose what stays.</p>
      {source.coffee.hasFrontPhoto && target.coffee.hasFrontPhoto ? (
        <fieldset className="rounded-lg border border-stone-200 p-3">
          <legend className="px-1 font-semibold">Photo</legend>
          <div className="flex gap-6">
            {(
              [
                ['into', 'Other', target.coffee],
                ['from', 'This one', source.coffee],
              ] as const
            ).map(([choice, text, coffee]) => (
              <label key={choice} className="flex w-32 cursor-pointer flex-col gap-2">
                <span className="flex gap-2">
                  <input type="radio" name="frontPhoto" checked={frontPhoto === choice} onChange={() => setFrontPhoto(choice)} />
                  {text}
                </span>
                <Photo id={coffee.id} side="front" present of={coffee.frontPhotoOf} />
              </label>
            ))}
          </div>
        </fieldset>
      ) : null}
      {differing.map((key) => {
        const options: [Choice, string][] = [
          ['other', show(theirs, key)],
          ['this', show(mine, key)],
          ...(key === 'packages' ? ([['both', 'Both lists']] as [Choice, string][]) : []),
        ];
        return (
          <fieldset key={key} className="flex flex-col gap-1.5 rounded-lg border border-stone-200 p-3">
            <legend className="px-1 font-semibold">{FIELDS[key]}</legend>
            {options.map(([choice, text]) => (
              <label key={choice} className="flex gap-2 break-all">
                <input
                  type="radio"
                  name={key}
                  checked={(choices[key] ?? (key === 'packages' ? 'both' : 'other')) === choice}
                  onChange={() => setChoices({ ...choices, [key]: choice })}
                />
                <span>
                  {choice === 'this' ? 'This one: ' : choice === 'other' ? 'Other: ' : ''}
                  {text === '' ? '(empty)' : text}
                </span>
              </label>
            ))}
          </fieldset>
        );
      })}
      {invalid.length === 0 ? null : <Notice kind="error">That mix is not valid: {invalid.join(', ')}</Notice>}
      <div className="mt-2 flex justify-end gap-2 border-t border-stone-100 pt-4">
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="danger" onClick={merge}>
          Merge
        </Button>
      </div>
    </div>
  );
}
