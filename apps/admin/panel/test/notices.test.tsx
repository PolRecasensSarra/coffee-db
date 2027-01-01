/** Block A1: the strip about unpublished changes, the floating messages and leaving with unsaved changes. */
import type { CoffeeDetail, Health, RoasterDetail } from '@coffee-db/data';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { publishStateOf } from '../src/publish-state.ts';
import { ToastProvider, useToast } from '../src/toast.tsx';
import { apiError, fakeClient, start } from './fakes.tsx';

afterEach(() => {
  vi.useRealTimers();
});

const health = (change?: number, published?: number, requested?: number): Health => {
  const entry = (value: number) => ({ value: String(value), updatedAt: 1 });
  return {
    env: 'dev',
    now: 5,
    meta: {
      ...(change === undefined ? {} : { last_change_at: entry(change) }),
      ...(published === undefined ? {} : { last_publish_at: entry(published) }),
    },
    settings: requested === undefined ? {} : { publish_requested: { value: requested, updatedAt: requested } },
  };
};

const UNPUBLISHED = "Unpublished changes: users don't see them yet.";
const SOON = 'Publishing soon: the next run publishes your changes.';

function open(state: Health) {
  const client = fakeClient();
  client.health.mockResolvedValue(state);
  start({ client });
  return client;
}

const ROASTER = '0199aaaa-0000-7000-8000-000000000009';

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

