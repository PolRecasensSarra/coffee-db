import type { CoffeeDetail, SimilarCoffee } from '@coffee-db/data';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { bothPackages, mergeRequest } from '../src/merge.ts';
import { apiError, fakeClient, item, queuePage, start, type FakeClient } from './fakes.tsx';

const uuid = (n: number) => `0199aaaa-0000-7000-8000-00000000000${n}`;
const A = uuid(1);
const B = uuid(2);
const C = uuid(3);
const ROASTER = uuid(9);

function detail(id: string, change: Partial<CoffeeDetail['coffee']> = {}, extra: Partial<CoffeeDetail> = {}): CoffeeDetail {
  return {
    coffee: {
      id,
      name: `Coffee ${id.slice(-1)}`,
      roasterId: ROASTER,
      description: null,
      productUrl: null,
      hasFrontPhoto: false,
      hasBackPhoto: false,
      frontPhotoOf: null,
      edition: null,
      limitedEdition: false,
      discontinued: false,
      composition: 'singleOrigin',
      importer: null,
      roastLevel: null,
      bestFor: [],
      species: null,
      arabicaPercent: null,
      isDecaf: false,
      decafMethod: null,
      isSpecialty: false,
      scaScore: null,
      roasterNotes: [],
      certifications: [],
      status: 'pending',
      createdBy: 'author-1',
      createdVia: 'app',
      createdAt: 1_765_000_000_000,
      updatedAt: 100,
      reviewedBy: null,
      reviewedAt: null,
      mergedInto: null,
      rejectReason: null,
      rejectNote: null,
      offensiveWords: null,
      ...change,
    },
    origins: [],
    packages: [{ position: 0, weightG: 250, form: 'wholeBean', barcode: null }],
    barcodes: [],
    roaster: {
      id: ROASTER,
      name: 'Nomad',
      countryCode: null,
      website: null,
      status: 'approved',
      mergedInto: null, photoPermission: null, photoPermissionAt: null,
      coffeeCount: 2,
      createdAt: 1,
      updatedAt: 1,
    },
    similar: [],
    reports: [],
    ...extra,
  };
}

const similar = (id: string, change: Partial<SimilarCoffee> = {}): SimilarCoffee => ({
  id,
  reason: 'name',
  dismissed: false,
  name: `Coffee ${id.slice(-1)}`,
  status: 'approved',
  ...change,
});

function open(cards: Record<string, CoffeeDetail>, client: FakeClient = fakeClient()) {
  client.getCoffee.mockImplementation((id) => Promise.resolve(cards[id] as CoffeeDetail));
  window.location.hash = `#/coffee/${A}`;
  return start({ client });
}

const button = (name: string) => screen.getByRole('button', { name });
const ready = () => screen.findByRole('button', { name: 'Save' });
const confirm = (name: string) => userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name }));
const key = (letter: string, target: Element = document.body) => fireEvent.keyDown(target, { key: letter });

beforeEach(() => {
  URL.createObjectURL = vi.fn(() => 'blob:photo');
  URL.revokeObjectURL = vi.fn();
});

