/**
 * Every field a client may send for a coffee, checked with the same schema as
 * the API. It does not know about the API: the caller sends what `onSubmit`
 * gives. To load other values, remount it with another `key`.
 */
import { zodResolver } from '@hookform/resolvers/zod';
import { COUNTRY_CODES, catalog, coffeeSubmissionSchema, type CoffeeSubmission, type EnumName } from '@coffee-db/core-ts';
import { useEffect, type ReactNode } from 'react';
import { useController, useFieldArray, useForm, useWatch, type Control, type FieldErrors, type Resolver } from 'react-hook-form';
import { Button, Notice, Section, Select, TextArea, TextField, type Option } from './basics.tsx';
import { Chip } from './Chip.tsx';
import { Combobox } from './Combobox.tsx';
import { Glyph } from './glyph.tsx';
import { Segmented } from './Segmented.tsx';
import { Switch } from './Switch.tsx';
import { TagInput } from './TagInput.tsx';
import { emptyOrigin, emptyPackage, toSubmission, toValues, type CoffeeFormDefaults, type CoffeeValues } from './coffeeValues.ts';

export interface CoffeeFormProps {
  defaultValues: CoffeeFormDefaults;
  onSubmit: (coffee: CoffeeSubmission) => void;
  /** So that buttons outside the form can submit it (`<button form={formId}>`). */
  formId?: string;
  /** Names of fields that cannot change. */
  readOnlyFields?: readonly (keyof CoffeeValues)[];
  /** Fields the server refused (the `fields` of a 400). */
  errors?: readonly string[];
  onDirtyChange?: (dirty: boolean) => void;
  /** With it, the roaster field suggests roasters while typing. */
  findRoasters?: (text: string) => Promise<RoasterSuggestion[]>;
  hiddenFields?: readonly (keyof CoffeeValues)[];
  children?: ReactNode;
}

export interface RoasterSuggestion {
  id: string;
  name: string;
  countryCode: string | null;
}

const options = (name: EnumName): Option[] => catalog.enums[name].map((entry) => ({ value: entry.value, label: entry.label }));
export const countryName = new Map<string, string>(catalog.countries.map((country) => [country.code, country.name]));
export const countries: Option[] = COUNTRY_CODES.map((code) => ({ value: code, label: countryName.get(code) ?? code })).sort((a, b) =>
  a.label.localeCompare(b.label),
);
/** Roasters are anywhere, not only where coffee grows. */
const regionNames = new Intl.DisplayNames(['en'], { type: 'region' });
const anyCountry = (code: string) => countryName.get(code) ?? regionNames.of(code) ?? code;
/** The same lists and labels, for Catalog's filters. */
export const processes: Option[] = options('process');
export const roastLevels: Option[] = options('roastLevel');

function at(errors: FieldErrors<CoffeeValues>, path: string): string | undefined {
  let node: unknown = errors;
  for (const part of path.split('.')) node = (node as Record<string, unknown> | undefined)?.[part];
  const message = (node as { message?: unknown } | undefined)?.message;
  return typeof message === 'string' ? message : undefined;
}

/** Schema paths to form paths: the form types lists and the roaster as one text. */
function resolverFor(defaults: CoffeeFormDefaults): Resolver<CoffeeValues, unknown, CoffeeSubmission> {
  const schema = zodResolver(coffeeSubmissionSchema) as unknown as Resolver<Record<string, unknown>, unknown, CoffeeSubmission>;
  return async (values, context, resolverOptions) => {
    const result = await schema(toSubmission(values, defaults), context, resolverOptions as never);
    if (Object.keys(result.errors).length === 0) return result as never;
    const errors: Record<string, unknown> = { ...result.errors };
    if (errors.roaster !== undefined) {
      const roaster = errors.roaster as { name?: { message?: string }; message?: string };
      errors.roasterName = { type: 'schema', message: roaster.name?.message ?? roaster.message ?? 'Check this field' };
      delete errors.roaster;
    }
    return { values: {}, errors: errors as FieldErrors<CoffeeValues> };
  };
}