describe('unpublished changes strip', () => {
  it('shows nothing when everything is published', async () => {
    const client = open(health(10, 10));
    await screen.findByRole('heading', { name: 'Queue' });
    await waitFor(() => expect(client.health).toHaveBeenCalled());
    expect(screen.queryByText(UNPUBLISHED)).toBeNull();
    expect(screen.queryByText(SOON)).toBeNull();
  });

  it('says it is on its way, with no button, once requested', async () => {
    open(health(10, 5, 10));
    await screen.findByText(SOON);
    expect(screen.queryByRole('button', { name: 'Publish now' })).toBeNull();
  });

  it('publishes without asking and does not read health again', async () => {
    const client = open(health(10, 5, 7));
    client.publish.mockResolvedValue({ requestedAt: 11 });
    await screen.findByText(UNPUBLISHED);
    await userEvent.click(screen.getByRole('button', { name: 'Publish now' }));
    await screen.findByText(SOON);
    expect(client.publish).toHaveBeenCalledTimes(1);
    expect(client.health).toHaveBeenCalledTimes(1);
  });

  it('keeps the button and says why when publishing fails', async () => {
    const client = open(health(10));
    client.publish.mockRejectedValue(apiError('internal', 500));
    await userEvent.click(await screen.findByRole('button', { name: 'Publish now' }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByText(UNPUBLISHED)).toBeTruthy();
  });
});

describe('a failed publication', () => {
  const FAILED = "The last publication failed: users don't see your latest changes.";
  const report = (ok: unknown, finishedAt: unknown) => ({ value: JSON.stringify({ ok, finishedAt }), updatedAt: 1 });
  const after = (state: Health, jobs: Health['meta']): Health => ({ ...state, meta: { ...state.meta, ...jobs } });

  it.each([
    ['the last one failed', after(health(10, 5), { 'job.publish': report(false, 12) }), 'failed'],
    ['also a rebuild', after(health(10, 5), { 'job.publish': report(true, 6), 'job.rebuild': report(false, 12) }), 'failed'],
    ['a newer one went well', after(health(10, 5), { 'job.publish': report(false, 11), 'job.rebuild': report(true, 12) }), 'unpublished'],
    ['it failed before the last publication', after(health(10, 5), { 'job.publish': report(false, 4) }), 'unpublished'],
    ['it was asked again since', after(health(10, 5, 13), { 'job.publish': report(false, 12) }), 'requested'],
    ['nothing waits', after(health(5, 5), { 'job.publish': report(false, 12) }), undefined],
    ['not JSON', after(health(10, 5), { 'job.publish': { value: '{', updatedAt: 1 } }), 'unpublished'],
    ['null', after(health(10, 5), { 'job.publish': { value: 'null', updatedAt: 1 } }), 'unpublished'],
    ['another shape', after(health(10, 5), { 'job.publish': report(false, 'yesterday') }), 'unpublished'],
  ])('%s', (_name, state, expected) => {
    expect(publishStateOf(state)).toBe(expected);
  });

  it('says so in red, and Try again publishes', async () => {
    const client = open(after(health(10, 5), { 'job.publish': report(false, 12) }));
    expect((await screen.findByRole('alert')).textContent).toContain(FAILED);
    client.publish.mockResolvedValue({ requestedAt: 13 });
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await screen.findByText(SOON);
    expect(screen.queryByText(FAILED)).toBeNull();
    expect(client.publish).toHaveBeenCalledTimes(1);
  });
});

describe('lockdown banner', () => {
  const BANNER = 'LOCKDOWN is on: users cannot write.';
  const locked: Health = { ...health(10, 10), settings: { lockdown: { value: { enabled: true }, updatedAt: 1 } } };

  it('shows on opening the panel, and stays when health fails later', async () => {
    const client = open(locked);
    await screen.findByText(BANNER);
    client.health.mockRejectedValue(apiError('internal', 500));
    await userEvent.click(screen.getByRole('link', { name: 'Audit' }));
    await screen.findByRole('heading', { name: 'Audit' });
    await waitFor(() => expect(client.health).toHaveBeenCalledTimes(2));
    expect(screen.getByText(BANNER)).toBeTruthy();
  });
});

describe('floating messages', () => {
  function Sender() {
    const toast = useToast();
    let n = 0;
    return <button onClick={() => toast(`Saved ${++n}.`)}>Send</button>;
  }
  const setup = () => {
    vi.useFakeTimers();
    render(
      <ToastProvider>
        <Sender />
      </ToastProvider>,
    );
    return () => fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  };

  it('goes away after three seconds', () => {
    const send = setup();
    send();
    act(() => vi.advanceTimersByTime(2999));
    expect(screen.getByText('Saved 1.')).toBeTruthy();
    act(() => vi.advanceTimersByTime(1));
    expect(screen.queryByText('Saved 1.')).toBeNull();
  });

  it('with Undo stays eight seconds, and only its button closes it', () => {
    vi.useFakeTimers();
    const undo = vi.fn();
    const Taker = () => {
      const toast = useToast();
      return <button onClick={() => toast('Marked.', undo)}>Mark</button>;
    };
    render(
      <ToastProvider>
        <Taker />
      </ToastProvider>,
    );
    const mark = () => fireEvent.click(screen.getByRole('button', { name: 'Mark' }));
    mark();
    fireEvent.click(screen.getByText('Marked.'));
    act(() => vi.advanceTimersByTime(7999));
    expect(screen.getByText('Marked.')).toBeTruthy();
    act(() => vi.advanceTimersByTime(1));
    expect(screen.queryByText('Marked.')).toBeNull();
    expect(undo).not.toHaveBeenCalled();
    mark();
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(undo).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Marked.')).toBeNull();
  });

  it('never pushes out one with Undo, whatever comes after', () => {
    vi.useFakeTimers();
    const Many = () => {
      const toast = useToast();
      return (
        <>
          <button onClick={() => toast('Marked.', () => undefined)}>Mark</button>
          <button onClick={() => toast('Saved.')}>Save</button>
        </>
      );
    };
    render(
      <ToastProvider>
        <Many />
      </ToastProvider>,
    );
    for (let i = 0; i < 4; i++) fireEvent.click(screen.getByRole('button', { name: 'Mark' }));
    for (let i = 0; i < 4; i++) fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getAllByText('Marked.')).toHaveLength(4);
    expect(screen.getAllByText('Saved.')).toHaveLength(3);
  });

  it('shows three at most, and a click closes one', () => {
    const send = setup();
    for (let i = 0; i < 4; i++) send();
    const shown = within(screen.getByRole('status'));
    expect(shown.getAllByRole('button')).toHaveLength(3);
    fireEvent.click(shown.getAllByRole('button')[0]!);
    expect(shown.getAllByRole('button')).toHaveLength(2);
  });
});

