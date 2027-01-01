/**
 * What holding a thing with the pointer is, over frames the test draws: the page is written once a
 * frame and once more at the end, a hold ends in exactly one of "let go" and "given back", and
 * nothing of it is left behind. The stand-ins are the frame port (jsdom draws no frames) and the
 * PointerEvent jsdom lacks, a MouseEvent with a pointer id.
 */
import { fireEvent, render } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DeskPorts } from '../desk-ports';
import { DeskPortsProvider } from '../desk-ports';
import { PAGE_DESK_PORTS } from '../desk-ports-page';
import { usePointerHold, type HoldRules, type Point, type PointerHold } from '../looks/shell/use-pointer-hold';

class PointerEventOfJsdom extends MouseEvent {
  readonly pointerId: number;
  constructor(type: string, init: PointerEventInit = {}) { super(type, init); this.pointerId = init.pointerId ?? 0; }
}
beforeAll((): void => { vi.stubGlobal('PointerEvent', PointerEventOfJsdom); });
afterAll((): void => { vi.unstubAllGlobals(); });

let log: string[];
let asked: Map<number, () => void>;
const draw = (): void => { const due: (() => void)[] = [...asked.values()]; asked.clear(); due.forEach((run: () => void): void => run()); };
let nth: number = 0;
const PORTS: DeskPorts = { ...PAGE_DESK_PORTS, frames: { request: (run: () => void): number => { nth += 1; asked.set(nth, run); return nth; }, cancel: (frame: number): void => { asked.delete(frame); } } };

const rules = (slop: number): HoldRules<Point> => ({
  start: { x: 0, y: 0 }, slop,
  lift: (): void => { log.push('lift'); },
  at: (by: Point): Point => by,
  write: (now: Point): void => { log.push(`write ${now.x},${now.y}`); },
  drop: (last: Point): void => { log.push(`drop ${last.x},${last.y}`); },
  back: (): void => { log.push('back'); },
});
function Thing({ slop }: { slop: number }): JSX.Element {
  const { take, on }: PointerHold<Point> = usePointerHold<Point>();
  return <div data-testid="thing" onPointerDown={(e: React.PointerEvent<HTMLElement>): void => take(e, rules(slop))} {...on} />;
}
const held = (slop: number = 0): { thing: HTMLElement; unmount: () => void } => {
  const r: ReturnType<typeof render> = render(<DeskPortsProvider value={PORTS}><Thing slop={slop} /></DeskPortsProvider>);
  const thing: HTMLElement = r.getByTestId('thing');
  fireEvent.pointerDown(thing, { pointerId: 1, button: 0, clientX: 100, clientY: 100 });
  return { thing, unmount: r.unmount };
};
const to = (thing: HTMLElement, x: number, y: number, pointerId: number = 1): void => { fireEvent.pointerMove(thing, { pointerId, clientX: x, clientY: y }); };

describe('a thing held by the pointer', () => {
  let escapes: number;
  const count = (e: KeyboardEvent): void => { if (e.key === 'Escape') escapes += 1; };
  beforeEach((): void => { log = []; asked = new Map(); escapes = 0; document.addEventListener('keydown', count); });
  afterEach((): void => document.removeEventListener('keydown', count));

  it('is written once a frame, where the pointer last was', () => {
    const { thing } = held();
    to(thing, 101, 100); to(thing, 110, 100); to(thing, 120, 105);
    expect(log).toEqual(['lift']);
    draw();
    to(thing, 130, 105);
    draw(); draw();
    expect(log).toEqual(['lift', 'write 20,5', 'write 30,5']);
  });

  it('is written where it is let go before that is handed on, with no frame left', () => {
    const { thing } = held();
    to(thing, 110, 100); draw(); to(thing, 100, 100);
    fireEvent.pointerUp(thing, { pointerId: 1 });
    expect(log).toEqual(['lift', 'write 10,0', 'write 0,0', 'drop 0,0']);
    expect(asked.size).toBe(0);
  });

  it('is not lifted by a press that stays within the slop', () => {
    const { thing } = held(4);
    to(thing, 104, 97);
    fireEvent.pointerUp(thing, { pointerId: 1 });
    expect(log).toEqual([]);
  });

  it.each(['Escape', 'pointercancel'])('is given back by %s, and follows nothing after', (how: string) => {
    const { thing } = held();
    to(thing, 140, 100);
    if (how === 'Escape') fireEvent.keyDown(thing, { key: 'Escape' });
    else fireEvent.pointerCancel(thing, { pointerId: 1 });
    draw(); to(thing, 150, 100); draw();
    fireEvent.pointerUp(thing, { pointerId: 1 });
    expect(log).toEqual(['lift', 'back']);
  });

  it('keeps its own Escape to itself, and only while it is held', () => {
    const { thing } = held();
    fireEvent.keyDown(thing, { key: 'Escape' });
    expect(escapes).toBe(0);
    fireEvent.keyDown(thing, { key: 'Escape' });
    expect(escapes).toBe(1);
  });

  it('hears one pointer: a second press or its moves change nothing', () => {
    const { thing } = held();
    fireEvent.pointerDown(thing, { pointerId: 2, button: 0, clientX: 0, clientY: 0 });
    to(thing, 500, 500, 2);
    to(thing, 103, 100); draw();
    expect(log).toEqual(['lift', 'write 3,0']);
  });

  it('that goes away leaves no frame asked for and no key heard', () => {
    const { thing, unmount } = held();
    to(thing, 120, 100);
    unmount();
    expect(asked.size).toBe(0);
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(escapes).toBe(1);
    expect(log).toEqual(['lift']);
  });
});