type FormControl = Control<CoffeeValues, unknown, CoffeeSubmission>;

function Tags({ control, name, ...props }: { control: FormControl; name: 'roasterNotes' | `origins.${number}.varieties`; label: string; placeholder: string; error: string | undefined; readOnly: boolean }) {
  const { field } = useController({ control, name });
  return <TagInput value={field.value} onChange={field.onChange} {...props} />;
}

const ADD = 'self-start text-brand-800! dark:text-brand-400!';

export function CoffeeForm({ defaultValues, onSubmit, formId, readOnlyFields = [], errors: refused = [], onDirtyChange, findRoasters, hiddenFields = [], children }: CoffeeFormProps) {
  const form = useForm<CoffeeValues, unknown, CoffeeSubmission>({
    defaultValues: toValues(defaultValues),
    resolver: resolverFor(defaultValues),
  });
  const { register, control, formState } = form;
  const origins = useFieldArray({ control, name: 'origins' });
  const packages = useFieldArray({ control, name: 'packages' });
  const dirty = formState.isDirty;
  const { field: roaster } = useController({ control, name: 'roasterName' });
  const { field: roasterId } = useController({ control, name: 'roasterId' });
  const { field: composition } = useController({ control, name: 'composition' });
  const blend = composition.value === 'blend';
  const mixed = useWatch({ control, name: 'species' }) === 'arabicaRobusta';
  const decaf = useWatch({ control, name: 'isDecaf' });
  useEffect(() => onDirtyChange?.(dirty), [dirty, onDirtyChange]);

  const refusedPaths = new Set(refused.map((path) => (path.startsWith('roaster') && !path.startsWith('roasterNotes') ? 'roasterName' : path)));
  const error = (path: string) => at(formState.errors, path) ?? (refusedPaths.has(path) ? 'Check this field' : undefined);
  const field = (path: string, name: keyof CoffeeValues = path as keyof CoffeeValues) => ({
    error: error(path),
    readOnly: readOnlyFields.includes(name),
  });
  const locked = (name: keyof CoffeeValues) => readOnlyFields.includes(name);
  // A locked list or checkbox: a disabled fieldset keeps its value in the form.
  const input = (name: Parameters<typeof register>[0]) => register(name);
  const rootError = at(formState.errors, 'origins.root') ?? at(formState.errors, 'origins') ?? at(formState.errors, 'decafMethod');

  const chips = (name: 'bestFor' | 'certifications', legend: string) => (
    <fieldset disabled={locked(name)} className="min-w-0">
      <legend className="mb-1.5 text-sm font-medium text-stone-700">{legend}</legend>
      <div className="flex flex-wrap gap-2">
        {options(name === 'bestFor' ? 'bestFor' : 'certification').map((option) => (
          <Chip key={option.value} label={option.label} value={option.value} {...input(name)} />
        ))}
      </div>
    </fieldset>
  );

  const toggle = (label: string, name: 'limitedEdition' | 'discontinued' | 'isSpecialty' | 'isDecaf') =>
    hiddenFields.includes(name) ? null : (
      <fieldset disabled={locked(name)} className="flex h-[38px] items-center">
        <Switch label={label} {...input(name)} />
      </fieldset>
    );

  const chooseComposition = (value: string) => {
    composition.onChange(value);
    if (value === 'blend') {
      if (origins.fields.length < 2 && !locked('origins')) origins.append(emptyOrigin(), { shouldFocus: false });
    } else {
      // Percent is hidden for a single origin: it must not be sent unseen.
      origins.fields.forEach((_, i) => form.setValue(`origins.${i}.percent`, '', { shouldDirty: true }));
    }
  };

  const roasterField = {
    label: 'Roaster',
    ...field('roasterName'),
    ref: roaster.ref,
    name: roaster.name,
    value: roaster.value,
    onBlur: roaster.onBlur,
  };
  const typeRoaster = (text: string) => {
    roaster.onChange(text);
    roasterId.onChange('');
  };

  const species = input('species');

  return (
    <form id={formId} noValidate className="flex flex-col gap-5" onSubmit={(event) => void form.handleSubmit(onSubmit)(event)}>
      {Object.keys(formState.errors).length > 0 || refused.length > 0 ? (
        <Notice kind="error">
          Some fields need attention. {rootError ?? ''} {refused.join(', ')}
        </Notice>
      ) : null}
      <Section title="Basics">
        <div className="grid gap-3 sm:grid-cols-2">
          <TextField label="Name" {...field('name')} {...input('name')} />
          {findRoasters === undefined ? (
            <TextField {...roasterField} onChange={(event) => typeRoaster(event.target.value)} />
          ) : (
            <Combobox<RoasterSuggestion>
              {...roasterField}
              onChange={typeRoaster}
              find={findRoasters}
              picked={roasterId.value === '' ? undefined : roaster.value}
              keyOf={(found) => found.id}
              optionClassName="flex items-center gap-2 px-3 py-2 text-stone-800 aria-selected:bg-brand-50 aria-selected:font-medium aria-selected:text-stone-900"
              onPick={(found) => {
                roaster.onChange(found.name);
                roasterId.onChange(found.id);
              }}
            >
              {(found) => (
                <>
                  <Glyph name="store" className="size-4 shrink-0 text-stone-500" />
                  <span className="min-w-0 break-words">{found.name}</span>
                  <span className="ml-auto text-xs font-normal text-stone-500">{found.countryCode === null ? '' : anyCountry(found.countryCode)}</span>
                </>
              )}
            </Combobox>
          )}
          <TextField label="Product URL" {...field('productUrl')} {...input('productUrl')} />
          <TextField label="Edition" placeholder="2026 harvest" {...field('edition')} {...input('edition')} />
        </div>
        <TextArea label="Description" {...field('description')} {...input('description')} />
        <div className="flex flex-wrap items-center gap-x-8 gap-y-2">
          {toggle('Limited edition', 'limitedEdition')}
          {toggle('Discontinued', 'discontinued')}
        </div>
      </Section>

      <Section
        title="Origin"
        actions={
          <fieldset disabled={locked('composition')} className="flex">
            <Segmented label="Composition" options={options('composition').map((o) => [o.value, o.label] as const)} value={composition.value} onChange={chooseComposition} />
          </fieldset>
        }
      >
        <fieldset disabled={locked('origins')} className="flex min-w-0 flex-col gap-3">
          {origins.fields.map((origin, i) => {
            const f = (key: string) => field(`origins.${i}.${key}`, 'origins');
            return (
              <div key={origin.id} role="group" aria-label={`Origin ${i + 1}`} className="grid gap-3 rounded-xl border border-stone-200 bg-stone-50/70 p-3 sm:grid-cols-3">
                {origins.fields.length > 1 ? (
                  <div className="-mb-3 flex justify-end sm:col-span-3">
                    <Button variant="ghost" aria-label="Remove origin" className="px-2.5!" onClick={() => origins.remove(i)}>
                      <Glyph name="trash" />
                    </Button>
                  </div>
                ) : null}
                <Select label="Country" empty="—" options={countries} error={error(`origins.${i}.countryCode`)} {...input(`origins.${i}.countryCode`)} />
                <TextField label="Region" {...f('region')} {...input(`origins.${i}.region`)} />
                <Select label="Process" empty="—" options={options('process')} error={error(`origins.${i}.process`)} {...input(`origins.${i}.process`)} />
                <TextField label="Producer" {...f('producer')} {...input(`origins.${i}.producer`)} />
                <TextField label="Washing station" {...f('washingStation')} {...input(`origins.${i}.washingStation`)} />
                <div className="grid grid-cols-2 gap-2">
                  <TextField label="Altitude min" inputMode="numeric" {...f('altitudeMin')} {...input(`origins.${i}.altitudeMin`)} />
                  <TextField label="max" aria-label="Altitude max" inputMode="numeric" {...f('altitudeMax')} {...input(`origins.${i}.altitudeMax`)} />
                </div>
                <div className="min-w-0 sm:col-span-2">
                  <Tags control={control} name={`origins.${i}.varieties`} label="Varieties" placeholder="Add variety…" {...f('varieties')} />
                </div>
                <TextField label="Harvest" {...f('harvest')} {...input(`origins.${i}.harvest`)} />
                <TextField label="Process detail" {...f('processDetail')} {...input(`origins.${i}.processDetail`)} />
                {blend ? <TextField label="Percent" inputMode="numeric" {...f('percent')} {...input(`origins.${i}.percent`)} /> : null}
              </div>
            );
          })}
          {blend ? (
            <Button variant="ghost" className={ADD} onClick={() => origins.append(emptyOrigin())}>
              <Glyph name="plus" />
              Add origin
            </Button>
          ) : null}
        </fieldset>
      </Section>

      <Section title="Profile">
        <div className="grid gap-3 sm:grid-cols-3">
          <fieldset disabled={locked('roastLevel')}>
            <Select label="Roast level" empty="—" options={options('roastLevel')} error={error('roastLevel')} {...input('roastLevel')} />
          </fieldset>
          <fieldset disabled={locked('species')}>
            <Select
              label="Species"
              empty="—"
              options={options('species')}
              error={error('species')}
              {...species}
              onChange={(event) => {
                void species.onChange(event);
                if (event.target.value !== 'arabicaRobusta') form.setValue('arabicaPercent', '', { shouldDirty: true });
              }}
            />
          </fieldset>
          <TextField label="Importer" {...field('importer')} {...input('importer')} />
          {mixed ? <TextField label="Arabica %" inputMode="numeric" {...field('arabicaPercent')} {...input('arabicaPercent')} /> : null}
        </div>
        <Tags control={control} name="roasterNotes" label="Roaster notes" placeholder="Add note…" {...field('roasterNotes')} />
        <div className="flex flex-wrap items-end gap-x-8 gap-y-3">
          {toggle('Specialty', 'isSpecialty')}
          <div className="w-32">
            <TextField label="SCA score" inputMode="decimal" {...field('scaScore')} {...input('scaScore')} />
          </div>
          {toggle('Decaf', 'isDecaf')}
          {decaf ? (
            <fieldset disabled={locked('decafMethod')} className="w-56 max-w-full">
              <Select label="Decaf method" empty="—" options={options('decafMethod')} error={error('decafMethod')} {...input('decafMethod')} />
            </fieldset>
          ) : null}
        </div>
        {chips('bestFor', 'Best for')}
        {chips('certifications', 'Certifications')}
      </Section>

      <Section title="Formats">
        <fieldset disabled={locked('packages')} className="flex min-w-0 flex-col gap-3 sm:gap-2">
          {packages.fields.map((pack, i) => (
            <div
              key={pack.id}
              role="group"
              aria-label={`Format ${i + 1}`}
              className={`grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-end gap-3 rounded-xl border border-stone-200 bg-stone-50/70 p-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,2fr)_auto] sm:border-0 sm:bg-transparent sm:p-0 ${i === 0 ? '' : 'sm:[&_label]:sr-only'}`}
            >
              <TextField label="Weight (g)" inputMode="numeric" error={error(`packages.${i}.weightG`)} {...input(`packages.${i}.weightG`)} />
              <Select label="Form" options={options('form')} error={error(`packages.${i}.form`)} {...input(`packages.${i}.form`)} />
              <div className="order-last col-span-3 sm:order-none sm:col-span-1">
                <TextField label="Barcode" inputMode="numeric" error={error(`packages.${i}.barcode`)} {...input(`packages.${i}.barcode`)} />
              </div>
              <Button variant="ghost" aria-label="Remove format" className="px-2.5!" onClick={() => packages.remove(i)}>
                <Glyph name="trash" />
              </Button>
            </div>
          ))}
          <Button variant="ghost" className={ADD} onClick={() => packages.append(emptyPackage())}>
            <Glyph name="plus" />
            Add format
          </Button>
        </fieldset>
      </Section>
      {children}
    </form>
  );
}
