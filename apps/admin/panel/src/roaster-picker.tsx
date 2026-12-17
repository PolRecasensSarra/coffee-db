/** A text field that finds a roaster as you type and picks one of the suggestions. */
import type { RoasterListItem } from '@coffee-db/data';
import { Combobox } from '@coffee-db/ui';
import { useEffect, useState } from 'react';
import { usePanel } from './panel.ts';

export interface PickedRoaster {
  id: string;
  name: string;
}

/** The roasters a suggestion list shows for a text. */
export function useFindRoasters() {
  const { client, handle } = usePanel();
  return (text: string): Promise<RoasterListItem[]> =>
    client.searchRoasters(text).then(
      ({ items }) => items.slice(0, 8),
      (error: unknown) => {
        handle(error);
        return [];
      },
    );
}

export function RoasterPicker({ label, value, onChange }: { label: string; value: PickedRoaster | undefined; onChange: (roaster: PickedRoaster | undefined) => void }) {
  const find = useFindRoasters();
  const [text, setText] = useState(value?.name ?? '');
  useEffect(() => setText(value?.name ?? ''), [value?.id, value?.name]);
  return (
    <Combobox<RoasterListItem>
      label={label}
      value={text}
      picked={value?.name}
      find={find}
      keyOf={(roaster) => roaster.id}
      onChange={(typed) => {
        setText(typed);
        if (typed === '' && value !== undefined) onChange(undefined);
      }}
      onBlur={() => setText(value?.name ?? '')}
      onPick={(roaster) => {
        setText(roaster.name);
        onChange({ id: roaster.id, name: roaster.name });
      }}
    >
      {(roaster) => roaster.name}
    </Combobox>
  );
}