describe('leaving a coffee with unsaved changes', () => {
  const id = '0199aaaa-0000-7000-8000-000000000001';
  const card = detail(id, { name: 'Kenya AA' });

  async function openCoffee() {
    const client = fakeClient();
    client.getCoffee.mockResolvedValue(card);
    window.location.hash = `#/coffee/${id}`;
    start({ client });
    await screen.findByRole('button', { name: 'Save' });
    // Wrapped: the fake client answers to any name, "then" too, so it cannot be returned as it is.
    return { client };
  }

  const unload = () => {
    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  };

  it('asks first; Stay stays and Leave goes', async () => {
    await openCoffee();
    await userEvent.type(screen.getByLabelText('Edition'), 'Lot 2');
    expect(unload()).toBe(true);
    await userEvent.click(screen.getByRole('link', { name: 'Audit' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('Your changes to this coffee will be lost.');
    expect(window.location.hash).toBe(`#/coffee/${id}`);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Stay' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect((screen.getByLabelText('Edition') as HTMLInputElement).value).toBe('Lot 2');

    await userEvent.click(screen.getByRole('link', { name: 'Audit' }));
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Leave' }));
    await screen.findByRole('heading', { name: 'Audit' });
    expect(window.location.hash).toBe('#/audit');
  });

  it('stays on the coffee when something redraws the panel before the address event', async () => {
    await openCoffee();
    await userEvent.type(screen.getByLabelText('Edition'), 'Lot 2');
    // A real browser can redraw between the change of address and its event; jsdom sends the event later.
    window.location.hash = '#/audit';
    fireEvent.click(screen.getByRole('button', { name: 'Sign in again' }));
    expect(screen.queryByRole('heading', { name: 'Audit' })).toBeNull();
    await screen.findByText('Leave without saving?');
    expect((screen.getByLabelText('Edition') as HTMLInputElement).value).toBe('Lot 2');
  });

  it('does not ask with no changes', async () => {
    await openCoffee();
    expect(unload()).toBe(false);
    await userEvent.click(screen.getByRole('link', { name: 'Audit' }));
    await screen.findByRole('heading', { name: 'Audit' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('does not ask when a decision moves on, even with edits in the form', async () => {
    const { client } = await openCoffee();
    client.reject.mockResolvedValue({ ids: [id], status: 'rejected', updatedAt: 101 });
    await userEvent.type(screen.getByLabelText('Edition'), 'Lot 2');
    await userEvent.click(screen.getByRole('button', { name: /Reject/ }));
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Duplicate' }));
    await screen.findByText('Rejected.');
    expect(screen.queryByText('Leave without saving?')).toBeNull();
  });
});

describe('leaving a new coffee', () => {
  const id = '0199aaaa-0000-7000-8000-000000000001';
  async function openNew() {
    const client = fakeClient();
    client.searchRoasters.mockResolvedValue({ items: [] });
    client.getCoffee.mockReturnValue(new Promise(() => undefined));
    window.location.hash = '#/new';
    start({ client });
    await screen.findByRole('heading', { name: 'New coffee' });
    return { client };
  }
  const leave = () => userEvent.click(screen.getByRole('link', { name: 'Audit' }));

  it('asks with something written; Stay keeps it and Leave goes', async () => {
    await openNew();
    await userEvent.type(screen.getByLabelText('Edition'), 'Lot 2');
    await leave();
    const dialog = await screen.findByRole('dialog', { name: 'Leave without saving?' });
    within(dialog).getByText('This coffee has not been created yet.');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Stay' }));
    expect(window.location.hash).toBe('#/new');
    expect(screen.getByLabelText<HTMLInputElement>('Edition').value).toBe('Lot 2');
    await leave();
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Leave' }));
    await screen.findByRole('heading', { name: 'Audit' });
  });

  it('asks with only a photo chosen, and not once it is taken away', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:photo');
    URL.revokeObjectURL = vi.fn();
    await openNew();
    await userEvent.upload(screen.getByLabelText('Front photo'), new File(['x'], 'bag.webp', { type: 'image/webp' }));
    await leave();
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Stay' }));
    await userEvent.click(screen.getByRole('button', { name: 'Remove front photo' }));
    await leave();
    await screen.findByRole('heading', { name: 'Audit' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('asks nothing after creating it, and still does when that fails', async () => {
    const { client } = await openNew();
    client.createCoffee.mockRejectedValueOnce(apiError('try_again', 503));
    client.createCoffee.mockResolvedValue({ id, status: 'approved', updatedAt: 1 });
    await userEvent.type(screen.getByLabelText('Name'), 'Kenya');
    await userEvent.type(screen.getByLabelText('Roaster'), 'Nomad');
    const create = () => userEvent.click(screen.getAllByRole('button', { name: 'Create coffee' })[0]!);
    await create();
    await screen.findByText('The database is busy. Try again.');
    await leave();
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Stay' }));
    await create();
    await waitFor(() => expect(window.location.hash).toBe(`#/coffee/${id}`));
    expect(screen.queryByText('Leave without saving?')).toBeNull();
  });
});

describe('leaving a roaster', () => {
  const id = '0199aaaa-0000-7000-8000-000000000001';
  const roaster: RoasterDetail = {
    id, name: 'Nomad', countryCode: 'ES', website: 'https://nomad.example', status: 'approved', isNew: false, coffeeStates: [], mergedInto: null, coffeeCount: 0,
    createdAt: 1, updatedAt: 40, stats: { approved: 0, withPhoto: 0, withSca: 0 }, photoPermission: 'yes', photoPermissionAt: Date.UTC(2026, 11, 13, 9),
  };

  async function openRoaster() {
    const client = fakeClient();
    client.getRoaster.mockResolvedValue(roaster);
    client.searchCoffees.mockResolvedValue({ items: [], cursor: null, more: false, total: 0 });
    window.location.hash = `#/roasters/${id}`;
    start({ client });
    await screen.findByLabelText('Website (https)');
    return { client };
  }
  const leave = () => userEvent.click(screen.getByRole('link', { name: 'Audit' }));
  const name = () => screen.getByLabelText<HTMLInputElement>('Name');

  it('asks with a field changed; Stay keeps it, and typing it back or Leave go', async () => {
    await openRoaster();
    await userEvent.type(name(), ' X');
    await leave();
    const dialog = await screen.findByRole('dialog', { name: 'Leave without saving?' });
    within(dialog).getByText('Your changes to this roaster will be lost.');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Stay' }));
    expect(name().value).toBe('Nomad X');
    await leave();
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Leave' }));
    await screen.findByRole('heading', { name: 'Audit' });
  });

  it('asks with only the photo permission or its date changed, not when it is back as it was', async () => {
    await openRoaster();
    await userEvent.click(screen.getByRole('radio', { name: 'No' }));
    await leave();
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Stay' }));
    await userEvent.click(screen.getByRole('radio', { name: 'Yes' }));
    fireEvent.change(screen.getByLabelText('Granted on'), { target: { value: '2026-12-14' } });
    await leave();
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Stay' }));
    fireEvent.change(screen.getByLabelText('Granted on'), { target: { value: '2026-12-13' } });
    await leave();
    await screen.findByRole('heading', { name: 'Audit' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('keeps asking when saving fails, and not once it is saved', async () => {
    const { client } = await openRoaster();
    client.updateRoaster.mockRejectedValueOnce(apiError('try_again', 503));
    client.updateRoaster.mockResolvedValue({ id, updatedAt: 41 });
    await userEvent.type(name(), ' X');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText('The database is busy. Try again.');
    await leave();
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Stay' }));
    client.getRoaster.mockResolvedValue({ ...roaster, name: 'Nomad X', updatedAt: 41 });
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText('Saved.');
    await leave();
    await screen.findByRole('heading', { name: 'Audit' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('does not ask after deleting it', async () => {
    const { client } = await openRoaster();
    client.deleteRoaster.mockResolvedValue({ id, deleted: true });
    client.listRoasters.mockResolvedValue({ items: [], cursor: null, more: false });
    await userEvent.type(name(), ' X');
    await userEvent.click(screen.getByRole('button', { name: 'Delete roaster' }));
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }));
    await screen.findByText('Roaster deleted.');
    await waitFor(() => expect(window.location.hash).toBe('#/roasters'));
    expect(screen.queryByText('Leave without saving?')).toBeNull();
  });
});
