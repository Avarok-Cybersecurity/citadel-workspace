/**
 * What opens the context menu: a right click on the page view (its own menu replaced there and
 * nowhere else), a long press of a finger, Shift+F10 and the menu key in the document, and one
 * opening only when an engine fires two of these for the same request.
 */
import { act, render } from '@testing-library/react';
import { useRef, type RefObject } from 'react';
import { beforeEach, describe, expect, it } from 'vitest';
import type { MenuPoint } from '../DocsContextMenu';
import { LONG_PRESS_MS, useMenuTriggers, type MenuTriggers } from '../use-menu-triggers';

interface Opened { readonly how: 'pointer' | 'caret'; readonly at: MenuPoint | null }

let opened: Opened[];
let withdrawn: number;
let clock: number;
let pending: { at: number; task: () => void }[];

const triggers: MenuTriggers = {
  atPointer: (at: MenuPoint): void => { opened.push({ how: 'pointer', at }); },
  atCaret: (): void => { opened.push({ how: 'caret', at: null }); },
  withdraw: (): void => { withdrawn += 1; },
  now: (): number => clock,
  delay: (ms: number, task: () => void): (() => void) => {
    const entry: { at: number; task: () => void } = { at: clock + ms, task };
    pending.push(entry);
    return (): void => { pending = pending.filter((p) => p !== entry); };
  },
};

function advance(ms: number): void {
  clock += ms;
  const due: { at: number; task: () => void }[] = pending.filter((p) => p.at <= clock);
  pending = pending.filter((p) => p.at > clock);
  act(() => { for (const p of due) p.task(); });
}

function Rig(): JSX.Element {
  const surface: RefObject<HTMLDivElement> = useRef<HTMLDivElement>(null);
  const keys: RefObject<HTMLTextAreaElement> = useRef<HTMLTextAreaElement>(null);
  useMenuTriggers(surface, keys, triggers);
  return (
    <>
      <div ref={surface} data-testid="surface"><div data-testid="page" /><textarea ref={keys} data-testid="keys" /></div>
      <div data-testid="outside" />
    </>
  );
}

function fire(el: Element, event: Event): Event {
  act(() => { el.dispatchEvent(event); });
  return event;
}

const menu = (x: number, y: number): MouseEvent => new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: x, clientY: y });
/** jsdom has no PointerEvent: a MouseEvent of the type, carrying the pointer's kind. */
const touch = (type: string, x: number, y: number): Event =>
  Object.assign(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y }), { pointerType: 'touch' });

describe('opening the context menu', () => {
  beforeEach(() => { opened = []; withdrawn = 0; clock = 1000; pending = []; });

  it('a right click on a page opens it at the pointer, replacing the browser’s; elsewhere the browser’s stays', () => {
    const { getByTestId } = render(<Rig />);
    expect(fire(getByTestId('page'), menu(40, 50)).defaultPrevented).toBe(true);
    expect(opened).toEqual([{ how: 'pointer', at: { x: 40, y: 50 } }]);
    clock += 1000;
    expect(fire(getByTestId('outside'), menu(1, 1)).defaultPrevented).toBe(false);
    expect(opened).toHaveLength(1);
  });

  it('Shift+F10 and the menu key open it at the caret, and the menu key’s own contextmenu event is the same request', () => {
    const { getByTestId } = render(<Rig />);
    const keys: Element = getByTestId('keys');
    expect(fire(keys, new KeyboardEvent('keydown', { key: 'F10', shiftKey: true, bubbles: true, cancelable: true })).defaultPrevented).toBe(true);
    expect(opened).toEqual([{ how: 'caret', at: null }]);
    clock += 1000;
    fire(keys, new KeyboardEvent('keydown', { key: 'ContextMenu', bubbles: true, cancelable: true }));
    clock += 20;
    expect(fire(keys, menu(0, 0)).defaultPrevented).toBe(true);
    expect(opened).toEqual([{ how: 'caret', at: null }, { how: 'caret', at: null }]);
    clock += 1000;
    // F10 alone, or with another modifier, is not the menu's.
    fire(keys, new KeyboardEvent('keydown', { key: 'F10', bubbles: true, cancelable: true }));
    fire(keys, new KeyboardEvent('keydown', { key: 'F10', shiftKey: true, ctrlKey: true, bubbles: true, cancelable: true }));
    expect(opened).toHaveLength(2);
  });

  it('Escape in the document withdraws the request, and stays the document’s own key', () => {
    const { getByTestId } = render(<Rig />);
    const escape: KeyboardEvent = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    expect(fire(getByTestId('keys'), escape).defaultPrevented).toBe(false);
    expect(withdrawn).toBe(1);
    expect(opened).toEqual([]);
  });

  it('a right click does not hold back the keyboard: Shift+F10 straight after it opens the menu again', () => {
    const { getByTestId } = render(<Rig />);
    fire(getByTestId('page'), menu(40, 50));
    clock += 10;
    fire(getByTestId('keys'), new KeyboardEvent('keydown', { key: 'F10', shiftKey: true, bubbles: true, cancelable: true }));
    clock += 10;
    fire(getByTestId('page'), menu(41, 51));
    expect(opened).toEqual([{ how: 'pointer', at: { x: 40, y: 50 } }, { how: 'caret', at: null }]);
  });

  it('a finger held still opens it where it rests; one that moves or lifts first does not', () => {
    const { getByTestId } = render(<Rig />);
    const page: Element = getByTestId('page');
    fire(page, touch('pointerdown', 10, 10));
    fire(page, touch('pointermove', 14, 13));
    advance(LONG_PRESS_MS);
    expect(opened).toEqual([{ how: 'pointer', at: { x: 10, y: 10 } }]);
    // The engine's own long-press contextmenu right after is the same request.
    fire(page, menu(10, 10));
    expect(opened).toHaveLength(1);
    clock += 1000;
    fire(page, touch('pointerdown', 10, 10));
    fire(page, touch('pointermove', 30, 10));
    advance(LONG_PRESS_MS);
    fire(page, touch('pointerdown', 10, 10));
    advance(LONG_PRESS_MS - 1);
    fire(page, touch('pointerup', 10, 10));
    advance(10);
    expect(opened).toHaveLength(1);
  });
});