describe('review', () => {
  it('opens with one request for the card, showing author and barcodes', async () => {
    const { calls } = open({ [A]: detail(A, { productUrl: 'javascript:alert(1)' }, { barcodes: ['4006381333931'] }) });
    await ready();
    expect(calls()).toEqual(['whoami', 'getCoffee']);
    expect(screen.getByRole('link', { name: 'author-1' }).getAttribute('href')).toBe('#/users/author-1');
    expect(screen.getByText('4006381333931')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'History' }).getAttribute('href')).toBe(`#/audit?coffee=${A}`);
    expect(screen.queryByRole('link', { name: 'javascript:alert(1)' })).toBeNull();
    expect(screen.getByText('No front photo')).toBeTruthy();
  });

  it('shows photos from blob: URLs and frees them; a failed one does not block', async () => {
    const client = fakeClient();
    client.getPhoto.mockImplementation((_id, side) =>
      side === 'front' ? Promise.resolve(new Blob(['x'])) : Promise.reject(apiError('not_found', 404)),
    );
    const { unmount } = open({ [A]: detail(A, { hasFrontPhoto: true, hasBackPhoto: true }) }, client);
    expect((await screen.findByRole('img', { name: 'front of the bag' })).getAttribute('src')).toBe('blob:photo');
    expect(await screen.findByText('Photo unavailable')).toBeTruthy();
    expect((button('Approve') as HTMLButtonElement).disabled).toBe(false);
    unmount();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:photo');
  });

  it.each([
    ['Approve', 'approve'],
    ['Reject', 'reject'],
  ] as const)('%s sends the version on screen and moves on in the queue', async (label, method) => {
    const client = fakeClient();
    client.queue.mockResolvedValue(queuePage([item(1, { id: A, name: 'First' }), item(2, { id: B })]));
    client.getCoffee.mockImplementation((id) => Promise.resolve(detail(id)));
    start({ client });
    await userEvent.click(await screen.findByRole('link', { name: 'First' }));
    await ready();
    await userEvent.click(button(label));
    if (method === 'reject') await confirm('Duplicate');
    await screen.findByRole('heading', { name: 'Coffee 2' });
    if (method === 'reject') expect(client.reject).toHaveBeenCalledWith(A, 100, { reason: 'duplicate' });
    else expect(client.approve).toHaveBeenCalledWith(A, 100);
    expect(client.queue).toHaveBeenCalledTimes(1);
  });

  it('shows the open reports, and resolving one keeps what is half written', async () => {
    const report = { id: 'r1', reason: 'wrongData' as const, text: 'Bad origin', createdAt: 1, createdBy: 'u-9' };
    const card = detail(A, { status: 'approved' }, { reports: [report, { ...report, id: 'r2', text: null, createdBy: null }] });
    const client = fakeClient();
    const stats = (reportsOpen: number) => ({ coffees: {}, roastersPending: 0, reportsOpen, submissionsToday: 0, suggestionsOpen: 0 });
    client.stats.mockResolvedValue(stats(2));
    open({ [A]: card }, client);
    await screen.findByText('2 open reports');
    const menu = screen.getByRole('link', { name: 'Reports' });
    await waitFor(() => expect(menu.textContent).toBe('Reports2'));
    expect(screen.getByRole('link', { name: 'u-9' }).getAttribute('href')).toBe('#/users/u-9');
    expect(screen.getByText(/deleted account/)).toBeTruthy();
    await userEvent.type(screen.getByLabelText('Edition'), 'Lot 2');
    client.stats.mockResolvedValue(stats(1));
    await userEvent.click(screen.getAllByRole('button', { name: 'Resolve' })[0]!);
    await screen.findByText('1 open report');
    expect(client.resolveReport).toHaveBeenCalledWith('r1');
    expect(screen.queryByText('Bad origin')).toBeNull();
    expect(screen.getByLabelText<HTMLInputElement>('Edition').value).toBe('Lot 2');
    expect(client.getCoffee).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(menu.textContent).toBe('Reports1'));
  });

  it('reads the card again after resolving with nothing half written', async () => {
    const report = { id: 'r1', reason: 'spam' as const, text: null, createdAt: 1, createdBy: null };
    const cards = { [A]: detail(A, {}, { reports: [report] }) };
    open(cards);
    await screen.findByText('1 open report');
    cards[A] = detail(A);
    await userEvent.click(button('Resolve'));
    await waitFor(() => expect(screen.queryByText('1 open report')).toBeNull());
  });

  it('asks for a note before rejecting with "Other", and sends it', async () => {
    const client = fakeClient();
    open({ [A]: detail(A) }, client);
    await ready();
    await userEvent.click(button('Reject'));
    await confirm('Other…');
    expect(screen.getByText('Write a note for “Other”.')).toBeTruthy();
    expect(client.reject).not.toHaveBeenCalled();
    await userEvent.type(screen.getByLabelText('Note for the author (optional)'), '  Blurry  ');
    await confirm('Other…');
    expect(client.reject).toHaveBeenCalledWith(A, 100, { reason: 'other', note: 'Blurry' });
  });

  it('shows the words the automatic filter found, only while the coffee waits', async () => {
    open({ [A]: detail(A, { status: 'pending', offensiveWords: ['mierda', 'puta'] }) });
    await ready();
    expect(screen.getByText('⚠ Offensive words: mierda, puta')).toBeTruthy();
  });

  it('shows no filter pill when nothing was found, or the coffee is not waiting', async () => {
    open({ [A]: detail(A, { status: 'approved', offensiveWords: ['mierda'] }) });
    await ready();
    expect(screen.queryByText(/Offensive words/)).toBeNull();
  });

  it('says why a rejected coffee was rejected', async () => {
    open({ [A]: detail(A, { status: 'rejected', rejectReason: 'duplicate', rejectNote: 'Same bag' }) });
    await ready();
    expect(screen.getByText('Duplicate “Same bag”', { normalizer: (text) => text.replace(/\s+/g, ' ').trim() })).toBeTruthy();
  });

  it('counts again after a decision that moves on to the next coffee, and not when comparing', async () => {
    const client = fakeClient();
    const stats = (pending: number) => ({ coffees: { pending }, roastersPending: 0, reportsOpen: 0, submissionsToday: 0, suggestionsOpen: 0 });
    client.stats.mockResolvedValue(stats(2));
    client.queue.mockResolvedValue(queuePage([item(1, { id: A, name: 'First' }), item(2, { id: B })]));
    client.getCoffee.mockImplementation((id) => Promise.resolve(detail(id, {}, { similar: [similar(C)] })));
    start({ client });
    await userEvent.click(await screen.findByRole('link', { name: 'First' }));
    await ready();
    const link = screen.getByRole('link', { name: 'Queue', current: 'page' });
    await waitFor(() => expect(link.textContent).toBe('Queue2'));
    const asked = client.stats.mock.calls.length;
    await userEvent.click(button('Compare'));
    await screen.findByRole('table');
    expect(client.stats).toHaveBeenCalledTimes(asked);
    client.stats.mockResolvedValue(stats(1));
    await userEvent.click(button('Approve'));
    await screen.findByRole('heading', { name: 'Coffee 2' });
    await waitFor(() => expect(link.textContent).toBe('Queue1'));
  });

  it('goes back to the queue after the last one, and J / K move through it', async () => {
    const client = fakeClient();
    client.queue.mockResolvedValue(queuePage([item(1, { id: A, name: 'First' }), item(2, { id: B })]));
    client.getCoffee.mockImplementation((id) => Promise.resolve(detail(id)));
    start({ client });
    await userEvent.click(await screen.findByRole('link', { name: 'First' }));
    await ready();
    key('j');
    await screen.findByRole('heading', { name: 'Coffee 2' });
    await ready();
    key('k');
    await screen.findByRole('heading', { name: 'Coffee 1' });
    await ready();
    key('a');
    await screen.findByRole('heading', { name: 'Coffee 2' });
    await ready();
    key('a');
    await screen.findByRole('heading', { name: 'Queue' });
  });

  it('saves with If-Match, and Save & approve uses the version the save returned', async () => {
    const client = fakeClient();
    client.updateCoffee.mockResolvedValue({ id: A, status: 'pending', updatedAt: 200 });
    open({ [A]: detail(A) }, client);
    await ready();
    const user = userEvent.setup();
    await user.click(button('Save'));
    await screen.findByText('Saved.');
    expect(client.updateCoffee).toHaveBeenCalledWith(A, expect.objectContaining({ id: A, name: 'Coffee 1', roaster: { id: ROASTER } }), 100);
    expect(client.approve).not.toHaveBeenCalled();
    await user.type(screen.getByLabelText('Edition'), 'Lot 2');
    expect((button('Approve') as HTMLButtonElement).disabled).toBe(true);
    await user.click(button('Save & approve'));
    await screen.findByText('Saved and approved.');
    expect(client.updateCoffee).toHaveBeenLastCalledWith(A, expect.objectContaining({ edition: 'Lot 2' }), 100);
    expect(client.approve).toHaveBeenCalledWith(A, 200);
  });

  it('shows why the approval after a save failed', async () => {
    const client = fakeClient();
    client.updateCoffee.mockResolvedValue({ id: A, status: 'pending', updatedAt: 200 });
    client.approve.mockRejectedValue(apiError('try_again', 503));
    open({ [A]: detail(A) }, client);
    await ready();
    key('e');
    await screen.findByText(/database is busy/);
    await waitFor(() => expect(client.getCoffee).toHaveBeenCalledTimes(2));
  });

  it('reloads on a conflict and does not retry', async () => {
    const client = fakeClient();
    client.approve.mockRejectedValue(apiError('conflict', 409, { updatedAt: 101 }));
    open({ [A]: detail(A) }, client);
    await ready();
    await userEvent.click(button('Approve'));
    await screen.findByText('This changed meanwhile. Reloaded.');
    await waitFor(() => expect(client.getCoffee).toHaveBeenCalledTimes(2));
    expect(client.approve).toHaveBeenCalledTimes(1);
  });

  it('links to the coffee that holds a repeated barcode, and marks refused fields', async () => {
    const client = fakeClient();
    client.updateCoffee.mockRejectedValueOnce(apiError('duplicate', 409, { existing: { id: B, name: 'Twin' }, barcode: '12345678' }));
    client.updateCoffee.mockRejectedValueOnce(apiError('bad_request', 400, { fields: ['name'] }));
    client.updateCoffee.mockRejectedValueOnce(apiError('duplicate', 409));
    open({ [A]: detail(A) }, client);
    await ready();
    await userEvent.click(button('Save'));
    expect((await screen.findByRole('link', { name: 'Twin' })).getAttribute('href')).toBe(`#/coffee/${B}`);
    await userEvent.click(button('Save'));
    await waitFor(() => expect(screen.getByLabelText('Name').getAttribute('aria-invalid')).toBe('true'));
    await userEvent.click(button('Save'));
    await screen.findByText('It clashes with another one that already exists.');
  });

  it('deletes after confirming; a stale sign-in opens the sign-in dialog', async () => {
    const client = fakeClient();
    client.remove.mockRejectedValueOnce(apiError('recent_login_required', 401));
    client.remove.mockResolvedValueOnce({ ids: [A], status: 'deleted', updatedAt: 2 });
    open({ [A]: detail(A) }, client);
    await ready();
    await userEvent.click(button('Delete'));
    await confirm('Delete');
    await screen.findByText('Sign in again, then repeat the action.');
    await confirm('Continue with Google');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await userEvent.click(button('Delete'));
    await confirm('Delete');
    await screen.findByText('Deleted.');
    expect(client.remove).toHaveBeenLastCalledWith(A, 100);
  });

  it('deletes a deleted coffee forever only after typing its name, and goes to the catalog', async () => {
    const client = fakeClient();
    client.eraseCoffee.mockResolvedValue({ id: A, erased: true });
    client.searchCoffees.mockResolvedValue({ items: [], cursor: null, more: false, total: 0 });
    open({ [A]: detail(A, { status: 'deleted' }) }, client);
    await ready();
    expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull();
    // Unsaved changes do not ask anything: the coffee is gone.
    await userEvent.type(screen.getByLabelText('Edition'), 'x');
    await userEvent.click(button('Delete forever'));
    const dialog = within(screen.getByRole('dialog', { name: 'Delete “Coffee 1” forever?' }));
    dialog.getByText('Its data, photos and reports are erased. This cannot be undone.');
    expect((dialog.getByRole('button', { name: 'Delete forever' }) as HTMLButtonElement).disabled).toBe(true);
    await userEvent.type(dialog.getByLabelText('Type Coffee 1 to confirm'), 'Coffee 1');
    await userEvent.click(dialog.getByRole('button', { name: 'Delete forever' }));
    await screen.findByText('Deleted forever.');
    expect(client.eraseCoffee).toHaveBeenCalledWith(A, 100);
    await waitFor(() => expect(window.location.hash).toMatch(/^#\/catalog/));
    await screen.findByRole('heading', { name: 'Catalog' });
  });

  it.each(['pending', 'approved', 'rejected', 'merged'] as const)('offers no "Delete forever" on a %s coffee', async (status) => {
    open({ [A]: detail(A, { status }) });
    await screen.findByRole('heading', { name: /Coffee 1/ });
    expect(screen.queryByRole('button', { name: 'Delete forever' })).toBeNull();
  });

  it('asks before restoring a rejected coffee, as that approves it', async () => {
    const client = fakeClient();
    client.restore.mockResolvedValue({ ids: [A], status: 'approved', updatedAt: 2, barcodesTaken: [] });
    open({ [A]: detail(A, { status: 'rejected' }) }, client);
    await ready();
    await userEvent.click(button('Restore'));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('heading', { name: 'Restore “Coffee 1”?' })).toBeTruthy();
    expect(dialog.textContent).toContain('It was rejected. Restoring it approves it and puts it in the catalog.');
    await confirm('Cancel');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(client.restore).not.toHaveBeenCalled();
    await userEvent.click(button('Restore'));
    await confirm('Restore');
    await screen.findByText('Restored.');
    expect(client.restore).toHaveBeenCalledWith(A, 100);
  });

  it.each([
    [[] as string[], 'Restored.'],
    [['4006381333931'], 'Restored. These barcodes now belong to another coffee: 4006381333931'],
  ])('restores a deleted coffee at once and reports the barcodes it could not take back', async (barcodesTaken, text) => {
    const client = fakeClient();
    client.restore.mockResolvedValue({ ids: [A], status: 'approved', updatedAt: 2, barcodesTaken });
    open({ [A]: detail(A, { status: 'deleted' }) }, client);
    await ready();
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
    await userEvent.click(button('Restore'));
    await screen.findByText(text);
    expect(client.restore).toHaveBeenCalledWith(A, 100);
  });

  it('offers nothing but reading for a merged coffee', async () => {
    open({ [A]: detail(A, { status: 'merged', mergedInto: B }) });
    await screen.findByRole('heading', { name: 'Coffee 1' });
    expect(screen.getByRole('link', { name: B }).getAttribute('href')).toBe(`#/coffee/${B}`);
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull();
  });

  it('does not run shortcuts while typing or with a dialog open, and lists them with ?', async () => {
    const client = fakeClient();
    open({ [A]: detail(A) }, client);
    await ready();
    key('a', screen.getByLabelText('Name'));
    fireEvent.keyDown(document.body, { key: 'a', ctrlKey: true });
    key('?');
    const dialog = screen.getByRole('dialog');
    expect(dialog.textContent).toContain('Save & approve');
    key('a');
    expect(client.approve).not.toHaveBeenCalled();
    await confirm('Close');
    key('r');
    expect(screen.getByRole('dialog').textContent).toContain('Reject this coffee?');
  });

  it('compares with a similar coffee and merges choosing field by field', async () => {
    const client = fakeClient();
    client.mergeCoffee.mockResolvedValue({ id: A, status: 'merged', mergedInto: B, updatedAt: 3 });
    open(
      {
        [A]: detail(A, { name: 'Kenya AA', edition: 'Lot 7' }, {
          similar: [similar(B, { dismissed: true })],
          packages: [{ position: 0, weightG: 1000, form: 'wholeBean', barcode: '4006381333931' }],
        }),
        [B]: detail(B, { status: 'approved', updatedAt: 500 }),
      },
      client,
    );
    await ready();
    key('m');
    await screen.findByText('Choose a coffee to compare with first.');
    await userEvent.click(button('Compare'));
    const table = await screen.findByRole('table');
    expect(within(table).getByRole('row', { name: /Edition/ }).getAttribute('data-differs')).toBe('true');
    expect(within(table).getByRole('row', { name: /Roaster Nomad/ }).getAttribute('data-differs')).toBe('false');
    await userEvent.click(button('Merge with…'));
    const dialog = within(screen.getByRole('dialog'));
    await userEvent.click(dialog.getByRole('radio', { name: 'This one: Kenya AA' }));
    await userEvent.click(dialog.getByRole('button', { name: 'Merge' }));
    await screen.findByText('Merged.');
    expect(client.mergeCoffee).toHaveBeenCalledWith(A, 100, {
      into: B,
      intoUpdatedAt: 500,
      coffee: expect.objectContaining({
        id: B,
        name: 'Kenya AA',
        packages: [
          { weightG: 250, form: 'wholeBean' },
          { weightG: 1000, form: 'wholeBean', barcode: '4006381333931' },
        ],
      }),
    });
  });

  it.each([
    ['This one', { frontPhoto: 'from' }],
    ['Other', {}],
  ])('asks which photo stays when both have one: %s', async (choice, sent) => {
    const client = fakeClient();
    client.getPhoto.mockResolvedValue(new Blob(['x']));
    client.mergeCoffee.mockResolvedValue({ id: A, status: 'merged', mergedInto: B, updatedAt: 3 });
    const same = { name: 'Same', hasFrontPhoto: true };
    open({ [A]: detail(A, same, { similar: [similar(B)] }), [B]: detail(B, { ...same, updatedAt: 500 }) }, client);
    await ready();
    await userEvent.click(button('Compare'));
    await screen.findByRole('table');
    await userEvent.click(button('Merge with…'));
    const photo = within(screen.getByRole('dialog')).getByRole('group', { name: 'Photo' });
    expect((within(photo).getByRole('radio', { name: /Other/ }) as HTMLInputElement).checked).toBe(true);
    await userEvent.click(within(photo).getByRole('radio', { name: new RegExp(choice) }));
    await confirm('Merge');
    await screen.findByText('Merged.');
    expect(client.mergeCoffee).toHaveBeenCalledWith(A, 100, { into: B, intoUpdatedAt: 500, ...sent });
  });

  it('does not ask about the photo when only one has it', async () => {
    const client = fakeClient();
    client.getPhoto.mockResolvedValue(new Blob(['x']));
    open({ [A]: detail(A, { hasFrontPhoto: true }, { similar: [similar(B)] }), [B]: detail(B) }, client);
    await ready();
    await userEvent.click(button('Compare'));
    await screen.findByRole('table');
    await userEvent.click(button('Merge with…'));
    expect(within(screen.getByRole('dialog')).queryByRole('group', { name: 'Photo' })).toBeNull();
  });

  it('can compare with any coffee by id', async () => {
    const client = fakeClient();
    open({ [A]: detail(A), [C]: detail(C) }, client);
    await ready();
    const field = screen.getByLabelText('Compare with the coffee id');
    await userEvent.type(field, 'nope');
    await userEvent.click(button('Compare id'));
    await screen.findByText('That is not the id of another coffee.');
    await userEvent.clear(field);
    await userEvent.type(field, C);
    await userEvent.click(button('Compare id'));
    await screen.findByRole('table');
  });

  it('shows why a card did not load', async () => {
    const client = fakeClient();
    client.getCoffee.mockRejectedValue(apiError('not_found', 404));
    window.location.hash = `#/coffee/${A}`;
    start({ client });
    expect((await screen.findByRole('alert')).textContent).toBe('Not found.');
  });

  it('shows hostile content as text only (XSS)', async () => {
    const text = '"><img src=x onerror=alert(1)><script>alert(1)</script>';
    const { container } = open(
      {
        [A]: detail(A, { name: text, description: text, productUrl: 'javascript:alert(1)', createdBy: text }, {
          similar: [similar(B, { name: text })],
          barcodes: [text],
        }),
        [B]: detail(B, { name: text, description: text }),
      },
    );
    await ready();
    await userEvent.click(button('Compare'));
    await screen.findByRole('table');
    expect(container.querySelectorAll('img, script, a[href^="javascript"]')).toHaveLength(0);
    expect(container.textContent).toContain(text);
  });
});

