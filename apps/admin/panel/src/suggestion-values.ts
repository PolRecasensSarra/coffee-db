/** A proposed change as the rows of its table: what the coffee says now and what it would say. */
import { applyChanges, catalog, enumLabel, mergeChanges, sameValue, submissionOfStored, suggestionUnits, type CoffeeSubmission, type EnumName, type SuggestionKey } from '@coffee-db/core-ts';
import type { SuggestionDetail } from '@coffee-db/data';
import { FIELDS } from './merge.ts';

export interface Part {
  text: string;
  mark?: 'added' | 'removed';
}

export interface ChangeRow {
  /** The key that stands for the unit, as apply takes it. */
  key: SuggestionKey;
  label: string;
  now: Part[];
  proposed: Part[];
}

type Origin = CoffeeSubmission['origins'][number];

const label = (name: EnumName, value: string | undefined) => (value === undefined ? '' : (enumLabel(name, value) ?? value));
const country = (code: string) => catalog.countries.find((c) => c.code === code)?.name ?? code;

function altitude({ altitudeMin: min, altitudeMax: max }: Origin): string {
  const values = [...new Set([min, max].filter((v) => v !== undefined))];
  return values.length === 0 ? '' : `${values.join('–')} m`;
}

/** The parts of an origin, each as text ('' = nothing there). */
const ORIGIN_FIELDS: [string, (o: Origin) => string][] = [
  ['Country', (o) => country(o.countryCode)],
  ['Region', (o) => o.region ?? ''],
  ['Producer', (o) => o.producer ?? ''],
  ['Washing station', (o) => o.washingStation ?? ''],
  ['Altitude', altitude],
  ['Process', (o) => label('process', o.process)],
  ['Process detail', (o) => o.processDetail ?? ''],
  ['Varieties', (o) => (o.varieties ?? []).join(', ')],
  ['Harvest', (o) => o.harvest ?? ''],
  ['Percent', (o) => (o.percent === undefined ? '' : `${String(o.percent)}%`)],
];

const words = (values: string[]) => values.filter((v) => v !== '').join(' · ');
const origins = (coffee: CoffeeSubmission) => coffee.origins.map((o) => words(ORIGIN_FIELDS.map(([, show]) => show(o)))).join(' / ');

/** One value against another: the old one struck, the new one marked. */
function replaced(key: SuggestionKey, name: string, now: string, next: string): ChangeRow {
  return {
    key,
    label: name,
    now: [now === '' ? { text: '—' } : { text: now, mark: 'removed' }],
    proposed: [next === '' ? { text: '—' } : { text: next, mark: 'added' }],
  };
}

/** Two lists: only what goes and what comes is marked. */
function list(key: SuggestionKey, now: string[], next: string[]): ChangeRow {
  const parts = (items: string[], other: string[], mark: 'added' | 'removed'): Part[] =>
    items.length === 0 ? [{ text: '—' }] : items.map((text) => (other.includes(text) ? { text } : { text, mark }));
  // What stays keeps its place; what is new comes after it.
  const ordered = [...now.filter((v) => next.includes(v)), ...next.filter((v) => !now.includes(v))];
  return { key, label: FIELDS[key as keyof typeof FIELDS], now: parts(now, next, 'removed'), proposed: parts(ordered, now, 'added') };
}

function originsRow(now: CoffeeSubmission, next: CoffeeSubmission): ChangeRow {
  const [a, b] = [now.origins[0], next.origins[0]];
  // One thing changed in the one origin: name it, as "Process".
  if (now.composition === next.composition && now.origins.length === 1 && next.origins.length === 1 && a !== undefined && b !== undefined) {
    const changed = ORIGIN_FIELDS.filter(([, show]) => show(a) !== show(b));
    const only = changed[0];
    if (changed.length === 1 && only !== undefined) return replaced('composition', only[0], only[1](a), only[1](b));
  }
  const text = (coffee: CoffeeSubmission) =>
    now.composition === next.composition ? origins(coffee) : words([label('composition', coffee.composition), origins(coffee)]);
  return replaced('composition', FIELDS.origins, text(now), text(next));
}

function asText(key: SuggestionKey, coffee: CoffeeSubmission): string {
  switch (key) {
    case 'roastLevel':
      return label('roastLevel', coffee.roastLevel);
    case 'species':
      return words([label('species', coffee.species), coffee.arabicaPercent === undefined ? '' : `${String(coffee.arabicaPercent)}% Arabica`]);
    case 'isDecaf':
      return words([coffee.isDecaf ? 'Yes' : 'No', label('decafMethod', coffee.decafMethod)]);
    case 'packages':
      return coffee.packages
        .map((p) => words([p.weightG === undefined ? '' : `${String(p.weightG)} g`, label('form', p.form), p.barcode ?? '']))
        .join(' / ');
    default: {
      const value = coffee[key as keyof CoffeeSubmission];
      if (typeof value === 'boolean') return value ? 'Yes' : 'No';
      return value === undefined ? '' : String(value);
    }
  }
}

/** The fields that would change; one that already says the same is left out. */
export function changeRows(detail: SuggestionDetail): ChangeRow[] {
  const now = submissionOfStored(detail);
  const { changes } = detail.suggestion;
  const result = applyChanges(now, changes);
  const next = result.success ? result.data : (mergeChanges(now, changes) as CoffeeSubmission);
  return suggestionUnits(changes)
    .filter((unit) => !unit.every((key) => sameValue(now[key], next[key], key)))
    .map((unit) => {
      const key = unit[0] as SuggestionKey;
      if (key === 'composition') return originsRow(now, next);
      if (key === 'roasterNotes') return list(key, now.roasterNotes, next.roasterNotes);
      if (key === 'bestFor') return list(key, now.bestFor.map((v) => label('bestFor', v)), next.bestFor.map((v) => label('bestFor', v)));
      if (key === 'certifications') {
        const names = (values: string[]) => values.map((v) => label('certification', v));
        return list(key, names(now.certifications), names(next.certifications));
      }
      return replaced(key, key === 'packages' ? FIELDS.packages : FIELDS[key as keyof typeof FIELDS], asText(key, now), asText(key, next));
    });
}
