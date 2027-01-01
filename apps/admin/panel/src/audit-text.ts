/** An audit row in plain words: the sentence of the Audit screen and the lines of "Copy as text". */
import { catalog, rejectReason } from '@coffee-db/core-ts';
import type { AuditRow } from '@coffee-db/data';
import { countryName } from '@coffee-db/ui';
import { href } from './router.ts';

export type Part = string | { text: string; href: string };

export interface Described {
  parts: Part[];
  /** Of an edit: "Roast level: Light → Medium", one per field. */
  changes: string[];
}

/** The kinds of action the screen can filter by. */
export const ACTIONS = [
  ['coffee_create', 'Coffee added'],
  ['coffee_import', 'Coffee imported'],
  ['coffee_edit', 'Coffee edited'],
  ['coffee_approve', 'Coffee approved'],
  ['coffee_reject', 'Coffee rejected'],
  ['coffee_delete', 'Coffee deleted'],
  ['coffee_erase', 'Coffee deleted forever'],
  ['coffee_restore', 'Coffee restored'],
  ['coffee_merge', 'Coffee merged'],
  ['coffee_not_duplicate', 'Marked not a duplicate'],
  ['coffee_not_duplicate_undo', 'Not a duplicate, undone'],
  ['suggestion_apply', 'Proposed changes applied'],
  ['suggestion_reject', 'Proposed changes rejected'],
  ['coffee_photo', 'Photo replaced'],
  ['coffee_photo_delete', 'Photo removed'],
  ['coffee_batch_edit', 'Coffees changed together'],
  ['roaster_edit', 'Roaster edited'],
  ['roaster_merge', 'Roaster merged'],
  ['roaster_delete', 'Roaster deleted'],
  ['user_ban', 'User banned'],
  ['user_unban', 'User unbanned'],
  ['report_resolve', 'Report resolved'],
  ['lockdown_on', 'Lockdown on'],
  ['lockdown_off', 'Lockdown off'],
  ['publish_request', 'Publish requested'],
].map(([value, label]) => ({ value: value as string, label: label as string }));

/** The same words as the coffee form. */
const FIELD_LABELS: Record<string, string> = {
  name: 'Name',
  roaster: 'Roaster',
  productUrl: 'Product URL',
  edition: 'Edition',
  description: 'Description',
  limitedEdition: 'Limited edition',
  discontinued: 'Discontinued',
  composition: 'Composition',
  roastLevel: 'Roast level',
  species: 'Species',
  arabicaPercent: 'Arabica %',
  importer: 'Importer',
  scaScore: 'SCA score',
  decafMethod: 'Decaf method',
  isDecaf: 'Decaf',
  isSpecialty: 'Specialty',
  roasterNotes: 'Roaster notes',
  bestFor: 'Best for',
  certifications: 'Certifications',
  origins: 'Origins',
  packages: 'Formats',
  countryCode: 'Country',
  region: 'Region',
  producer: 'Producer',
  washingStation: 'Washing station',
  altitudeMin: 'Altitude min',
  altitudeMax: 'Altitude max',
  varieties: 'Varieties',
  harvest: 'Harvest',
  process: 'Process',
  processDetail: 'Process detail',
  percent: 'Percent',
  website: 'Website',
  photoPermission: 'Photo permission',
  photoPermissionAt: 'Permission date',
  weightG: 'Weight (g)',
  form: 'Form',
  barcode: 'Barcode',
};

/** Which closed list each field takes its labels from. */
const LISTS = {
  composition: 'composition',
  roastLevel: 'roastLevel',
  species: 'species',
  decafMethod: 'decafMethod',
  bestFor: 'bestFor',
  certifications: 'certification',
  process: 'process',
  form: 'form',
} as const;

type Fields = Record<string, unknown>;

interface Change {
  label: string;
  from: string;
  to: string;
}

const object = (value: unknown): Fields => (typeof value === 'object' && value !== null ? (value as Fields) : {});

function one(field: string, value: unknown): string {
  if (field === 'countryCode') return countryName.get(String(value)) ?? String(value);
  // A day, stored as its midnight UTC.
  if (field === 'photoPermissionAt' && typeof value === 'number') return new Date(value).toISOString().slice(0, 10);
  const list = LISTS[field as keyof typeof LISTS];
  if (list === undefined) return String(value);
  return catalog.enums[list].find((entry) => entry.value === value)?.label ?? String(value);
}

