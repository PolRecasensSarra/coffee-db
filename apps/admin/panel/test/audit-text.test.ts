/** Block A12: an audit row in plain words. */
import type { AuditRow } from '@coffee-db/data';
import { describe, expect, it } from 'vitest';
import { auditAsText, describeAudit } from '../src/audit-text.ts';

const row = (action: string, change: Partial<AuditRow> = {}): AuditRow => ({
  id: 'x',
  adminUid: 'me',
  action,
  coffeeId: 'c1',
  roasterId: 'r1',
  coffeeName: 'Guji',
  roasterName: 'Nomad',
  before: null,
  after: null,
  createdAt: 1,
  ...change,
});

const say = (action: string, change: Partial<AuditRow> = {}) =>
  describeAudit(row(action, change), 'me')
    .parts.map((part) => (typeof part === 'string' ? part : part.text))
    .join('');

const base = { name: 'Guji', roaster: { id: 'r1', name: 'Nomad' }, roastLevel: 'light', origins: [{ countryCode: 'ET', process: 'washed' }], packages: [] };
const edit = (change: object, before: object = base) => describeAudit(row('coffee_edit', { before, after: { ...base, roaster: { id: 'r1' }, ...change } }), 'me');
const sentence = (change: object, before?: object) =>
  edit(change, before)
    .parts.map((part) => (typeof part === 'string' ? part : part.text))
    .join('');

describe('describeAudit', () => {
  it.each([
    ['coffee_create', {}, 'You added Guji'],
    ['coffee_import', {}, 'You imported Guji'],
    ['coffee_approve', {}, 'You approved Guji'],
    ['coffee_reject', { after: { reason: 'No photo' } }, 'You rejected Guji: No photo'],
    ['coffee_delete', {}, 'You deleted Guji'],
    ['coffee_erase', { coffeeName: null, before: { name: 'Gone' } }, 'You deleted Gone forever'],
    ['coffee_restore', {}, 'You restored Guji'],
    ['coffee_merge', { after: { into: 'c2' } }, 'You merged Guji into another coffee'],
    ['coffee_not_duplicate', { after: { other: 'c2' } }, 'You marked Guji and another coffee as not duplicates'],
    ['coffee_photo', { after: { side: 'back' } }, 'You replaced the back photo of Guji'],
    ['coffee_photo_delete', { after: { side: 'front' } }, 'You removed the front photo of Guji'],
    ['coffee_batch_edit', { after: { discontinued: true } }, 'You marked Guji as discontinued'],
    ['coffee_batch_edit', { after: { discontinued: false } }, 'You marked Guji as not discontinued'],
    ['coffee_batch_edit', { after: { roaster: 'r2' } }, 'You moved Guji to another roaster'],
    ['roaster_edit', {}, 'You edited roaster Nomad'],
    ['roaster_merge', {}, 'You merged roaster Nomad into another'],
    ['roaster_delete', { roasterName: null, before: { name: 'Gone' } }, 'You deleted roaster Gone'],
    ['user_ban', { after: { uid: 'abcdefghij' } }, 'You banned user abcdefgh'],
    ['user_unban', { after: { uid: 'abcdefghij' } }, 'You unbanned user abcdefgh'],
    ['suggestion_apply', {}, 'You applied a suggestion to Guji'],
    ['suggestion_reject', {}, 'You rejected a suggestion for Guji'],
    ['report_resolve', {}, 'You resolved a report on Guji'],
    ['lockdown_on', {}, 'You turned lockdown on'],
    ['lockdown_off', {}, 'You turned lockdown off'],
    ['publish_request', {}, 'You asked to publish now'],
    ['something_new', {}, 'You did something_new'],
    ['coffee_approve', { coffeeName: null }, 'You approved a coffee that no longer exists'],
    ['coffee_approve', { adminUid: '1234567890' }, 'Admin 12345678 approved Guji'],
  ] as [string, Partial<AuditRow>, string][])('%s %o', (action, change, expected) => {
    expect(say(action, change)).toBe(expected);
  });

  it('says one change, three, and sums up five', () => {
    expect(sentence({ roastLevel: 'medium' })).toBe('You changed Roast level from Light to Medium in Guji');
    expect(sentence({ roastLevel: 'medium', name: 'Guji 2', isDecaf: true }, { ...base, isDecaf: false })).toBe(
      'You changed Name from Guji to Guji 2; Roast level from Light to Medium; Decaf from no to yes in Guji',
    );
    const five = edit({ roastLevel: 'medium', name: 'b', edition: 'c', importer: 'd', species: 'arabica' });
    expect(five.changes).toHaveLength(5);
    expect(five.parts.join('')).toContain('and 3 more fields in ');
  });

  it('compares origins one by one, or by how many there are', () => {
    expect(edit({ origins: [{ countryCode: 'ET', process: 'natural' }] }).changes).toEqual(['Process (origin 1): Washed → Natural']);
    expect(edit({ origins: [...base.origins, { countryCode: 'CO' }] }).changes).toEqual(['Origins: 1 → 2 origins']);
  });

  it('shows an emptied field and a new roaster', () => {
    const { roastLevel, ...rest } = base;
    expect(describeAudit(row('coffee_edit', { before: base, after: rest }), 'me').changes).toEqual([`Roast level: Light → empty`]);
    expect(roastLevel).toBe('light');
    expect(edit({ roaster: { name: 'Hola' } }).changes).toEqual(['Roaster: Nomad → Hola']);
  });

  it('only says "edited" for a row kept in the old shape', () => {
    expect(say('coffee_edit', { before: { roaster_id: 'r1', updated_at: 1 }, after: base })).toBe('You edited Guji');
  });

  it('heads the copy with the filter and the dates', () => {
    expect(auditAsText([row('lockdown_on', { coffeeId: null, roasterId: null })], 'me', 'prod', 'admin=me', 'from 2026-12-01')).toMatch(
      /^Brewari admin audit — prod — 1 entries, newest first — filter: admin=me, from 2026-12-01\n.* \| lockdown_on \|/,
    );
  });
});