describe('merge request', () => {
  it('sends no coffee when the one that stays does not change', () => {
    const source = detail(A, { name: 'Same' });
    const target = detail(B, { name: 'Same', updatedAt: 9 });
    expect(mergeRequest(source, target, {})).toEqual({ into: B, intoUpdatedAt: 9 });
  });

  it('takes the roaster of this one when chosen', () => {
    const source = detail(A, {}, { roaster: { ...(detail(A).roaster as NonNullable<CoffeeDetail['roaster']>), id: C, name: 'Other roaster' } });
    expect(mergeRequest(source, detail(B), { roasterName: 'this' })).toMatchObject({ coffee: { id: B, roaster: { id: C } } });
  });

  it('refuses a mix the schema refuses', () => {
    const source = detail(A, { productUrl: 'http://example.com' });
    expect(mergeRequest(source, detail(B), { productUrl: 'this' })).toEqual({ invalid: ['productUrl'] });
  });

  it('keeps each format and barcode once', () => {
    const pack = (weightG: string, barcode = '') => ({ weightG, form: 'wholeBean', barcode });
    expect(bothPackages([pack('250'), pack('500', '1')], [pack('250'), pack('999', '1'), pack('1000', '2')])).toEqual([
      pack('250'),
      pack('500', '1'),
      pack('1000', '2'),
    ]);
  });
});