/** A value as the form shows it; missing, null, '' and [] are all "empty". */
function shown(field: string, value: unknown): string {
  if (value === undefined || value === null || value === '') return 'empty';
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  if (Array.isArray(value)) return value.length === 0 ? 'empty' : value.map((item) => one(field, item)).join(', ');
  return one(field, value);
}

/** The keys of both, those of `after` first: a field that was emptied is missing from it. */
const keys = (before: Fields, after: Fields) => [...new Set([...Object.keys(after), ...Object.keys(before)])];

function partChanges(field: 'origins' | 'packages', before: unknown, after: unknown): Change[] {
  const old = Array.isArray(before) ? before.map(object) : [];
  const now = Array.isArray(after) ? after.map(object) : [];
  const [label, word] = field === 'origins' ? ['Origins', 'origin'] : ['Formats', 'format'];
  if (old.length !== now.length) return [{ label, from: String(old.length), to: `${now.length} ${word}${now.length === 1 ? '' : 's'}` }];
  return now.flatMap((item, i) =>
    keys(old[i] as Fields, item).flatMap((key) => {
      const from = shown(key, old[i]?.[key]);
      const to = shown(key, item[key]);
      return from === to ? [] : [{ label: `${FIELD_LABELS[key] ?? key} (${word} ${i + 1})`, from, to }];
    }),
  );
}

/** What an edit changed; undefined for the rows kept before both sides had the same shape. */
function editChanges(row: AuditRow): Change[] | undefined {
  const before = object(row.before);
  const after = object(row.after);
  if (row.before === null || 'roaster_id' in before || 'updated_at' in before) return undefined;
  return keys(before, after).flatMap((key) => {
    if (key === 'id' || key === 'dismissedDuplicates') return [];
    if (key === 'origins' || key === 'packages') return partChanges(key, before[key], after[key]);
    if (key === 'roaster') {
      const old = object(before.roaster);
      const next = object(after.roaster);
      if (next.id !== undefined && next.id === old.id) return [];
      const from = shown('name', old.name);
      const to = shown('name', next.name ?? row.roasterName);
      return from === to ? [] : [{ label: 'Roaster', from, to }];
    }
    const from = shown(key, before[key]);
    const to = shown(key, after[key]);
    return from === to ? [] : [{ label: FIELD_LABELS[key] ?? key, from, to }];
  });
}

/** "Roast level from Light to Medium; …", or only the names when there are more than three. */
function changesText(changes: Change[]): string {
  return changes.length > 3
    ? `${changes[0]?.label}, ${changes[1]?.label} and ${changes.length - 2} more fields`
    : changes.map((c) => `${c.label} from ${c.from} to ${c.to}`).join('; ');
}

const changeLines = (changes: Change[]) => changes.map((c) => `${c.label}: ${c.from} → ${c.to}`);

const join = (...parts: (Part | Part[])[]): Part[] => parts.flat().filter((part) => part !== '');

