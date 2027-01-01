/** A finger held still for half a second asks for the menu of what it is on; one that moves, lifts or was a mouse does not. The clock is the test's. */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { DeskPortsProvider, type DeskPorts } from '../desk-ports';
import { PAGE_DESK_PORTS } from '../desk-ports-page';
import { HELD_MS, useHeldMenu } from '../use-held-menu';

/** jsdom has none: a MouseEvent that says what made it. */
class PointerEventOfJsdom extends MouseEvent {
  readonly pointerType: string;
  readonly isPrimary: boolean;
  constructor(type: string, init: PointerEventInit = {}) { super(type, init); this.pointerType = init.pointerType ?? ''; this.isPrimary = init.isPrimary ?? false; }
}
beforeAll((): void => { vi.stubGlobal('PointerEvent', PointerEventOfJsdom); });
afterAll((): void => { vi.unstubAllGlobals(); });

function shown(): { readonly asked: string[]; readonly pass: () => void } {
  const asked: string[] = [];
  let due: { readonly ms: number; readonly run: () => void } | null = null;
  const ports: DeskPorts = { ...PAGE_DESK_PORTS, clock: { ...PAGE_DESK_PORTS.clock, after: (ms: number, run: () => void): (() => void) => { const mine: { ms: number; run: () => void } = { ms, run }; due = mine; return (): void => { if (due === mine) due = null; }; } } };
  function Thing(): JSX.Element {
    return <div {...useHeldMenu()} onContextMenu={(e): void => { asked.push(`${(e.target as HTMLElement).id} ${e.clientX},${e.clientY}`); }}><i id="icon" data-testid="icon" /></div>;
  }
  render(<DeskPortsProvider value={ports}><Thing /></DeskPortsProvider>);
  return { asked, pass: (): void => act((): void => { expect(due?.ms ?? HELD_MS).toBe(500); const now: typeof due = due; due = null; now?.run(); }) };
}
const down = (pointerType: string): void => { fireEvent.pointerDown(screen.getByTestId('icon'), { pointerType, isPrimary: true, clientX: 40, clientY: 60 }); };

describe('a held finger', () => {
  it('asks for the menu of what it went down on, there, after half a second', () => {
    const { asked, pass } = shown();
    down('touch');
    fireEvent.pointerMove(screen.getByTestId('icon'), { pointerType: 'touch', clientX: 44, clientY: 62 });
    expect(asked).toEqual([]);
    pass();
    expect(asked).toEqual(['icon 40,60']);
  });
  // Each of these is asked of a finger that did ask, above, had it done nothing.
  it.each([
    ['moves', (): void => { fireEvent.pointerMove(screen.getByTestId('icon'), { clientX: 60, clientY: 60 }); }],
    ['lifts', (): void => { fireEvent.pointerUp(screen.getByTestId('icon')); }],
    ['is taken by a scroll', (): void => { fireEvent.pointerCancel(screen.getByTestId('icon')); }],
  ])('asks for nothing when it %s', (_: string, does: () => void) => {
    const { asked, pass } = shown();
    down('touch');
    does();
    pass();
    expect(asked).toEqual([]);
  });
  it('is not asked twice when the browser has its own long press, and a mouse has its right button', () => {
    const { asked, pass } = shown();
    down('touch');
    fireEvent.contextMenu(screen.getByTestId('icon'), { clientX: 40, clientY: 60 });
    pass();
    down('mouse');
    pass();
    expect(asked).toEqual(['icon 40,60']);
  });
});
