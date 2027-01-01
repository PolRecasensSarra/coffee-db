/** Block A1: the strip about unpublished changes, the floating messages and leaving with unsaved changes. */
import type { CoffeeDetail, Health } from '@coffee-db/data';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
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
