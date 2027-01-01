import type { SuggestionDetail } from '@coffee-db/data';
import { screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { apiError, fakeClient, item, queuePage, start } from './fakes.tsx';

afterEach(() => {
  window.location.hash = '';
});

const change = {
  kind: 'suggestion' as const,
  id: 's1',
  coffeeId: 'c1',
  name: 'Guji',
  createdBy: 'u1',
  createdAt: 1,
  updatedAt: 7,
  roasterName: 'Nomad',
  roasterStatus: 'approved' as const,
  offensiveWords: null,
  fields: 2,
};

const detail = (changes: Record<string, unknown>): SuggestionDetail => ({
  suggestion: { id: 's1', coffeeId: 'c1', createdBy: 'u1', changes, status: 'open', createdAt: 1, offensiveWords: null },
  coffee: {
    id: 'c1', name: 'Guji', roasterId: 'r1', description: null, productUrl: null, hasFrontPhoto: false, hasBackPhoto: false, frontPhotoOf: null, edition: null,
    limitedEdition: false, discontinued: false, composition: 'singleOrigin', importer: null, roastLevel: null, bestFor: [], species: null,
    arabicaPercent: null, isDecaf: false, decafMethod: null, isSpecialty: false, scaScore: null, roasterNotes: ['Peach'], certifications: [],
    status: 'approved', createdBy: null, createdVia: 'app', createdAt: 1, updatedAt: 7, reviewedBy: null, reviewedAt: null, mergedInto: null, rejectReason: null, rejectNote: null, offensiveWords: null,
  },
  origins: [{ position: 0, countryCode: 'ET', region: null, producer: null, washingStation: null, altitudeMin: null, altitudeMax: null, varieties: [], harvest: null, process: 'washed', processDetail: null, percent: null }],
  packages: [],
  roaster: null,
});

const CHANGES = {
  composition: 'singleOrigin',
  origins: [{ countryCode: 'ET', process: 'natural', varieties: [] }],
  roasterNotes: ['Peach', 'Blueberry'],
};

function open(changes: Record<string, unknown> = CHANGES) {
  const client = fakeClient();
  client.queue.mockResolvedValue(queuePage([change, item(2)], { counts: { pending: 1, roastersPending: 0, reportsOpen: 0, suggestionsOpen: 1 } }));
  client.getSuggestion.mockResolvedValue(detail(changes));
  client.applySuggestion.mockResolvedValue({ id: 's1', coffeeId: 'c1', updatedAt: 8 });
  client.rejectSuggestion.mockResolvedValue({ id: 's1', status: 'rejected' });
  client.getCoffee.mockRejectedValue(apiError('not_found', 404));
  start({ client });
  return client;
}

describe('a proposed change', () => {
  it('waits in the queue with its number of changes', async () => {
    open();
    expect(await screen.findByText('1 change')).toBeTruthy();
    expect(screen.getByText('2 changes')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Guji' }).getAttribute('href')).toBe('#/suggestion/s1');
  });

  it('marks a change with offensive words in the queue, and shows them on its page while it is open', async () => {
    const client = open();
    client.queue.mockResolvedValue(queuePage([{ ...change, offensiveWords: ['mierda'] }, item(2)], { counts: { pending: 1, roastersPending: 0, reportsOpen: 0, suggestionsOpen: 1 } }));
    const found = detail(CHANGES);
    client.getSuggestion.mockResolvedValue({ ...found, suggestion: { ...found.suggestion, offensiveWords: ['mierda'] } });
    expect(await screen.findByText('⚠ Offensive words')).toBeTruthy();
    await userEvent.click(screen.getByRole('link', { name: 'Guji' }));
    expect(await screen.findByText('⚠ Offensive words: mierda')).toBeTruthy();
  });

  it('shows no pill on the page of a change that is not open any more', async () => {
    const client = open();
    const found = detail(CHANGES);
    client.getSuggestion.mockResolvedValue({ ...found, suggestion: { ...found.suggestion, status: 'applied', offensiveWords: ['mierda'] } });
    await userEvent.click(await screen.findByRole('link', { name: 'Guji' }));
    await screen.findByText('Process');
    expect(screen.queryByText(/Offensive words/)).toBeNull();
  });

  it('shows the changed fields and applies the ticked ones', async () => {
    const client = open();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('link', { name: 'Guji' }));
    expect(await screen.findByText('Process')).toBeTruthy();
    expect(screen.getByText('Washed')).toBeTruthy();
    expect(screen.getByText('Natural')).toBeTruthy();
    expect(screen.getByText('Blueberry')).toBeTruthy();
    await user.click(screen.getByLabelText('Apply Roaster notes'));
    await user.click(screen.getByRole('button', { name: 'Apply 1 change' }));
    await screen.findByText('Applied.');
    expect(client.applySuggestion).toHaveBeenCalledWith('s1', ['composition'], 7);
  });

  it('shows the photo of the coffee when it has one, and opens its page', async () => {
    URL.createObjectURL = () => 'blob:photo';
    URL.revokeObjectURL = () => undefined;
    const client = open();
    const found = detail(CHANGES);
    client.getSuggestion.mockResolvedValue({ ...found, coffee: { ...found.coffee, hasFrontPhoto: true } });
    client.getPhoto.mockResolvedValue(new Blob(['x']));
    await userEvent.click(await screen.findByRole('link', { name: 'Guji' }));
    await screen.findByAltText('front of the bag');
    expect(client.getPhoto).toHaveBeenCalledWith('c1', 'front');
    await userEvent.click(screen.getByRole('button', { name: 'Open coffee' }));
    await waitFor(() => expect(window.location.hash).toBe('#/coffee/c1'));
  });

  it('stays as it was without a photo', async () => {
    open();
    await userEvent.click(await screen.findByRole('link', { name: 'Guji' }));
    await screen.findByText('Process');
    expect(screen.queryByText('No front photo')).toBeNull();
  });

  it('rejects after confirming', async () => {
    const client = open();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('link', { name: 'Guji' }));
    await user.click(await screen.findByRole('button', { name: 'Reject' }));
    expect(client.rejectSuggestion).not.toHaveBeenCalled();
    await user.click(screen.getAllByRole('button', { name: 'Reject' }).at(-1)!);
    await screen.findByText('Rejected.');
    expect(client.rejectSuggestion).toHaveBeenCalledWith('s1');
  });

  it('reloads when the coffee changed meanwhile', async () => {
    const client = open();
    client.applySuggestion.mockRejectedValue(apiError('conflict', 409));
    const user = userEvent.setup();
    await user.click(await screen.findByRole('link', { name: 'Guji' }));
    await user.click(await screen.findByRole('button', { name: 'Apply 2 changes' }));
    await waitFor(() => expect(client.getSuggestion).toHaveBeenCalledTimes(2));
  });

  it('is approved with all its fields from the queue', async () => {
    const client = open();
    const user = userEvent.setup();
    await user.click(await screen.findByLabelText('Select Guji'));
    await user.click(screen.getByRole('button', { name: 'Approve selected (1)' }));
    await user.click(screen.getByRole('button', { name: 'Approve' }));
    await screen.findByText('Approved 1.');
    expect(client.approveBatch).not.toHaveBeenCalled();
    expect(client.applySuggestion).toHaveBeenCalledWith('s1', expect.arrayContaining(['edition', 'origins']), 7);
  });
});
