/**
 * Every field a client may send for a coffee, checked with the same schema as
 * the API. It does not know about the API: the caller sends what `onSubmit`
 * gives. To load other values, remount it with another `key`.
 */
import { zodResolver } from '@hookform/resolvers/zod';
import { COUNTRY_CODES, catalog, coffeeSubmissionSchema, type CoffeeSubmission, type EnumName } from '@coffee-db/core-ts';
import { useEffect, type ReactNode } from 'react';
import { useFieldArray, useForm, type FieldErrors, type Resolver } from 'react-hook-form';
import { Button, Checkbox, Notice, Select, TextArea, TextField, type Option } from './basics.tsx';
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
  children?: ReactNode;
}

const options = (name: EnumName): Option[] => catalog.enums[name].map((entry) => ({ value: entry.value, label: entry.label }));
export const countryName = new Map<string, string>(catalog.countries.map((country) => [country.code, country.name]));
export const countries: Option[] = COUNTRY_CODES.map((code) => ({ value: code, label: countryName.get(code) ?? code })).sort((a, b) =>
  a.label.localeCompare(b.label),
);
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

export function CoffeeForm({ defaultValues, onSubmit, formId, readOnlyFields = [], errors: refused = [], onDirtyChange, children }: CoffeeFormProps) {
  const form = useForm<CoffeeValues, unknown, CoffeeSubmission>({
    defaultValues: toValues(defaultValues),
    resolver: resolverFor(defaultValues),
  });
  const { register, control, formState } = form;
  const origins = useFieldArray({ control, name: 'origins' });
  const packages = useFieldArray({ control, name: 'packages' });
  const dirty = formState.isDirty;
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

  const checks = (name: 'bestFor' | 'certifications', legend: string) => (
    <fieldset disabled={locked(name)} className="flex flex-wrap gap-x-3 gap-y-1">
      <legend className="mb-1 text-sm font-medium text-stone-700">{legend}</legend>
      {options(name === 'bestFor' ? 'bestFor' : 'certification').map((option) => (
        <Checkbox key={option.value} label={option.label} value={option.value} {...input(name)} />
      ))}
    </fieldset>
  );

  return (
    <form id={formId} noValidate className="flex flex-col gap-4" onSubmit={(event) => void form.handleSubmit(onSubmit)(event)}>
      {Object.keys(formState.errors).length > 0 || refused.length > 0 ? (
        <Notice kind="error">
          Some fields need attention. {rootError ?? ''} {refused.join(', ')}
        </Notice>
      ) : null}
      <div className="grid grid-cols-2 gap-3">
        <TextField label="Name" {...field('name')} {...input('name')} />
        <TextField label="Roaster" {...field('roasterName')} {...input('roasterName')} />
        <TextField label="Product URL" {...field('productUrl')} {...input('productUrl')} />
        <TextField label="Edition" {...field('edition')} {...input('edition')} />
      </div>
      <TextArea label="Description" {...field('description')} {...input('description')} />
      <fieldset disabled={locked('limitedEdition') || locked('discontinued')} className="flex gap-4">
        <Checkbox label="Limited edition" {...input('limitedEdition')} />
        <Checkbox label="Discontinued" {...input('discontinued')} />
      </fieldset>

      <div className="grid grid-cols-3 gap-3">
        <fieldset disabled={locked('composition')}>
          <Select label="Composition" options={options('composition')} error={error('composition')} {...input('composition')} />
        </fieldset>
        <fieldset disabled={locked('roastLevel')}>
          <Select label="Roast level" empty="—" options={options('roastLevel')} error={error('roastLevel')} {...input('roastLevel')} />
        </fieldset>
        <fieldset disabled={locked('species')}>
          <Select label="Species" empty="—" options={options('species')} error={error('species')} {...input('species')} />
        </fieldset>
        <TextField label="Arabica %" inputMode="numeric" {...field('arabicaPercent')} {...input('arabicaPercent')} />
        <TextField label="Importer" {...field('importer')} {...input('importer')} />
        <TextField label="SCA score" inputMode="decimal" {...field('scaScore')} {...input('scaScore')} />
        <fieldset disabled={locked('decafMethod')}>
          <Select label="Decaf method" empty="—" options={options('decafMethod')} error={error('decafMethod')} {...input('decafMethod')} />
        </fieldset>
      </div>
      <fieldset disabled={locked('isDecaf') || locked('isSpecialty')} className="flex gap-4">
        <Checkbox label="Decaf" {...input('isDecaf')} />
        <Checkbox label="Specialty" {...input('isSpecialty')} />
      </fieldset>
      <TextField label="Roaster notes (comma separated)" {...field('roasterNotes')} {...input('roasterNotes')} />
      {checks('bestFor', 'Best for')}
      {checks('certifications', 'Certifications')}

      <fieldset disabled={locked('origins')} className="flex flex-col gap-2">
        <legend className="mb-2 text-base font-semibold text-stone-900">Origins</legend>
        {origins.fields.map((origin, i) => {
          const f = (key: string) => field(`origins.${i}.${key}`, 'origins');
          return (
            <div key={origin.id} role="group" aria-label={`Origin ${i + 1}`} className="grid grid-cols-3 gap-3 rounded-xl border border-stone-200 bg-stone-50/70 p-3">
              <Select label="Country" empty="—" options={countries} error={error(`origins.${i}.countryCode`)} {...input(`origins.${i}.countryCode`)} />
              <TextField label="Region" {...f('region')} {...input(`origins.${i}.region`)} />
              <TextField label="Producer" {...f('producer')} {...input(`origins.${i}.producer`)} />
              <TextField label="Washing station" {...f('washingStation')} {...input(`origins.${i}.washingStation`)} />
              <TextField label="Altitude min" inputMode="numeric" {...f('altitudeMin')} {...input(`origins.${i}.altitudeMin`)} />
              <TextField label="Altitude max" inputMode="numeric" {...f('altitudeMax')} {...input(`origins.${i}.altitudeMax`)} />
              <TextField label="Varieties (comma separated)" {...f('varieties')} {...input(`origins.${i}.varieties`)} />
              <TextField label="Harvest" {...f('harvest')} {...input(`origins.${i}.harvest`)} />
              <Select label="Process" empty="—" options={options('process')} error={error(`origins.${i}.process`)} {...input(`origins.${i}.process`)} />
              <TextField label="Process detail" {...f('processDetail')} {...input(`origins.${i}.processDetail`)} />
              <TextField label="Percent" inputMode="numeric" {...f('percent')} {...input(`origins.${i}.percent`)} />
              <Button className="self-end" onClick={() => origins.remove(i)}>
                Remove origin
              </Button>
            </div>
          );
        })}
        <Button className="self-start" onClick={() => origins.append(emptyOrigin())}>
          Add origin
        </Button>
      </fieldset>

      <fieldset disabled={locked('packages')} className="flex flex-col gap-2">
        <legend className="mb-2 text-base font-semibold text-stone-900">Formats</legend>
        {packages.fields.map((pack, i) => (
          <div key={pack.id} role="group" aria-label={`Format ${i + 1}`} className="grid grid-cols-4 gap-3">
            <TextField label="Weight (g)" inputMode="numeric" error={error(`packages.${i}.weightG`)} {...input(`packages.${i}.weightG`)} />
            <Select label="Form" options={options('form')} error={error(`packages.${i}.form`)} {...input(`packages.${i}.form`)} />
            <TextField label="Barcode" inputMode="numeric" error={error(`packages.${i}.barcode`)} {...input(`packages.${i}.barcode`)} />
            <Button className="self-end" onClick={() => packages.remove(i)}>
              Remove format
            </Button>
          </div>
        ))}
        <Button className="self-start" onClick={() => packages.append(emptyPackage())}>
          Add format
        </Button>
      </fieldset>
      {children}
    </form>
  );
}
