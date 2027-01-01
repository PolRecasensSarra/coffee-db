/** A coffee the admin adds, approved at once. Its id is the key that makes retrying safe. */
import { newUuidV7 } from '@coffee-db/core-ts';
import { AdminApiError, type PhotoSide } from '@coffee-db/data';
import { Button, CoffeeForm, Notice, PageHeader, Section } from '@coffee-db/ui';
import { useEffect, useRef, useState } from 'react';
import { useAction } from '../action.ts';
import { DuplicateNotice, duplicateOf, type Duplicate } from '../duplicate.tsx';
import { Icon } from '../icons.tsx';
import { useLeaveGuard } from '../leave-guard.tsx';
import { usePanel } from '../panel.ts';
import { PhotoDrop } from '../photo-drop.tsx';
import { useFindRoasters } from '../roaster-picker.tsx';
import { go, href } from '../router.ts';
import { photoProblem, photoToSend } from '../upload.tsx';

const FORM = 'coffee-form';
const SIDES = [
  ['front', 'Front'],
  ['back', 'Back'],
] as const;

export function NewCoffee() {
  const { client, handle, toast } = usePanel();
  const [id] = useState(() => newUuidV7(Date.now()));
  const [duplicate, setDuplicate] = useState<Duplicate>();
  const [refused, setRefused] = useState<string[]>([]);
  const [files, setFiles] = useState<Partial<Record<PhotoSide, File>>>({});
  const [photoError, setPhotoError] = useState<string>();
  const [dirty, setDirty] = useState(false);
  const guard = useLeaveGuard(dirty || Object.values(files).some((file) => file !== undefined), { text: 'This coffee has not been created yet.' });
  const findRoasters = useFindRoasters();
  /** Left meanwhile: the coffee and its photos are still saved, but the admin stays where they went. */
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);
  const { busy, message, run } = useAction((error) => {
    setDuplicate(duplicateOf(error));
    if (error instanceof AdminApiError) setRefused((error.extra.fields as string[] | undefined) ?? []);
  });

  const pick = (side: PhotoSide, file: File | undefined) => {
    const problem = file === undefined ? undefined : photoProblem(file);
    setPhotoError(problem);
    if (problem === undefined) setFiles((now) => ({ ...now, [side]: file }));
  };

  /** One at a time: each one needs the version the one before it left. A failure does not undo the coffee. */
  const sendPhotos = async (coffeeId: string, updatedAt: number) => {
    let at = updatedAt;
    for (const [side] of SIDES) {
      const file = files[side];
      if (file === undefined) continue;
      try {
        const photo = await photoToSend(file);
        if (photo === null) toast('This photo could not be made small enough. Try another one.');
        else at = (await client.putPhoto(coffeeId, side, photo, at)).updatedAt;
      } catch (error) {
        toast(handle(error));
      }
    }
  };

  const create = (
    <Button type="submit" form={FORM} variant="primary" disabled={busy}>
      <Icon name="plus" />
      Create coffee
    </Button>
  );
  const error = photoError ?? message;

  return (
    <>
      <nav aria-label="Breadcrumb" className="-mb-2 flex items-center gap-1.5 text-sm text-stone-600">
        <a href={href('catalog')}>Catalog</a>
        <Icon name="right" className="size-3.5" />
        <span>New coffee</span>
      </nav>
      <PageHeader title="New coffee" actions={<span className="hidden sm:contents">{create}</span>} />
      {duplicate !== undefined ? <DuplicateNotice duplicate={duplicate} /> : error === undefined ? null : <Notice kind="error">{error}</Notice>}
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,3fr)_minmax(0,1fr)]">
        <div className="min-w-0">
          <CoffeeForm
            formId={FORM}
            defaultValues={{ id }}
            errors={refused}
            findRoasters={findRoasters}
            onDirtyChange={setDirty}
            hiddenFields={['discontinued']}
            onSubmit={(coffee) => {
              if (busy) return;
              setDuplicate(undefined);
              setRefused([]);
              run(async () => {
                const saved = await client.createCoffee(coffee);
                guard.release();
                await sendPhotos(saved.id, saved.updatedAt);
                if (open.current) go('coffee', saved.id);
              });
            }}
          />
        </div>
        <div className="flex min-w-0 flex-col gap-5 xl:sticky xl:top-20">
          <Section title="Photos">
            <div className="grid grid-cols-2 gap-3">
              {SIDES.map(([side, label]) => (
                <PhotoDrop key={side} label={label} file={files[side]} disabled={busy} onPick={(file) => pick(side, file)} />
              ))}
            </div>
          </Section>
          <div className="sm:hidden">{create}</div>
        </div>
      </div>
      {guard.dialog}
    </>
  );
}
