import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import type { CoffeeSubmission } from '@coffee-db/core-ts';
import { describe, expect, it, vi } from 'vitest';
import { CoffeeForm, type CoffeeFormProps } from '../src/index.ts';

const ID = '0199aaaa-0000-7000-8000-000000000001';
const ROASTER = '0199aaaa-0000-7000-8000-000000000002';

function setup(props: Partial<CoffeeFormProps> = {}) {
  const onSubmit = vi.fn<(coffee: CoffeeSubmission) => void>();
  render(<CoffeeForm defaultValues={{ id: ID }} onSubmit={onSubmit} {...props} />);
  const sent = async () => {
    fireEvent.submit(document.querySelector('form') as HTMLFormElement);
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    return onSubmit.mock.calls.at(-1)?.[0] as CoffeeSubmission;
  };
  return { sent };
}

const typed = async () => {
  await userEvent.type(screen.getByLabelText('Name'), 'Guji');
  await userEvent.type(screen.getByLabelText('Roaster'), 'Nom');
};

describe('CoffeeForm controls', () => {
  it('opens with one origin and a 250 g format, and leaves an untouched origin out', async () => {
    const { sent } = setup();
    await typed();
    screen.getByRole('group', { name: 'Origin 1' });
    expect(screen.queryByRole('button', { name: 'Remove origin' })).toBeNull();
    const coffee = await sent();
    expect(coffee.origins).toEqual([]);
    expect(coffee.packages).toEqual([{ weightG: 250, form: 'wholeBean' }]);
  });

  it('shows percent and more origins only for a blend', async () => {
    setup();
    expect(screen.queryByLabelText('Percent')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add origin' })).toBeNull();
    await userEvent.click(screen.getByRole('radio', { name: 'Blend' }));
    expect(screen.getAllByLabelText('Percent')).toHaveLength(2);
    screen.getByRole('button', { name: 'Add origin' });
    await userEvent.click(screen.getByRole('radio', { name: 'Single origin' }));
    expect(screen.queryByLabelText('Percent')).toBeNull();
  });

  it('shows the decaf method and the arabica percent only when they apply', async () => {
    setup();
    expect(screen.queryByLabelText('Decaf method')).toBeNull();
    await userEvent.click(screen.getByRole('switch', { name: 'Decaf' }));
    screen.getByLabelText('Decaf method');
    expect(screen.queryByLabelText('Arabica %')).toBeNull();
    await userEvent.selectOptions(screen.getByLabelText('Species'), 'arabicaRobusta');
    screen.getByLabelText('Arabica %');
  });

  it('hides the fields it is told to', () => {
    setup({ hiddenFields: ['discontinued'] });
    expect(screen.queryByRole('switch', { name: 'Discontinued' })).toBeNull();
    screen.getByRole('switch', { name: 'Limited edition' });
  });

  it('adds tags with Enter, a comma or a paste, and removes them', async () => {
    const { sent } = setup();
    await typed();
    const notes = screen.getByLabelText('Roaster notes');
    await userEvent.type(notes, 'Peach{Enter}Plum,');
    await userEvent.click(notes);
    await userEvent.paste('a, b, c');
    await userEvent.type(notes, '{Backspace}');
    await userEvent.click(screen.getByRole('button', { name: 'Remove Plum' }));
    await userEvent.type(notes, 'last');
    await userEvent.tab();
    expect((await sent()).roasterNotes).toEqual(['Peach', 'a', 'b', 'last']);
  });

  it('sends a picked roaster by id and a typed one by name', async () => {
    const findRoasters = vi.fn(async () => [{ id: ROASTER, name: 'Nomad Coffee', countryCode: 'ES' }]);
    const { sent } = setup({ findRoasters });
    await typed();
    const option = await screen.findByRole('option', { name: /Nomad Coffee/ });
    expect(option.textContent).toContain('Spain');
    await userEvent.keyboard('{Enter}');
    expect((await sent()).roaster).toEqual({ id: ROASTER });
    await userEvent.type(screen.getByLabelText('Roaster'), ' Two');
    await waitFor(async () => expect((await sent()).roaster).toEqual({ name: 'Nomad Coffee Two' }));
  });
});

describe('the keyboard', () => {
  it('moves through roaster suggestions with the arrows, and Escape closes them', async () => {
    const findRoasters = vi.fn(async () => [
      { id: ROASTER, name: 'Nomad Coffee', countryCode: null },
      { id: ID, name: 'Nomad Roasters', countryCode: 'GB' },
    ]);
    const { sent } = setup({ findRoasters });
    await typed();
    await screen.findByRole('option', { name: /Nomad Coffee/ });
    await userEvent.keyboard('{ArrowDown}{ArrowDown}{ArrowUp}{Enter}');
    expect((await sent()).roaster).toEqual({ id: ID });
    await userEvent.type(screen.getByLabelText('Roaster'), 'x');
    await screen.findByRole('option', { name: /Nomad Coffee/ });
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('listbox', { name: 'Roaster suggestions' })).toBeNull();
  });

  it('switches between single origin and blend with the arrows', async () => {
    setup();
    screen.getByRole('radio', { name: 'Single origin' }).focus();
    await userEvent.keyboard('{ArrowRight}');
    screen.getByRole('button', { name: 'Add origin' });
    await userEvent.keyboard('{ArrowLeft}a');
    expect(screen.queryByRole('button', { name: 'Add origin' })).toBeNull();
  });

  it('shows locked tags without a way to change them', async () => {
    setup({ defaultValues: { id: ID, coffee: { roasterNotes: ['Peach'] } }, readOnlyFields: ['roasterNotes'] });
    expect(screen.queryByRole('button', { name: 'Remove Peach' })).toBeNull();
    await userEvent.type(screen.getByLabelText('Roaster notes'), '{Backspace}');
    screen.getByText('Peach');
  });
});
