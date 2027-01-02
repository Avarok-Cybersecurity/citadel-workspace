/** The boxes of suspended apps and the card over one: what each offers, and that only a yes throws one away. */
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { cardOf, mostBoxes, type SuspendedEntry, type Trouble } from '@/lib/desktop/suspended/suspended';
import type { SuspendedBox, SuspendedShell } from '../../../use-app-windows';
import { DeskPortsProvider } from '../../../desk-ports';
import { PAGE_DESK_PORTS } from '../../../desk-ports-page';
import { SuspendedBoxes } from '../suspended/SuspendedBoxes';

const entry = (id: string, trouble: Trouble | null = null): SuspendedEntry => ({ id, place: { desk: 'd', id: 1 }, appId: 'a', appName: 'Notepad', appVersion: '1', file: null, title: `Note ${id}`, tooltip: '3 lines not saved', kept: { version: 1, bytes: new Uint8Array() }, at: 0, rect: { x: 0, y: 0, w: 1, h: 1 }, mode: 'normal', trouble });
const box = (e: SuspendedEntry, versions: readonly string[] = ['1']): SuspendedBox => ({ entry: e, app: { app: { kind: 'app', appId: 'a' }, name: 'Notepad', icon: null }, card: cardOf(e, { versions }) });
function shown(boxes: readonly SuspendedBox[], phone: boolean = false): SuspendedShell {
  const shell: SuspendedShell = { boxes, back: null, resume: vi.fn(), drop: vi.fn(), save: vi.fn(), install: vi.fn() };
  render(<DeskPortsProvider value={PAGE_DESK_PORTS}><SuspendedBoxes suspended={shell} most={mostBoxes(1280, phone)} phone={phone} /></DeskPortsProvider>);
  return shell;
}
const boxes = (): HTMLElement[] => screen.getAllByTestId('desk-suspended');

describe('a suspended app', () => {
  it('is resumed by pressing its box, which says all there is to say', () => {
    const shell: SuspendedShell = shown([box(entry('1'))]);
    expect(boxes()[0].getAttribute('aria-label')).toBe('Note 1, Notepad, suspended. 3 lines not saved');
    fireEvent.click(boxes()[0]);
    expect(shell.resume).toHaveBeenCalledOnce();
  });
  it('is thrown away only once that is said twice', () => {
    const shell: SuspendedShell = shown([box(entry('1'))]);
    fireEvent.keyDown(boxes()[0], { key: 'Delete' });
    expect(screen.getByTestId('desk-suspended-card').textContent).toContain('3 lines not saved. It will be gone for good.');
    expect(shell.drop).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Keep it' }));
    expect(shell.drop).not.toHaveBeenCalled();
    fireEvent.keyDown(boxes()[0], { key: 'Delete' });
    fireEvent.click(screen.getByTestId('desk-suspended-gone'));
    expect(shell.drop).toHaveBeenCalledOnce();
  });
  it('that cannot be read is not opened, and gives a copy', () => {
    const shell: SuspendedShell = shown([box(entry('1', 'unreadable'))]);
    fireEvent.click(boxes()[0]);
    expect(shell.resume).not.toHaveBeenCalled();
    expect(screen.queryByTestId('desk-suspended-resume')).toBeNull();
    fireEvent.click(screen.getByTestId('desk-suspended-save'));
    expect(shell.save).toHaveBeenCalledOnce();
  });
  it('whose app is gone offers it again', () => {
    const shell: SuspendedShell = shown([box(entry('1'), [])]);
    fireEvent.click(boxes()[0]);
    fireEvent.click(screen.getByRole('button', { name: 'Install again' }));
    expect(shell.install).toHaveBeenCalledOnce();
  });
  it('is in the list of the rest where there are more than fit', () => {
    const shell: SuspendedShell = shown(['1', '2', '3', '4', '5'].map((id: string): SuspendedBox => box(entry(id))), true);
    expect(boxes()).toHaveLength(2);
    fireEvent.click(screen.getByTestId('desk-suspended-more'));
    fireEvent.click(screen.getByRole('button', { name: /^Resume: Note 4/ }));
    expect(shell.resume).toHaveBeenCalledWith(expect.objectContaining({ id: '4' }));
  });
});
