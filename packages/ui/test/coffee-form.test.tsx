import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import type { CoffeeSubmission } from '@coffee-db/core-ts';
import { describe, expect, it, vi } from 'vitest';
import { CoffeeForm, SafeLink, toValues, type CoffeeFormDefaults } from '../src/index.ts';

const ID = '0199aaaa-0000-7000-8000-000000000001';
const ROASTER = '0199aaaa-0000-7000-8000-000000000002';

/** As the API gives a coffee: nulls for what is empty. */
const stored: CoffeeFormDefaults = {
  id: ID,
  roaster: { id: ROASTER, name: 'Nomad' },
  coffee: {
    name: 'Kenya AA',
    description: null,
    composition: 'singleOrigin',
    bestFor: ['filter'],
    certifications: [],
    roasterNotes: ['plum', 'cola'],
    isDecaf: false,
    scaScore: 86.5,
  },
  origins: [{ countryCode: 'KE', region: 'Nyeri', varieties: ['SL28', 'SL34'], process: 'washed', altitudeMin: 1700, percent: null }],
  packages: [{ weightG: 250, form: 'wholeBean', barcode: '4006381333931' }],
};

const submit = () => fireEvent.submit(document.querySelector('form') as HTMLFormElement);

function setup(props: Partial<Parameters<typeof CoffeeForm>[0]> = {}) {
  const onSubmit = vi.fn<(coffee: CoffeeSubmission) => void>();
  render(<CoffeeForm defaultValues={stored} onSubmit={onSubmit} {...props} />);
  const sent = async () => {
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    return onSubmit.mock.calls.at(-1)?.[0] as CoffeeSubmission;
  };
  return { onSubmit, sent };
}

describe('CoffeeForm', () => {
  it('sends the stored coffee unchanged, keeping the roaster by id and no control fields', async () => {
    const { sent } = setup();
    submit();
    const coffee = await sent();
    expect(coffee).toMatchObject({
      id: ID,
      name: 'Kenya AA',
      roaster: { id: ROASTER },
      bestFor: ['filter'],
      roasterNotes: ['plum', 'cola'],
      scaScore: 86.5,
      origins: [{ countryCode: 'KE', region: 'Nyeri', varieties: ['SL28', 'SL34'], process: 'washed', altitudeMin: 1700 }],
      packages: [{ weightG: 250, form: 'wholeBean', barcode: '4006381333931' }],
    });
    expect(coffee).not.toHaveProperty('description');
    expect(coffee).not.toHaveProperty('status');
    expect(coffee.origins[0]).not.toHaveProperty('percent');
  });

  it('sends what was typed: a new roaster, lists, boxes, origins and formats', async () => {
    const user = userEvent.setup();
    const dirty = vi.fn();
    const { sent } = setup({ onDirtyChange: dirty });
    await user.clear(screen.getByLabelText('Roaster'));
    await user.type(screen.getByLabelText('Roaster'), 'Right Side');
    await user.type(screen.getByLabelText('Description'), 'Juicy');
    await user.click(screen.getByLabelText('Decaf'));
    await user.selectOptions(screen.getByLabelText('Decaf method'), screen.getByLabelText('Decaf method').querySelectorAll('option')[1] as HTMLOptionElement);
    await user.click(screen.getByLabelText('Espresso'));
    await user.click(screen.getByRole('radio', { name: 'Blend' }));
    await user.selectOptions(within(screen.getByRole('group', { name: 'Origin 2' })).getByLabelText('Country'), 'ET');
    await user.click(screen.getByRole('button', { name: 'Add format' }));
    await user.click(within(screen.getByRole('group', { name: 'Format 1' })).getByRole('button', { name: 'Remove format' }));
    submit();
    const coffee = await sent();
    expect(coffee).toMatchObject({ roaster: { name: 'Right Side' }, description: 'Juicy', isDecaf: true, bestFor: expect.arrayContaining(['filter', 'espresso']) });
    expect(coffee.decafMethod).toBeDefined();
    expect(coffee.origins.map((o) => o.countryCode)).toEqual(['KE', 'ET']);
    expect(coffee.packages).toEqual([{ form: 'wholeBean' }]);
    expect(dirty).toHaveBeenLastCalledWith(true);
    await user.click(within(screen.getByRole('group', { name: 'Origin 2' })).getByRole('button', { name: 'Remove origin' }));
    expect(screen.queryByRole('group', { name: 'Origin 2' })).toBeNull();
  });

  it('does not send an invalid coffee, and marks the wrong fields', async () => {
    const user = userEvent.setup();
    const { onSubmit } = setup();
    await user.clear(screen.getByLabelText('Name'));
    await user.clear(screen.getByLabelText('Roaster'));
    await user.type(screen.getByLabelText('Product URL'), 'http://example.com');
    await user.selectOptions(screen.getByLabelText('Species'), 'arabicaRobusta');
    await user.type(screen.getByLabelText('Arabica %'), 'lots');
    submit();
    await screen.findByRole('alert');
    for (const label of ['Name', 'Roaster', 'Product URL', 'Arabica %']) {
      expect(screen.getByLabelText(label).getAttribute('aria-invalid'), label).toBe('true');
    }
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('marks the fields the server refused', () => {
    setup({ errors: ['roaster.name', 'origins.0.region', 'roasterNotes'] });
    for (const label of ['Roaster', 'Region', 'Roaster notes']) {
      expect(screen.getByLabelText(label).getAttribute('aria-invalid'), label).toBe('true');
    }
    expect(screen.getByRole('alert').textContent).toContain('origins.0.region');
  });

  it('keeps the values of locked fields', async () => {
    const { sent } = setup({ readOnlyFields: ['name', 'composition', 'origins', 'packages', 'bestFor'] });
    expect((screen.getByLabelText('Name') as HTMLInputElement).readOnly).toBe(true);
    submit();
    const coffee = await sent();
    expect(coffee).toMatchObject({ name: 'Kenya AA', composition: 'singleOrigin', bestFor: ['filter'] });
    expect(coffee.origins).toHaveLength(1);
    expect(coffee.packages).toHaveLength(1);
  });

  it('starts empty for a new coffee', () => {
    expect(toValues({ id: ID })).toMatchObject({ name: '', composition: 'singleOrigin', origins: [expect.objectContaining({ countryCode: '' })], packages: [{ weightG: '250', form: 'wholeBean', barcode: '' }], bestFor: [] });
  });

  it('shows hostile content as text only (XSS)', () => {
    const hostile = ['<script>alert(1)</script>', '"><img src=x onerror=alert(1)>', 'javascript:alert(1)', 'x'.repeat(5000)];
    for (const text of hostile) {
      const { container, unmount } = render(
        <>
          <CoffeeForm
            onSubmit={() => undefined}
            defaultValues={{
              id: ID,
              roaster: { name: text },
              coffee: { name: text, description: text, productUrl: text, edition: text, importer: text, roasterNotes: [text] },
              origins: [{ countryCode: 'KE', region: text, producer: text, washingStation: text, harvest: text, processDetail: text, varieties: [text] }],
              packages: [{ form: 'wholeBean', barcode: text }],
            }}
          />
          <SafeLink url={text} />
        </>,
      );
      expect(container.querySelectorAll('script, img, a')).toHaveLength(0);
      expect((within(container).getByLabelText('Name') as HTMLInputElement).value).toBe(text);
      expect((within(container).getByLabelText('Description') as HTMLTextAreaElement).value).toBe(text);
      expect(container.textContent).toContain(text);
      unmount();
    }
  });
});
