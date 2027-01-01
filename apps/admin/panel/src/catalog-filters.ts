/** What Catalog is showing: read from the link or the last visit, written back as they change (block A4). */
import type { CoffeeFilters, CoffeeSort, CoffeeStatus } from '@coffee-db/data';
import { countries, processes, roastLevels, type Option } from '@coffee-db/ui';
import { STATUSES } from './coffee-rows.tsx';
import { shortUid } from './format.ts';

export const SORTS: { value: CoffeeSort; label: string }[] = [
  { value: 'added_new', label: 'Newest added' },
  { value: 'added_old', label: 'Oldest added' },
  { value: 'az', label: 'Name A–Z' },
  { value: 'za', label: 'Name Z–A' },
];

export const PHOTO_OPTIONS: Option[] = [
  // eslint-disable-next-line no-restricted-syntax -- a label that starts with "With", not SQL.
  { value: '1', label: 'With photo' },
  { value: '0', label: 'Without photo' },
];

type Flag = '1' | '0';

/** The names are the ones in the link. */
export interface Filters {
  status: CoffeeStatus;
  q: string;
  /** Only once the admin picks one. */
  sort?: CoffeeSort;
  roaster?: string;
  /** The roaster's name, for its chip without asking for it again. */
  rn?: string;
  country?: string;
  process?: string;
  roast?: string;
  photo?: Flag;
  discontinued?: Flag;
  decaf?: Flag;
  /** Only from the link of a user's card. */
  author?: string;
  /** "More filters" is open. */
  more?: '1';
}

/** A change to some of them; `undefined` takes one away. */
export type Change = { [K in keyof Filters]?: Filters[K] | string | undefined };

/** The ones behind "More filters". */
export const EXTRA = ['country', 'process', 'roast', 'photo', 'discontinued', 'decaf'] as const;

const oneOf = <T extends string>(value: unknown, allowed: readonly T[]) => ((allowed as readonly unknown[]).includes(value) ? (value as T) : undefined);
const values = (options: readonly Option[]) => options.map((option) => option.value);

/** Keeps only what makes sense: a link or the storage may hold anything. */
export function clean(raw: Record<string, unknown>): Filters {
  const found = {
    status: oneOf(raw.status, STATUSES) ?? 'approved',
    q: typeof raw.q === 'string' ? raw.q.trim() : '',
    sort: oneOf(raw.sort, SORTS.map((sort) => sort.value)),
    roaster: typeof raw.roaster === 'string' && raw.roaster !== '' ? raw.roaster : undefined,
    rn: typeof raw.roaster === 'string' && raw.roaster !== '' && typeof raw.rn === 'string' ? raw.rn : undefined,
    country: oneOf(raw.country, values(countries)),
    process: oneOf(raw.process, values(processes)),
    roast: oneOf(raw.roast, values(roastLevels)),
    photo: oneOf(raw.photo, ['1', '0'] as const),
    discontinued: oneOf(raw.discontinued, ['1', '0'] as const),
    decaf: oneOf(raw.decaf, ['1', '0'] as const),
    author: typeof raw.author === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(raw.author) ? raw.author : undefined,
    more: oneOf(raw.more, ['1'] as const),
  };
  return Object.fromEntries(Object.entries(found).filter(([, value]) => value !== undefined)) as unknown as Filters;
}

export const toQuery = (filters: Filters) => new URLSearchParams(Object.entries(filters).filter(([, value]) => value !== ''));

const SAVED = 'catalog.search';

export function stored(): Filters {
  try {
    return clean((JSON.parse(sessionStorage.getItem(SAVED) ?? 'null') as Record<string, unknown> | null) ?? {});
  } catch {
    // A broken or blocked storage: start empty.
    return clean({});
  }
}

export function store(filters: Filters): void {
  try {
    sessionStorage.setItem(SAVED, JSON.stringify(filters));
  } catch {
    // Not kept, but the search still runs.
  }
}

/** The order in use: the admin's choice, or A to Z while searching a name. */
export const sortOf = (filters: Filters): CoffeeSort => filters.sort ?? (filters.q === '' ? 'added_new' : 'az');

export function toRequest(filters: Filters): CoffeeFilters {
  const flag = (value: Flag | undefined) => (value === undefined ? undefined : value === '1');
  const request = {
    status: filters.status,
    q: filters.q,
    sort: sortOf(filters),
    roaster: filters.roaster,
    country: filters.country,
    process: filters.process,
    roast: filters.roast,
    photo: flag(filters.photo),
    discontinued: flag(filters.discontinued),
    decaf: flag(filters.decaf),
    author: filters.author,
  };
  return Object.fromEntries(Object.entries(request).filter(([, value]) => value !== undefined)) as unknown as CoffeeFilters;
}

/** One chip per filter in use, except State and Sort. */
export function chips(filters: Filters): { label: string; without: Change }[] {
  const named = (options: readonly Option[], value: string) => options.find((option) => option.value === value)?.label ?? value;
  const list: { label: string; without: Change }[] = [];
  if (filters.q !== '') list.push({ label: `Name: ${filters.q}`, without: { q: '' } });
  if (filters.roaster !== undefined) list.push({ label: `Roaster: ${filters.rn ?? filters.roaster}`, without: { roaster: undefined, rn: undefined } });
  if (filters.country !== undefined) list.push({ label: `Country: ${named(countries, filters.country)}`, without: { country: undefined } });
  if (filters.process !== undefined) list.push({ label: `Process: ${named(processes, filters.process)}`, without: { process: undefined } });
  if (filters.roast !== undefined) list.push({ label: `Roast level: ${named(roastLevels, filters.roast)}`, without: { roast: undefined } });
  if (filters.photo !== undefined) list.push({ label: named(PHOTO_OPTIONS, filters.photo), without: { photo: undefined } });
  if (filters.discontinued !== undefined)
    list.push({ label: filters.discontinued === '1' ? 'Discontinued' : 'Not discontinued', without: { discontinued: undefined } });
  if (filters.decaf !== undefined) list.push({ label: filters.decaf === '1' ? 'Decaf' : 'Not decaf', without: { decaf: undefined } });
  if (filters.author !== undefined) list.push({ label: `User ${shortUid(filters.author)}`, without: { author: undefined } });
  return list;
}