export function describeAudit(row: AuditRow, me: string): Described {
  const after = object(row.after);
  const before = object(row.before);
  const who = row.adminUid === me ? 'You' : `Admin ${row.adminUid.slice(0, 8)}`;
  const coffee: Part =
    row.coffeeName === null || row.coffeeId === null
      ? 'a coffee that no longer exists'
      : { text: row.coffeeName, href: href('coffee', row.coffeeId) };
  const roaster: Part =
    row.roasterName === null || row.roasterId === null
      ? 'a roaster that no longer exists'
      : { text: row.roasterName, href: href('roasters', row.roasterId) };
  // A rejection keeps its reason as a code (block A13); show the words of its button.
  const known = row.action === 'coffee_reject' ? rejectReason(after.reason) : undefined;
  const note = known !== undefined && typeof after.note === 'string' ? ` “${after.note}”` : '';
  const reason = typeof after.reason === 'string' && after.reason !== '' ? `: ${known?.label ?? after.reason}${note}` : '';
  const uid = typeof after.uid === 'string' ? after.uid : undefined;
  const user: Part[] = uid === undefined ? ['a user'] : ['user ', { text: uid.slice(0, 8), href: href('users', uid) }];
  const side = after.side === 'back' ? 'back' : 'front';
  const say = (...parts: (Part | Part[])[]): Described => ({ parts: join(`${who} `, ...parts), changes: [] });

  switch (row.action) {
    case 'coffee_create':
      return say('added ', coffee);
    case 'coffee_import':
      return say('imported ', coffee);
    case 'coffee_edit': {
      const changes = editChanges(row);
      if (changes === undefined || changes.length === 0) return say('edited ', coffee);
      return { ...say(`changed ${changesText(changes)} in `, coffee), changes: changeLines(changes) };
    }
    case 'coffee_approve':
      return say('approved ', coffee, reason);
    case 'coffee_reject':
      return say('rejected ', coffee, reason);
    case 'coffee_delete':
      return say('deleted ', coffee, reason);
    case 'coffee_erase':
      return say(`deleted ${typeof before.name === 'string' ? before.name : 'a coffee'} forever`);
    case 'coffee_restore':
      return say('restored ', coffee, reason);
    case 'coffee_merge':
      return say(
        'merged ',
        coffee,
        ' into ',
        typeof after.into === 'string' ? { text: 'another coffee', href: href('coffee', after.into) } : 'another coffee',
      );
    case 'coffee_not_duplicate':
      return say(
        'marked ',
        coffee,
        ' and ',
        typeof after.other === 'string' ? { text: 'another coffee', href: href('coffee', after.other) } : 'another coffee',
        ' as not duplicates',
      );
    case 'coffee_not_duplicate_undo':
      return say(
        'took back that ',
        coffee,
        ' and ',
        typeof after.other === 'string' ? { text: 'another coffee', href: href('coffee', after.other) } : 'another coffee',
        ' are not duplicates',
      );
    case 'coffee_photo':
      return say(`replaced the ${side} photo of `, coffee);
    case 'coffee_photo_delete':
      return say(`removed the ${side} photo of `, coffee);
    case 'coffee_batch_edit':
      if (typeof after.discontinued === 'boolean') return say('marked ', coffee, ` as ${after.discontinued ? '' : 'not '}discontinued`);
      return say('moved ', coffee, ' to another roaster');
    case 'roaster_edit': {
      const changes = editChanges(row) ?? [];
      if (changes.length === 0) return say('edited roaster ', roaster);
      return { ...say(`changed ${changesText(changes)} in roaster `, roaster), changes: changeLines(changes) };
    }
    case 'roaster_merge':
      return say('merged roaster ', roaster, ' into another');
    case 'roaster_delete':
      return say(`deleted roaster ${typeof before.name === 'string' ? before.name : ''}`.trim());
    case 'user_ban':
      return say('banned ', user);
    case 'user_unban':
      return say('unbanned ', user);
    case 'suggestion_apply':
      return say('applied a suggestion to ', coffee);
    case 'suggestion_reject':
      return say('rejected a suggestion for ', coffee);
    case 'report_resolve':
      return say('resolved a report on ', coffee);
    case 'lockdown_on':
      return say('turned lockdown on');
    case 'lockdown_off':
      return say('turned lockdown off');
    case 'publish_request':
      return say('asked to publish now');
    default:
      return say(`did ${row.action}`);
  }
}

const two = (n: number) => String(n).padStart(2, '0');

/** "2026-12-16 18:02", in the browser's time. */
function stamp(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
}

/** What the row is about, and its id, for a line of the copy. */
function subject(row: AuditRow): [string, string] {
  if (row.coffeeId !== null) {
    const old = row.action === 'coffee_erase' ? object(row.before).name : undefined;
    const name = row.coffeeName ?? (typeof old === 'string' ? old : 'a coffee that no longer exists');
    return [row.roasterName === null ? name : `${name} (${row.roasterName})`, `coffee=${row.coffeeId}`];
  }
  if (row.roasterId !== null) {
    const old = object(row.before).name;
    return [row.roasterName ?? (typeof old === 'string' ? old : 'a roaster that no longer exists'), `roaster=${row.roasterId}`];
  }
  const uid = object(row.after).uid;
  return typeof uid === 'string' ? ['user', `user=${uid}`] : ['', ''];
}

/** The loaded rows as text to paste to Claude. */
export function auditAsText(rows: readonly AuditRow[], me: string, env: string, filter: string, dates: string): string {
  const head = `Brewari admin audit — ${env} — ${rows.length} entries, newest first — filter: ${filter}, ${dates}`;
  const lines = rows.map((row) => {
    const [name, id] = subject(row);
    return [stamp(row.createdAt), row.action, name, id, describeAudit(row, me).changes.join('; ')].join(' | ').trimEnd();
  });
  return [head, ...lines].join('\n');
}
