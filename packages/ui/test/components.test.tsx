import { fireEvent, render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { Badge, Button, Checkbox, ConfirmDialog, Dialog, Empty, Notice, PageHeader, SafeLink, Section, Select, StatusBadge, TextArea, TextField, safeUrl } from '../src/index.ts';

describe('basics', () => {
  it('renders labelled controls with their errors', () => {
    render(
      <>
        <Button variant="danger">Go</Button>
        <TextField label="Name" error="Required" />
        <TextArea label="Notes" />
        <Select label="Kind" empty="—" options={[{ value: 'a', label: 'A' }]} />
        <Select label="Other" options={[]} />
        <Checkbox label="Yes" />
        <Badge>tag</Badge>
        <Notice>info</Notice>
        <Notice kind="error">bad</Notice>
      </>,
    );
    expect(screen.getByRole('button', { name: 'Go' }).getAttribute('type')).toBe('button');
    expect(screen.getByLabelText('Name').getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByLabelText('Notes').getAttribute('aria-invalid')).toBeNull();
    expect(screen.getByLabelText('Kind').children).toHaveLength(2);
    expect(screen.getByRole('alert').textContent).toBe('bad');
    expect(screen.getByRole('status').textContent).toBe('info');
    expect(screen.getByText('tag')).toBeTruthy();
  });

  it.each([
    ['approved', '✔️ Verified'],
    ['pending', '⏳ Unverified'],
    ['rejected', 'Rejected'],
    ['deleted', 'Deleted'],
    ['merged', 'Merged'],
  ] as const)('shows the %s state', (status, text) => {
    render(<StatusBadge status={status} />);
    expect(screen.getByText(text)).toBeTruthy();
  });
});

describe('layout', () => {
  it('shows a screen header with its parts, and without the optional ones', () => {
    const { rerender } = render(<PageHeader title="Queue" description="Oldest first." badges={<Badge>3</Badge>} actions={<Button>Reload</Button>} />);
    expect(screen.getByRole('heading', { name: 'Queue' })).toBeTruthy();
    expect(screen.getByText('Oldest first.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Reload' })).toBeTruthy();
    rerender(<PageHeader title="Queue" />);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('groups content in sections, with or without a title and actions', () => {
    const { rerender } = render(<Section title="Photos" actions={<Button>Add</Button>}>body</Section>);
    expect(screen.getByRole('heading', { name: 'Photos' })).toBeTruthy();
    rerender(<Section actions={<Button>Add</Button>}>body</Section>);
    expect(screen.queryByRole('heading')).toBeNull();
    rerender(<Section>body</Section>);
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByText('body')).toBeTruthy();
  });

  it('says when a list is empty, and marks warnings and successes as status', () => {
    render(
      <>
        <Empty>Nothing here.</Empty>
        <Notice kind="warning">careful</Notice>
        <Notice kind="success">done</Notice>
      </>,
    );
    expect(screen.getByText('Nothing here.')).toBeTruthy();
    expect(screen.getAllByRole('status').map((node) => node.textContent)).toEqual(['careful', 'done']);
  });
});

describe('SafeLink', () => {
  it('links https URLs, telling the browser not to trust them', () => {
    render(<SafeLink url="https://example.com/a" />);
    const link = screen.getByRole('link');
    expect(link.getAttribute('href')).toBe('https://example.com/a');
    expect(link.getAttribute('rel')).toBe('nofollow noopener noreferrer ugc');
    expect(link.getAttribute('target')).toBe('_blank');
  });

  it.each(['javascript:alert(1)', 'data:text/html,x', 'http://example.com', ' https://example.com', 'HTTPS://example.com', 'https://', 'text'])(
    'leaves %s as text',
    (url) => {
      const { container } = render(<SafeLink url={url} />);
      expect(container.querySelector('a')).toBeNull();
      expect(container.textContent).toBe(url);
      expect(safeUrl(url)).toBeNull();
    },
  );
});

describe('dialogs', () => {
  it('shows a dialog only while open, and Escape asks to close', () => {
    const onClose = vi.fn();
    const { rerender, container } = render(
      <Dialog open={false} title="T" onClose={onClose}>
        body
      </Dialog>,
    );
    expect(container.querySelector('dialog')).toBeNull();
    rerender(
      <Dialog open title="T" onClose={onClose}>
        body
      </Dialog>,
    );
    const dialog = screen.getByRole('dialog');
    expect((dialog as HTMLDialogElement).open).toBe(true);
    fireEvent(dialog, new Event('cancel', { cancelable: true }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('confirms or cancels', async () => {
    const onConfirm = vi.fn();
    const onClose = vi.fn();
    render(<ConfirmDialog open danger title="Delete?" confirmLabel="Delete" onConfirm={onConfirm} onClose={onClose} />);
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('can ask to type a word first', async () => {
    const onConfirm = vi.fn();
    const { container } = render(
      <ConfirmDialog open title="Lock" confirmLabel="Lock" typeToConfirm="LOCKDOWN" onConfirm={onConfirm} onClose={() => undefined}>
        <p>All writes stop.</p>
      </ConfirmDialog>,
    );
    const confirm = screen.getByRole('button', { name: 'Lock' }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.submit(container.querySelector('form') as HTMLFormElement);
    expect(onConfirm).not.toHaveBeenCalled();
    await userEvent.type(screen.getByLabelText('Type LOCKDOWN to confirm'), 'LOCKDOWN');
    await userEvent.click(confirm);
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('takes a name with double spaces typed as it is read, and no other', async () => {
    render(<ConfirmDialog open title="Delete" confirmLabel="Delete" typeToConfirm="Kenya  AA" onConfirm={() => undefined} onClose={() => undefined} />);
    const confirm = screen.getByRole('button', { name: 'Delete' }) as HTMLButtonElement;
    await userEvent.type(screen.getByRole('textbox'), 'KenyaAA');
    expect(confirm.disabled).toBe(true);
    await userEvent.clear(screen.getByRole('textbox'));
    await userEvent.type(screen.getByRole('textbox'), 'Kenya AA');
    expect(confirm.disabled).toBe(false);
  });
});
