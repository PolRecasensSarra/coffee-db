/** A coffee the admin adds, approved at once. Its id is the key that makes retrying safe. */
import { newUuidV7 } from '@coffee-db/core-ts';
import { AdminApiError } from '@coffee-db/data';
import { Button, CoffeeForm, Notice } from '@coffee-db/ui';
import { useState } from 'react';
import { useAction } from '../action.ts';
import { DuplicateNotice, duplicateOf, type Duplicate } from '../duplicate.tsx';
import { usePanel } from '../panel.ts';
import { go } from '../router.ts';

export function NewCoffee() {
  const { client } = usePanel();
  const [id] = useState(() => newUuidV7(Date.now()));
  const [duplicate, setDuplicate] = useState<Duplicate>();
  const [refused, setRefused] = useState<string[]>([]);
  const { busy, message, run } = useAction((error) => {
    setDuplicate(duplicateOf(error));
    if (error instanceof AdminApiError) setRefused((error.extra.fields as string[] | undefined) ?? []);
  });
  return (
    <>
      <h2 className="text-lg font-semibold">New coffee</h2>
      {duplicate !== undefined ? <DuplicateNotice duplicate={duplicate} /> : message === undefined ? null : <Notice kind="error">{message}</Notice>}
      <CoffeeForm
        defaultValues={{ id }}
        errors={refused}
        onSubmit={(coffee) => {
          setDuplicate(undefined);
          setRefused([]);
          run(async () => {
            const saved = await client.createCoffee(coffee);
            go('coffee', saved.id);
          });
        }}
      >
        <Button type="submit" variant="primary" className="self-start" disabled={busy}>
          Create approved coffee
        </Button>
      </CoffeeForm>
    </>
  );
}
