/**
 * Full screen for a pane: started only by its button, ended by the button, by Escape and by the
 * pane going away; the button says which state it is in and keeps the keyboard both ways.
 *
 * Real: the hook, the button and the bar. The screen is the port's second implementation, an
 * in-memory one (a test cannot hold a real screen); the browser one is exercised in Chromium and
 * WebKit by the polish harness.
 */
import { describe, expect, it, beforeEach } from 'vitest';
import { act, cleanup, render, screen as page } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { usePaneFullscreen, type PaneFullscreen } from '@/hooks/use-pane-fullscreen';
import type { ScreenPort } from '@/lib/fullscreen/screen-port';
import { FilledPaneBar, FullscreenButton } from '../FullscreenPane';

interface MemoryScreen extends ScreenPort { /** The browser gives the screen a page that was `slow` to get it. */ readonly gives: () => void; readonly asked: string[]; readonly browserLeaves: () => void; readonly pressEscape: () => void }

function memoryScreen(can: 'yes' | 'slow' | 'no' | 'refuses'): MemoryScreen {
  let filled: boolean = false;
  const changes: Set<() => void> = new Set();
  const escapes: Set<() => void> = new Set();
  const asked: string[] = [];
  let gives: () => void = (): void => undefined;
  const set = (next: boolean): void => { filled = next; changes.forEach((l: () => void): void => l()); };
  return {
    asked,
    canFill: (): boolean => can !== 'no',
    isFilled: (): boolean => filled,
    fill: async (): Promise<void> => { asked.push('fill'); if (can === 'refuses') throw new TypeError('Permissions check failed'); if (can === 'slow') await new Promise<void>((given: () => void): void => { gives = given; }); set(true); },
    unfill: async (): Promise<void> => { asked.push('unfill'); set(false); },
    onChange: (l: () => void): (() => void) => { changes.add(l); return (): void => { changes.delete(l); }; },
    onEscape: (l: () => void): (() => void) => { escapes.add(l); return (): void => { escapes.delete(l); }; },
    holdEscape: (): void => { asked.push('hold Escape'); },
    freeEscape: (): void => { asked.push('free Escape'); },
    escapeIsOurs: (): boolean => true,
    gives: (): void => gives(),
    browserLeaves: (): void => set(false),
    pressEscape: (): void => escapes.forEach((l: () => void): void => l()),
  };
}

function Pane({ port, answers = false }: { port: ScreenPort; /** It answers Escape itself, as the desktop does. */ answers?: boolean }): JSX.Element {
  const full: PaneFullscreen = usePaneFullscreen(port, answers);
  return (
    <div data-testid="pane" data-filled={full.on}>
      {full.on ? <FilledPaneBar screen={full} what="Kanban" /> : <FullscreenButton screen={full} what="Kanban" />}
      <input aria-label="in the pane" />
    </div>
  );
}

const button = (): HTMLElement => page.getByTestId('pane-fullscreen');
const filled = (): string | null => page.getByTestId('pane').getAttribute('data-filled');

describe('a pane shown full screen', () => {
  beforeEach((): void => { cleanup(); });

  it('starts only when its button is pressed, and the button then says how to leave', async () => {
    const port: MemoryScreen = memoryScreen('yes');
    render(<Pane port={port} />);
    expect(port.asked).toEqual([]);
    expect(button().getAttribute('aria-pressed')).toBe('false');
    expect(button().getAttribute('aria-label')).toBe('Show Kanban full screen');
    await userEvent.click(button());
    expect(port.asked).toEqual(['fill']);
    expect(filled()).toBe('true');
    expect(button().getAttribute('aria-pressed')).toBe('true');
    expect(button().getAttribute('aria-label')).toBe('Leave full screen');
    expect(document.activeElement).toBe(button());
  });

  it('is left by the same button, which gives the screen back and keeps the keyboard', async () => {
    const port: MemoryScreen = memoryScreen('yes');
    render(<Pane port={port} />);
    await userEvent.click(button());
    page.getByLabelText('in the pane').focus();
    await userEvent.click(button());
    expect(port.asked).toEqual(['fill', 'unfill']);
    expect(filled()).toBe('false');
    expect(document.activeElement).toBe(button());
  });

  it('goes back when the browser takes the screen back, and the keyboard returns to the button', async () => {
    const port: MemoryScreen = memoryScreen('yes');
    render(<Pane port={port} />);
    await userEvent.click(button());
    page.getByLabelText('in the pane').focus();
    act((): void => port.browserLeaves());
    expect(filled()).toBe('false');
    expect(document.activeElement).toBe(button());
    // The browser already has the screen back: it is not asked again.
    expect(port.asked).toEqual(['fill']);
  });

  it.each<['no' | 'refuses']>([['no'], ['refuses']])('fills the page where the browser cannot or will not give the screen (%s), and Escape leaves', async (can: 'no' | 'refuses') => {
    const port: MemoryScreen = memoryScreen(can);
    render(<Pane port={port} />);
    await userEvent.click(button());
    expect(filled()).toBe('true');
    expect(port.asked).toEqual(can === 'no' ? [] : ['fill']);
    act((): void => port.pressEscape());
    expect(filled()).toBe('false');
    expect(document.activeElement).toBe(button());
    expect(port.asked.includes('unfill')).toBe(false);
  });

  it('leaves Escape to the browser while the browser holds the screen', async () => {
    const port: MemoryScreen = memoryScreen('yes');
    render(<Pane port={port} />);
    await userEvent.click(button());
    act((): void => port.pressEscape());
    expect(filled()).toBe('true');
  });

  it.each<['yes' | 'no']>([['yes'], ['no']])('leaves Escape to a pane that answers it itself (the browser gives the screen: %s)', async (can: 'yes' | 'no') => {
    const port: MemoryScreen = memoryScreen(can);
    render(<Pane port={port} answers />);
    await userEvent.click(button());
    expect(port.asked).toContain('hold Escape');
    act((): void => port.pressEscape());
    expect(filled()).toBe('true');
    await userEvent.click(button());
    expect(port.asked).toContain('free Escape');
  });

  it('gives the screen back when the pane goes away', async () => {
    const port: MemoryScreen = memoryScreen('yes');
    const shown: ReturnType<typeof render> = render(<Pane port={port} />);
    await userEvent.click(button());
    shown.unmount();
    expect(port.asked).toEqual(['fill', 'unfill']);
  });

  it.each<['the button' | 'the pane going away']>([['the button'], ['the pane going away']])('gives back a screen that comes only after it was left by %s', async (by: 'the button' | 'the pane going away') => {
    const port: MemoryScreen = memoryScreen('slow');
    const shown: ReturnType<typeof render> = render(<Pane port={port} />);
    await userEvent.click(button());
    expect(port.isFilled()).toBe(false);
    if (by === 'the button') await userEvent.click(button());
    else shown.unmount();
    await act(async (): Promise<void> => { port.gives(); });
    expect(port.isFilled()).toBe(false);
    expect(port.asked).toEqual(['fill', 'unfill']);
  });
});
